-- Phase 9: fiscal documents remain evidence of a business event; they never
-- repost the sale. This migration records only the incremental financial
-- effect of accepted credit/debit notes and reconciles it to BOAT ledgers.

ALTER TABLE public.fiscal_adjustments
  ADD COLUMN IF NOT EXISTS accounting_journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL;
ALTER TABLE public.fiscal_adjustment_refunds
  ADD COLUMN IF NOT EXISTS accounting_journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_adjustments_accounting_journal_unique ON public.fiscal_adjustments(accounting_journal_entry_id) WHERE accounting_journal_entry_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_adjustment_refunds_accounting_journal_unique ON public.fiscal_adjustment_refunds(accounting_journal_entry_id) WHERE accounting_journal_entry_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.efris_accounting_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  revenue_gl_account_id uuid REFERENCES public.gl_accounts(id) ON DELETE SET NULL,
  vat_gl_account_id uuid REFERENCES public.gl_accounts(id) ON DELETE SET NULL,
  credit_note_clearing_gl_account_id uuid REFERENCES public.gl_accounts(id) ON DELETE SET NULL,
  debit_note_receivable_gl_account_id uuid REFERENCES public.gl_accounts(id) ON DELETE SET NULL,
  returns_inventory_gl_account_id uuid REFERENCES public.gl_accounts(id) ON DELETE SET NULL,
  returns_cogs_gl_account_id uuid REFERENCES public.gl_accounts(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.efris_refund_payment_account_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  payment_method text NOT NULL,
  gl_account_id uuid NOT NULL REFERENCES public.gl_accounts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,payment_method)
);
ALTER TABLE public.efris_accounting_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.efris_refund_payment_account_mappings ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_accounting_settings_read ON public.efris_accounting_settings FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_accounting_settings_manage ON public.efris_accounting_settings FOR ALL TO authenticated USING(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_accounting_settings.organization_id AND lower(s.role) IN ('admin','super_admin','manager','accountant'))) WITH CHECK(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_accounting_settings.organization_id AND lower(s.role) IN ('admin','super_admin','manager','accountant')));
CREATE POLICY efris_refund_payment_mapping_read ON public.efris_refund_payment_account_mappings FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_refund_payment_mapping_manage ON public.efris_refund_payment_account_mappings FOR ALL TO authenticated USING(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_refund_payment_account_mappings.organization_id AND lower(s.role) IN ('admin','super_admin','manager','accountant'))) WITH CHECK(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_refund_payment_account_mappings.organization_id AND lower(s.role) IN ('admin','super_admin','manager','accountant')));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_accounting_settings,public.efris_refund_payment_account_mappings TO authenticated;
GRANT ALL ON public.efris_accounting_settings,public.efris_refund_payment_account_mappings TO service_role;
DROP TRIGGER IF EXISTS trg_efris_accounting_settings_touch ON public.efris_accounting_settings;
CREATE TRIGGER trg_efris_accounting_settings_touch BEFORE UPDATE ON public.efris_accounting_settings FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();

CREATE OR REPLACE FUNCTION public.post_fiscal_adjustment_accounting(p_fiscal_adjustment_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_role text; v_adjustment public.fiscal_adjustments%ROWTYPE; v_settings public.efris_accounting_settings%ROWTYPE; v_journal uuid; v_lines jsonb; v_return_cost numeric; v_inventory_required boolean;
BEGIN
  SELECT organization_id,lower(coalesce(role,'')) INTO v_org,v_role FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL OR (NOT public.is_platform_admin() AND v_role NOT IN ('manager','supervisor','admin','super_admin','accountant')) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='An authorised accountant or supervisor must post a fiscal adjustment journal.'; END IF;
  SELECT * INTO v_adjustment FROM public.fiscal_adjustments WHERE id=p_fiscal_adjustment_id AND organization_id=v_org FOR UPDATE;
  IF v_adjustment.id IS NULL OR v_adjustment.approval_status<>'approved' OR v_adjustment.fiscal_status<>'fiscalised' THEN RAISE EXCEPTION 'Only an approved, accepted fiscal adjustment can be posted to accounting.'; END IF;
  IF v_adjustment.accounting_journal_entry_id IS NOT NULL THEN RETURN v_adjustment.accounting_journal_entry_id; END IF;
  SELECT * INTO v_settings FROM public.efris_accounting_settings WHERE organization_id=v_org;
  IF v_settings.revenue_gl_account_id IS NULL OR (v_adjustment.requested_tax_amount>0 AND v_settings.vat_gl_account_id IS NULL) THEN RAISE EXCEPTION 'Configure EFRIS revenue and VAT GL accounts before posting fiscal adjustments.'; END IF;
  SELECT coalesce(sum(ai.quantity*coalesce(p.cost_price,0)),0), EXISTS(SELECT 1 FROM public.fiscal_adjustment_items ai JOIN public.products p ON p.id=ai.product_id AND p.organization_id=v_org WHERE ai.fiscal_adjustment_id=v_adjustment.id AND ai.return_to_inventory AND coalesce(p.track_inventory,true)) INTO v_return_cost,v_inventory_required FROM public.fiscal_adjustment_items ai LEFT JOIN public.products p ON p.id=ai.product_id AND p.organization_id=v_org WHERE ai.fiscal_adjustment_id=v_adjustment.id AND ai.return_to_inventory;
  IF v_adjustment.adjustment_type='credit_note' THEN
    IF v_settings.credit_note_clearing_gl_account_id IS NULL THEN RAISE EXCEPTION 'Configure the EFRIS credit-note clearing GL account before posting a credit note.'; END IF;
    v_lines:=jsonb_build_array(jsonb_build_object('gl_account_id',v_settings.revenue_gl_account_id,'debit',v_adjustment.requested_net_amount,'credit',0,'line_description','EFRIS credit-note revenue reversal'),jsonb_build_object('gl_account_id',v_settings.credit_note_clearing_gl_account_id,'debit',0,'credit',v_adjustment.requested_gross_amount,'line_description','EFRIS customer refund clearing'));
    IF v_adjustment.requested_tax_amount>0 THEN v_lines:=v_lines || jsonb_build_array(jsonb_build_object('gl_account_id',v_settings.vat_gl_account_id,'debit',v_adjustment.requested_tax_amount,'credit',0,'line_description','EFRIS credit-note VAT reversal')); END IF;
    IF v_inventory_required AND v_return_cost>0 THEN
      IF v_settings.returns_inventory_gl_account_id IS NULL OR v_settings.returns_cogs_gl_account_id IS NULL THEN RAISE EXCEPTION 'Configure EFRIS returned-inventory and COGS GL accounts before posting a returned product.'; END IF;
      v_lines:=v_lines || jsonb_build_array(jsonb_build_object('gl_account_id',v_settings.returns_inventory_gl_account_id,'debit',v_return_cost,'credit',0,'line_description','Returned inventory'),jsonb_build_object('gl_account_id',v_settings.returns_cogs_gl_account_id,'debit',0,'credit',v_return_cost,'line_description','COGS reversal for returned inventory'));
    END IF;
  ELSE
    IF v_settings.debit_note_receivable_gl_account_id IS NULL THEN RAISE EXCEPTION 'Configure the EFRIS debit-note receivable GL account before posting a debit note.'; END IF;
    v_lines:=jsonb_build_array(jsonb_build_object('gl_account_id',v_settings.debit_note_receivable_gl_account_id,'debit',v_adjustment.requested_gross_amount,'credit',0,'line_description','EFRIS debit-note receivable'),jsonb_build_object('gl_account_id',v_settings.revenue_gl_account_id,'debit',0,'credit',v_adjustment.requested_net_amount,'line_description','EFRIS debit-note revenue'));
    IF v_adjustment.requested_tax_amount>0 THEN v_lines:=v_lines || jsonb_build_array(jsonb_build_object('gl_account_id',v_settings.vat_gl_account_id,'debit',0,'credit',v_adjustment.requested_tax_amount,'line_description','EFRIS debit-note VAT')); END IF;
  END IF;
  v_journal:=public.create_journal_entry_atomic(current_date,'EFRIS '||replace(v_adjustment.adjustment_type,'_',' ')||' '||v_adjustment.id::text,'efris_fiscal_adjustment',v_adjustment.id,auth.uid(),v_lines,v_org);
  UPDATE public.fiscal_adjustments SET accounting_journal_entry_id=v_journal,accounting_status='posted' WHERE id=v_adjustment.id;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,v_adjustment.adjustment_fiscal_document_id,auth.uid(),'fiscal_adjustment_accounting_posted',jsonb_build_object('fiscal_adjustment_id',v_adjustment.id,'journal_entry_id',v_journal));
  RETURN v_journal;
END $$;

CREATE OR REPLACE FUNCTION public.post_fiscal_adjustment_refund_accounting(p_fiscal_adjustment_refund_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_role text; v_refund public.fiscal_adjustment_refunds%ROWTYPE; v_adjustment public.fiscal_adjustments%ROWTYPE; v_settings public.efris_accounting_settings%ROWTYPE; v_refund_account uuid; v_journal uuid;
BEGIN
  SELECT organization_id,lower(coalesce(role,'')) INTO v_org,v_role FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL OR (NOT public.is_platform_admin() AND v_role NOT IN ('manager','supervisor','admin','super_admin','accountant')) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='An authorised accountant or supervisor must post a customer refund.'; END IF;
  SELECT * INTO v_refund FROM public.fiscal_adjustment_refunds WHERE id=p_fiscal_adjustment_refund_id AND organization_id=v_org FOR UPDATE;
  IF v_refund.id IS NULL OR v_refund.status<>'paid' THEN RAISE EXCEPTION 'Only a recorded customer refund can be posted to accounting.'; END IF;
  IF v_refund.accounting_journal_entry_id IS NOT NULL THEN RETURN v_refund.accounting_journal_entry_id; END IF;
  SELECT * INTO v_adjustment FROM public.fiscal_adjustments WHERE id=v_refund.fiscal_adjustment_id AND organization_id=v_org FOR UPDATE;
  IF v_adjustment.accounting_journal_entry_id IS NULL OR v_adjustment.accounting_status<>'posted' THEN RAISE EXCEPTION 'Post the accepted credit note accounting entry before posting its customer refund.'; END IF;
  SELECT * INTO v_settings FROM public.efris_accounting_settings WHERE organization_id=v_org;
  SELECT gl_account_id INTO v_refund_account FROM public.efris_refund_payment_account_mappings WHERE organization_id=v_org AND lower(payment_method)=lower(trim(v_refund.payment_method));
  IF v_settings.credit_note_clearing_gl_account_id IS NULL OR v_refund_account IS NULL THEN RAISE EXCEPTION 'Configure the EFRIS credit-note clearing account and a matching refund-payment account.'; END IF;
  v_journal:=public.create_journal_entry_atomic(current_date,'EFRIS customer refund '||v_refund.id::text,'efris_fiscal_refund',v_refund.id,auth.uid(),jsonb_build_array(jsonb_build_object('gl_account_id',v_settings.credit_note_clearing_gl_account_id,'debit',v_refund.amount,'credit',0,'line_description','Clear customer refund obligation'),jsonb_build_object('gl_account_id',v_refund_account,'debit',0,'credit',v_refund.amount,'line_description','Customer refund paid')),v_org);
  UPDATE public.fiscal_adjustment_refunds SET accounting_journal_entry_id=v_journal WHERE id=v_refund.id;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,v_adjustment.adjustment_fiscal_document_id,auth.uid(),'fiscal_adjustment_refund_accounting_posted',jsonb_build_object('refund_id',v_refund.id,'journal_entry_id',v_journal));
  RETURN v_journal;
END $$;

CREATE OR REPLACE VIEW public.efris_document_reconciliation WITH (security_invoker=true) AS
  SELECT d.id AS fiscal_document_id,d.organization_id,d.document_type,d.status,d.source_module,d.source_transaction_id,d.transaction_at,d.gross_amount AS fiscal_gross_amount,d.tax_amount AS fiscal_tax_amount,d.fiscal_document_number,
    CASE WHEN d.source_module='hotel_pos' THEN (SELECT coalesce(sum(round(koi.quantity*coalesce(koi.unit_price,p.sales_price,0),2)),0) FROM public.kitchen_order_items koi LEFT JOIN public.products p ON p.id=koi.product_id WHERE koi.order_id::text=d.source_transaction_id) END AS boat_gross_amount,
    CASE WHEN d.source_module='hotel_pos' THEN (SELECT coalesce(sum(pay.amount),0) FROM public.payments pay WHERE pay.organization_id=d.organization_id AND pay.payment_source='pos_hotel' AND pay.transaction_id=d.source_transaction_id AND pay.payment_status='completed') END AS boat_paid_amount,
    (SELECT je.id FROM public.journal_entries je WHERE je.organization_id=d.organization_id AND je.reference_type='pos' AND je.reference_id::text=d.source_transaction_id LIMIT 1) AS source_journal_entry_id,
    CASE WHEN d.source_module<>'hotel_pos' THEN 'not_assessed' WHEN d.status NOT IN ('fiscalised','partially_credited','fully_credited') THEN 'not_fiscalised' WHEN NOT EXISTS(SELECT 1 FROM public.journal_entries je WHERE je.organization_id=d.organization_id AND je.reference_type='pos' AND je.reference_id::text=d.source_transaction_id) THEN 'journal_missing' WHEN abs(d.gross_amount-coalesce((SELECT sum(round(koi.quantity*coalesce(koi.unit_price,p.sales_price,0),2)) FROM public.kitchen_order_items koi LEFT JOIN public.products p ON p.id=koi.product_id WHERE koi.order_id::text=d.source_transaction_id),0))>0.01 THEN 'sales_difference' ELSE 'matched' END AS reconciliation_status
  FROM public.fiscal_documents d;
GRANT SELECT ON public.efris_document_reconciliation TO authenticated;

CREATE OR REPLACE VIEW public.efris_adjustment_reconciliation WITH (security_invoker=true) AS
  SELECT a.id AS fiscal_adjustment_id,a.organization_id,a.adjustment_type,a.approval_status,a.fiscal_status,a.accounting_status,a.inventory_status,a.refund_status,a.requested_gross_amount,a.adjustment_fiscal_document_id,a.accounting_journal_entry_id,
    (SELECT count(*) FROM public.fiscal_adjustment_refunds r WHERE r.fiscal_adjustment_id=a.id AND r.status='paid' AND r.accounting_journal_entry_id IS NULL) AS unposted_refund_count,
    CASE WHEN a.approval_status='approved' AND a.fiscal_status='fiscalised' AND a.accounting_status<>'posted' THEN 'adjustment_journal_missing' WHEN a.refund_status IN ('partial','paid') AND EXISTS(SELECT 1 FROM public.fiscal_adjustment_refunds r WHERE r.fiscal_adjustment_id=a.id AND r.status='paid' AND r.accounting_journal_entry_id IS NULL) THEN 'refund_journal_missing' WHEN a.inventory_status='exception' THEN 'inventory_exception' ELSE 'matched_or_pending' END AS reconciliation_status
  FROM public.fiscal_adjustments a;
GRANT SELECT ON public.efris_adjustment_reconciliation TO authenticated;

REVOKE ALL ON FUNCTION public.post_fiscal_adjustment_accounting(uuid),public.post_fiscal_adjustment_refund_accounting(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.post_fiscal_adjustment_accounting(uuid),public.post_fiscal_adjustment_refund_accounting(uuid) TO authenticated;

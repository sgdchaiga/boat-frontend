-- Phase 8: fiscal adjustments are separate, approval-controlled documents.
-- An accepted fiscal document is never altered to represent a return, refund,
-- correction, or cancellation.

ALTER TABLE public.fiscal_adjustments
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending','approved','rejected','cancelled')),
  ADD COLUMN IF NOT EXISTS correction_kind text NOT NULL DEFAULT 'other' CHECK(correction_kind IN ('product_return','price_correction','quantity_correction','tax_correction','other')),
  ADD COLUMN IF NOT EXISTS approval_note text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS requested_net_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(requested_net_amount>=0),
  ADD COLUMN IF NOT EXISTS requested_tax_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(requested_tax_amount>=0),
  ADD COLUMN IF NOT EXISTS requested_gross_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(requested_gross_amount>=0),
  ADD COLUMN IF NOT EXISTS fiscal_status text NOT NULL DEFAULT 'not_created' CHECK(fiscal_status IN ('not_created','not_submitted','pending_submission','fiscalised','retry_pending','rejected','reconciliation_required')),
  ADD COLUMN IF NOT EXISTS accounting_status text NOT NULL DEFAULT 'not_required' CHECK(accounting_status IN ('not_required','pending','posted','exception')),
  ADD COLUMN IF NOT EXISTS inventory_status text NOT NULL DEFAULT 'not_required' CHECK(inventory_status IN ('not_required','pending','posted','exception')),
  ADD COLUMN IF NOT EXISTS refund_status text NOT NULL DEFAULT 'not_required' CHECK(refund_status IN ('not_required','pending','partial','paid','exception')),
  ADD COLUMN IF NOT EXISTS refund_expected_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(refund_expected_amount>=0),
  ADD COLUMN IF NOT EXISTS refund_method text;

CREATE TABLE IF NOT EXISTS public.fiscal_adjustment_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_adjustment_id uuid NOT NULL REFERENCES public.fiscal_adjustments(id) ON DELETE CASCADE,
  original_fiscal_document_item_id uuid NOT NULL REFERENCES public.fiscal_document_items(id) ON DELETE RESTRICT,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  description text NOT NULL,
  quantity numeric(18,4) NOT NULL CHECK(quantity>0),
  unit_price numeric(18,4) NOT NULL CHECK(unit_price>=0),
  net_amount numeric(18,2) NOT NULL CHECK(net_amount>=0),
  tax_amount numeric(18,2) NOT NULL CHECK(tax_amount>=0),
  gross_amount numeric(18,2) NOT NULL CHECK(gross_amount>=0),
  commodity_code text,
  goods_or_service_id text,
  classification text,
  unit_of_measure_code text,
  tax_category text,
  vat_rate numeric(7,4),
  tax_inclusive boolean NOT NULL DEFAULT false,
  return_to_inventory boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(fiscal_adjustment_id,original_fiscal_document_item_id),
  CHECK(gross_amount=round(net_amount+tax_amount,2))
);
CREATE INDEX IF NOT EXISTS fiscal_adjustment_items_original_idx ON public.fiscal_adjustment_items(original_fiscal_document_item_id);

CREATE TABLE IF NOT EXISTS public.fiscal_adjustment_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_adjustment_id uuid NOT NULL REFERENCES public.fiscal_adjustments(id) ON DELETE CASCADE,
  amount numeric(18,2) NOT NULL CHECK(amount>0),
  payment_method text NOT NULL,
  payment_reference text,
  status text NOT NULL DEFAULT 'paid' CHECK(status IN ('pending','paid','cancelled')),
  paid_at timestamptz,
  recorded_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiscal_adjustment_refunds_adjustment_idx ON public.fiscal_adjustment_refunds(fiscal_adjustment_id,created_at);

ALTER TABLE public.fiscal_adjustment_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_adjustment_refunds ENABLE ROW LEVEL SECURITY;
CREATE POLICY fiscal_adjustment_items_read ON public.fiscal_adjustment_items FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY fiscal_adjustment_refunds_read ON public.fiscal_adjustment_refunds FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
GRANT SELECT ON public.fiscal_adjustment_items,public.fiscal_adjustment_refunds TO authenticated;
GRANT ALL ON public.fiscal_adjustment_items,public.fiscal_adjustment_refunds TO service_role;

CREATE OR REPLACE FUNCTION public.request_fiscal_adjustment(
  p_original_fiscal_document_id uuid,
  p_adjustment_type text,
  p_correction_kind text,
  p_reason text,
  p_lines jsonb,
  p_refund_expected_amount numeric DEFAULT 0,
  p_refund_method text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_original public.fiscal_documents%ROWTYPE; v_adjustment uuid; v_line jsonb; v_source public.fiscal_document_items%ROWTYPE;
  v_qty numeric; v_price numeric; v_rate numeric; v_net numeric; v_tax numeric; v_gross numeric; v_inclusive boolean; v_return boolean; v_reserved numeric;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='No active organization context.'; END IF;
  IF p_adjustment_type NOT IN ('credit_note','debit_note') OR p_correction_kind NOT IN ('product_return','price_correction','quantity_correction','tax_correction','other') THEN RAISE EXCEPTION 'Unsupported fiscal adjustment type or correction kind.'; END IF;
  IF p_adjustment_type='debit_note' AND coalesce(p_refund_expected_amount,0)>0 THEN RAISE EXCEPTION 'A customer refund may be tracked only against a credit note.'; END IF;
  IF nullif(trim(coalesce(p_reason,'')),'') IS NULL OR p_lines IS NULL OR jsonb_typeof(p_lines)<>'array' OR jsonb_array_length(p_lines)=0 THEN RAISE EXCEPTION 'An adjustment reason and at least one adjustment item are required.'; END IF;
  SELECT * INTO v_original FROM public.fiscal_documents WHERE id=p_original_fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_original.id IS NULL OR v_original.status NOT IN ('fiscalised','partially_credited','fully_credited') THEN RAISE EXCEPTION 'Only an accepted fiscal document can be adjusted. Documents awaiting reconciliation cannot be adjusted.'; END IF;
  IF p_adjustment_type='debit_note' AND v_original.status='fully_credited' THEN RAISE EXCEPTION 'A fully credited document requires reconciliation before a debit note can be requested.'; END IF;
  INSERT INTO public.fiscal_adjustments(organization_id,original_fiscal_document_id,adjustment_type,reason,correction_kind,created_by,refund_expected_amount,refund_method,accounting_status,inventory_status,refund_status)
  VALUES(v_org,v_original.id,p_adjustment_type,trim(p_reason),p_correction_kind,auth.uid(),greatest(coalesce(p_refund_expected_amount,0),0),nullif(trim(coalesce(p_refund_method,'')),''),'pending','pending',CASE WHEN p_adjustment_type='credit_note' AND coalesce(p_refund_expected_amount,0)>0 THEN 'pending' ELSE 'not_required' END)
  RETURNING id INTO v_adjustment;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    SELECT * INTO v_source FROM public.fiscal_document_items WHERE id=nullif(v_line->>'original_item_id','')::uuid AND fiscal_document_id=v_original.id AND organization_id=v_org FOR UPDATE;
    IF v_source.id IS NULL THEN RAISE EXCEPTION 'An adjustment item does not belong to the selected original fiscal document.'; END IF;
    v_qty:=coalesce((v_line->>'quantity')::numeric,0); v_price:=coalesce((v_line->>'unit_price')::numeric,-1); v_rate:=coalesce((v_line->>'vat_rate')::numeric,v_source.vat_rate,0);
    IF v_qty<=0 OR v_price<0 OR v_rate<0 THEN RAISE EXCEPTION 'Adjustment quantities, unit prices, and tax rates must be valid non-negative values.'; END IF;
    IF p_adjustment_type='credit_note' AND v_qty>v_source.quantity+0.0001 THEN RAISE EXCEPTION 'A credit-note quantity cannot exceed the quantity on the original fiscal item.'; END IF;
    v_gross:=round(v_qty*v_price,2); v_inclusive:=coalesce((v_source.immutable_snapshot->>'tax_inclusive')::boolean,false);
    v_net:=CASE WHEN v_inclusive AND v_rate>0 THEN round(v_gross/(1+v_rate/100),2) ELSE v_gross END;
    v_tax:=CASE WHEN v_inclusive THEN round(v_gross-v_net,2) ELSE round(v_net*v_rate/100,2) END;
    v_gross:=round(v_net+v_tax,2);
    IF v_gross<=0 THEN RAISE EXCEPTION 'Each adjustment item must have a positive amount.'; END IF;
    IF p_adjustment_type='credit_note' THEN
      SELECT coalesce(sum(ai.gross_amount),0) INTO v_reserved FROM public.fiscal_adjustment_items ai JOIN public.fiscal_adjustments a ON a.id=ai.fiscal_adjustment_id
      WHERE ai.original_fiscal_document_item_id=v_source.id AND a.adjustment_type='credit_note' AND a.approval_status IN ('pending','approved');
      IF v_reserved+v_gross>v_source.gross_amount+0.01 THEN RAISE EXCEPTION 'Cumulative credit notes cannot exceed the eligible amount on an original fiscal item.'; END IF;
    END IF;
    v_return:=p_adjustment_type='credit_note' AND p_correction_kind='product_return' AND coalesce((v_line->>'return_to_inventory')::boolean,false);
    INSERT INTO public.fiscal_adjustment_items(organization_id,fiscal_adjustment_id,original_fiscal_document_item_id,product_id,description,quantity,unit_price,net_amount,tax_amount,gross_amount,commodity_code,goods_or_service_id,classification,unit_of_measure_code,tax_category,vat_rate,tax_inclusive,return_to_inventory)
    VALUES(v_org,v_adjustment,v_source.id,v_source.product_id,v_source.description,v_qty,v_price,v_net,v_tax,v_gross,v_source.commodity_code,v_source.goods_or_service_id,v_source.classification,v_source.unit_of_measure_code,v_source.tax_category,v_rate,v_inclusive,v_return);
  END LOOP;
  SELECT coalesce(sum(net_amount),0),coalesce(sum(tax_amount),0),coalesce(sum(gross_amount),0) INTO v_net,v_tax,v_gross FROM public.fiscal_adjustment_items WHERE fiscal_adjustment_id=v_adjustment;
  IF p_adjustment_type='credit_note' AND coalesce(p_refund_expected_amount,0)>v_gross+0.01 THEN RAISE EXCEPTION 'The planned customer refund cannot exceed the requested credit note total.'; END IF;
  UPDATE public.fiscal_adjustments SET requested_net_amount=v_net,requested_tax_amount=v_tax,requested_gross_amount=v_gross,inventory_status=CASE WHEN EXISTS(SELECT 1 FROM public.fiscal_adjustment_items WHERE fiscal_adjustment_id=v_adjustment AND return_to_inventory) THEN 'pending' ELSE 'not_required' END WHERE id=v_adjustment;
  INSERT INTO public.fiscal_audit_logs(organization_id,actor_id,action,details) VALUES(v_org,auth.uid(),'fiscal_adjustment_requested',jsonb_build_object('fiscal_adjustment_id',v_adjustment,'original_fiscal_document_id',v_original.id,'type',p_adjustment_type,'reason',trim(p_reason)));
  RETURN v_adjustment;
END $$;

CREATE OR REPLACE FUNCTION public.approve_fiscal_adjustment(p_fiscal_adjustment_id uuid,p_approved boolean,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_role text; v_adjustment public.fiscal_adjustments%ROWTYPE; v_original public.fiscal_documents%ROWTYPE; v_doc uuid; v_lines jsonb; v_customer jsonb; v_enabled boolean; v_returned boolean:=false;
BEGIN
  SELECT organization_id,lower(coalesce(role,'')) INTO v_org,v_role FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL OR (NOT public.is_platform_admin() AND v_role NOT IN ('manager','supervisor','admin','super_admin')) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Supervisor approval is required for a fiscal adjustment.'; END IF;
  SELECT * INTO v_adjustment FROM public.fiscal_adjustments WHERE id=p_fiscal_adjustment_id AND organization_id=v_org FOR UPDATE;
  IF v_adjustment.id IS NULL OR v_adjustment.approval_status<>'pending' THEN RAISE EXCEPTION 'This fiscal adjustment is not awaiting approval.'; END IF;
  IF NOT p_approved THEN
    UPDATE public.fiscal_adjustments SET approval_status='rejected',rejected_by=auth.uid(),rejected_at=now(),approval_note=nullif(trim(coalesce(p_note,'')),''),accounting_status='not_required',inventory_status='not_required',refund_status='not_required' WHERE id=v_adjustment.id;
    INSERT INTO public.fiscal_audit_logs(organization_id,actor_id,action,details) VALUES(v_org,auth.uid(),'fiscal_adjustment_rejected',jsonb_build_object('fiscal_adjustment_id',v_adjustment.id,'note',p_note));
    RETURN jsonb_build_object('decision','rejected');
  END IF;
  SELECT * INTO v_original FROM public.fiscal_documents WHERE id=v_adjustment.original_fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_original.id IS NULL OR v_original.status NOT IN ('fiscalised','partially_credited','fully_credited') THEN RAISE EXCEPTION 'The original fiscal document can no longer be adjusted.'; END IF;
  IF v_adjustment.adjustment_type='credit_note' AND v_original.status='fully_credited' THEN RAISE EXCEPTION 'The original document is already fully credited.'; END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id',product_id,'description',description,'quantity',quantity,'unit_price',unit_price,'net_amount',net_amount,'tax_amount',tax_amount,'gross_amount',gross_amount,'commodity_code',commodity_code,'goods_or_service_id',goods_or_service_id,'classification',classification,'unit_of_measure_code',unit_of_measure_code,'tax_category',tax_category,'vat_rate',vat_rate,'tax_inclusive',tax_inclusive) ORDER BY id) INTO v_lines FROM public.fiscal_adjustment_items WHERE fiscal_adjustment_id=v_adjustment.id;
  v_customer:=jsonb_build_object('name',v_original.customer_name,'tin',v_original.customer_tin,'address',v_original.customer_address,'phone',v_original.customer_phone,'email',v_original.customer_email,'buyer_type',v_original.buyer_type);
  -- Create the adjustment draft without an original reference, then link it. This
  -- preserves the existing generic draft helper without creating a duplicate adjustment row.
  v_doc:=public.create_fiscal_document_draft('fiscal_adjustment',v_adjustment.id::text,v_adjustment.adjustment_type,'fiscal_adjustment_approved','fiscal-adjustment:'||v_adjustment.id::text,v_lines,'[]'::jsonb,v_customer,v_original.currency,v_original.exchange_rate,v_original.hospitality_branch_id,NULL,jsonb_build_object('fiscal_adjustment_id',v_adjustment.id,'original_fiscal_document_id',v_original.id,'reason',v_adjustment.reason,'correction_kind',v_adjustment.correction_kind));
  UPDATE public.fiscal_documents SET original_fiscal_document_id=v_original.id,source_reference=coalesce(v_original.fiscal_document_number,v_original.id::text) WHERE id=v_doc AND status='draft';
  SELECT enabled INTO v_enabled FROM public.efris_configurations WHERE organization_id=v_org;
  UPDATE public.fiscal_adjustments SET approval_status='approved',approved_by=auth.uid(),approved_at=now(),approval_note=nullif(trim(coalesce(p_note,'')),''),adjustment_fiscal_document_id=v_doc,accounting_status='pending',fiscal_status=CASE WHEN coalesce(v_enabled,false) THEN 'pending_submission' ELSE 'not_submitted' END WHERE id=v_adjustment.id;
  IF coalesce(v_enabled,false) THEN PERFORM public.queue_fiscal_document(v_doc); END IF;
  IF v_adjustment.adjustment_type='credit_note' THEN
    INSERT INTO public.product_stock_movements(organization_id,product_id,movement_date,source_type,source_id,quantity_in,quantity_out,unit_cost,note)
    SELECT v_org,ai.product_id,now(),'fiscal_adjustment_return',v_adjustment.id,ai.quantity,0,coalesce(p.cost_price,0),'Fiscal credit-note return '||v_adjustment.id::text
    FROM public.fiscal_adjustment_items ai JOIN public.products p ON p.id=ai.product_id AND p.organization_id=v_org
    WHERE ai.fiscal_adjustment_id=v_adjustment.id AND ai.return_to_inventory AND coalesce(p.track_inventory,true);
    SELECT EXISTS(SELECT 1 FROM public.fiscal_adjustment_items ai JOIN public.products p ON p.id=ai.product_id AND p.organization_id=v_org WHERE ai.fiscal_adjustment_id=v_adjustment.id AND ai.return_to_inventory AND coalesce(p.track_inventory,true)) INTO v_returned;
    UPDATE public.fiscal_adjustments SET inventory_status=CASE WHEN v_returned THEN 'posted' ELSE 'not_required' END WHERE id=v_adjustment.id;
  ELSE
    UPDATE public.fiscal_adjustments SET inventory_status='not_required',refund_status='not_required' WHERE id=v_adjustment.id;
  END IF;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,v_doc,auth.uid(),'fiscal_adjustment_approved',jsonb_build_object('fiscal_adjustment_id',v_adjustment.id,'original_fiscal_document_id',v_original.id,'type',v_adjustment.adjustment_type));
  RETURN jsonb_build_object('decision',CASE WHEN coalesce(v_enabled,false) THEN 'queued' ELSE 'not_submitted' END,'fiscal_document_id',v_doc);
END $$;

CREATE OR REPLACE FUNCTION public.record_fiscal_adjustment_refund(p_fiscal_adjustment_id uuid,p_amount numeric,p_payment_method text,p_payment_reference text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_role text; v_adjustment public.fiscal_adjustments%ROWTYPE; v_paid numeric; v_refund uuid;
BEGIN
  SELECT organization_id,lower(coalesce(role,'')) INTO v_org,v_role FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL OR (NOT public.is_platform_admin() AND v_role NOT IN ('manager','supervisor','admin','super_admin','accountant')) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='An authorised supervisor, accountant, or manager must record a customer refund.'; END IF;
  SELECT * INTO v_adjustment FROM public.fiscal_adjustments WHERE id=p_fiscal_adjustment_id AND organization_id=v_org FOR UPDATE;
  IF v_adjustment.id IS NULL OR v_adjustment.adjustment_type<>'credit_note' OR v_adjustment.approval_status<>'approved' OR v_adjustment.fiscal_status<>'fiscalised' THEN RAISE EXCEPTION 'A customer refund can be recorded only for an approved, accepted fiscal credit note.'; END IF;
  IF p_amount<=0 OR nullif(trim(coalesce(p_payment_method,'')),'') IS NULL THEN RAISE EXCEPTION 'A positive refund amount and payment method are required.'; END IF;
  SELECT coalesce(sum(amount),0) INTO v_paid FROM public.fiscal_adjustment_refunds WHERE fiscal_adjustment_id=v_adjustment.id AND status='paid';
  IF v_paid+p_amount>v_adjustment.refund_expected_amount+0.01 THEN RAISE EXCEPTION 'The customer refund exceeds the approved refund amount.'; END IF;
  INSERT INTO public.fiscal_adjustment_refunds(organization_id,fiscal_adjustment_id,amount,payment_method,payment_reference,status,paid_at,recorded_by)
  VALUES(v_org,v_adjustment.id,p_amount,trim(p_payment_method),nullif(trim(coalesce(p_payment_reference,'')),''),'paid',now(),auth.uid()) RETURNING id INTO v_refund;
  UPDATE public.fiscal_adjustments SET refund_status=CASE WHEN v_paid+p_amount>=refund_expected_amount-0.01 THEN 'paid' ELSE 'partial' END WHERE id=v_adjustment.id;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,v_adjustment.adjustment_fiscal_document_id,auth.uid(),'fiscal_adjustment_refund_recorded',jsonb_build_object('fiscal_adjustment_id',v_adjustment.id,'refund_id',v_refund,'amount',p_amount));
  RETURN v_refund;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_fiscal_adjustment_request(p_fiscal_adjustment_id uuid,p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_adjustment public.fiscal_adjustments%ROWTYPE;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  SELECT * INTO v_adjustment FROM public.fiscal_adjustments WHERE id=p_fiscal_adjustment_id AND organization_id=v_org FOR UPDATE;
  IF v_adjustment.id IS NULL OR v_adjustment.approval_status<>'pending' OR (v_adjustment.created_by IS DISTINCT FROM auth.uid() AND NOT public.is_platform_admin()) THEN RAISE EXCEPTION 'Only the requester may cancel a pending fiscal adjustment request.'; END IF;
  UPDATE public.fiscal_adjustments SET approval_status='cancelled',approval_note=coalesce(nullif(trim(coalesce(p_reason,'')),''),'Cancelled before approval.'),accounting_status='not_required',inventory_status='not_required',refund_status='not_required' WHERE id=v_adjustment.id;
END $$;

CREATE OR REPLACE FUNCTION public.sync_fiscal_adjustment_document_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_original public.fiscal_documents%ROWTYPE; v_credited numeric;
BEGIN
  IF NEW.document_type NOT IN ('credit_note','debit_note') OR NEW.original_fiscal_document_id IS NULL THEN RETURN NEW; END IF;
  UPDATE public.fiscal_adjustments SET fiscal_status=CASE NEW.status WHEN 'fiscalised' THEN 'fiscalised' WHEN 'retry_pending' THEN 'retry_pending' WHEN 'rejected' THEN 'rejected' WHEN 'reconciliation_required' THEN 'reconciliation_required' ELSE fiscal_status END WHERE adjustment_fiscal_document_id=NEW.id;
  IF NEW.document_type='credit_note' AND NEW.status='fiscalised' THEN
    SELECT * INTO v_original FROM public.fiscal_documents WHERE id=NEW.original_fiscal_document_id FOR UPDATE;
    SELECT coalesce(sum(gross_amount),0) INTO v_credited FROM public.fiscal_documents WHERE original_fiscal_document_id=v_original.id AND document_type='credit_note' AND status='fiscalised';
    UPDATE public.fiscal_documents SET status=CASE WHEN v_credited>=v_original.gross_amount-0.01 THEN 'fully_credited' ELSE 'partially_credited' END WHERE id=v_original.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_sync_fiscal_adjustment_document_status ON public.fiscal_documents;
CREATE TRIGGER trg_sync_fiscal_adjustment_document_status AFTER UPDATE OF status ON public.fiscal_documents FOR EACH ROW EXECUTE FUNCTION public.sync_fiscal_adjustment_document_status();

REVOKE ALL ON FUNCTION public.request_fiscal_adjustment(uuid,text,text,text,jsonb,numeric,text),public.approve_fiscal_adjustment(uuid,boolean,text),public.record_fiscal_adjustment_refund(uuid,numeric,text,text),public.cancel_fiscal_adjustment_request(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_fiscal_adjustment(uuid,text,text,text,jsonb,numeric,text),public.approve_fiscal_adjustment(uuid,boolean,text),public.record_fiscal_adjustment_refund(uuid,numeric,text,text),public.cancel_fiscal_adjustment_request(uuid,text) TO authenticated;

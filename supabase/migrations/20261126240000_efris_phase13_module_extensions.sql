-- Phase 13: extend the central EFRIS engine to other BOAT modules without
-- treating every accounting movement as a taxable supply. Each source must be
-- explicitly enabled and mapped by the organisation before it can fiscalise.

CREATE TABLE IF NOT EXISTS public.efris_module_fiscalisation_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source_module text NOT NULL CHECK (source_module IN ('retail_pos','clinic_pos','marketplace','school','manufacturing','general_accounting')),
  supply_event text NOT NULL,
  document_type text NOT NULL CHECK (document_type IN ('receipt','invoice')),
  fiscal_treatment text NOT NULL DEFAULT 'not_reportable' CHECK (fiscal_treatment IN ('taxable','zero_rated','exempt','not_reportable')),
  fiscalisation_required boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  note text,
  created_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,source_module,supply_event,document_type)
);
CREATE INDEX IF NOT EXISTS efris_module_fiscalisation_policies_lookup_idx ON public.efris_module_fiscalisation_policies(organization_id,source_module,active);
ALTER TABLE public.efris_module_fiscalisation_policies ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_module_fiscalisation_policy_read ON public.efris_module_fiscalisation_policies FOR SELECT TO authenticated
  USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_module_fiscalisation_policy_manage ON public.efris_module_fiscalisation_policies FOR ALL TO authenticated
  USING(public.has_efris_permission(organization_id,'efris_configuration_manage'))
  WITH CHECK(public.has_efris_permission(organization_id,'efris_configuration_manage'));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_module_fiscalisation_policies TO authenticated;
GRANT ALL ON public.efris_module_fiscalisation_policies TO service_role;
DROP TRIGGER IF EXISTS trg_efris_module_fiscalisation_policies_touch ON public.efris_module_fiscalisation_policies;
CREATE TRIGGER trg_efris_module_fiscalisation_policies_touch BEFORE UPDATE ON public.efris_module_fiscalisation_policies FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();

CREATE TABLE IF NOT EXISTS public.efris_module_item_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source_module text NOT NULL CHECK (source_module IN ('marketplace','school')),
  source_reference text NOT NULL,
  display_name text NOT NULL,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  fiscal_treatment text NOT NULL DEFAULT 'not_reportable' CHECK (fiscal_treatment IN ('taxable','zero_rated','exempt','not_reportable')),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,source_module,source_reference)
);
CREATE INDEX IF NOT EXISTS efris_module_item_mappings_lookup_idx ON public.efris_module_item_mappings(organization_id,source_module,source_reference) WHERE active;
ALTER TABLE public.efris_module_item_mappings ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_module_item_mapping_read ON public.efris_module_item_mappings FOR SELECT TO authenticated
  USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_module_item_mapping_manage ON public.efris_module_item_mappings FOR ALL TO authenticated
  USING(public.has_efris_permission(organization_id,'efris_product_mapping_manage'))
  WITH CHECK(public.has_efris_permission(organization_id,'efris_product_mapping_manage'));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_module_item_mappings TO authenticated;
GRANT ALL ON public.efris_module_item_mappings TO service_role;
DROP TRIGGER IF EXISTS trg_efris_module_item_mappings_touch ON public.efris_module_item_mappings;
CREATE TRIGGER trg_efris_module_item_mappings_touch BEFORE UPDATE ON public.efris_module_item_mappings FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();

CREATE OR REPLACE FUNCTION public.validate_efris_module_item_mapping()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_product_org uuid;
BEGIN
  SELECT organization_id INTO v_product_org FROM public.products WHERE id=NEW.product_id;
  IF v_product_org IS NULL OR v_product_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='A module item mapping must use a product from the same organization.';
  END IF;
  NEW.source_reference:=trim(NEW.source_reference);
  NEW.display_name:=trim(NEW.display_name);
  IF NEW.source_reference='' OR NEW.display_name='' THEN RAISE EXCEPTION 'A source reference and display name are required.'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_validate_efris_module_item_mapping ON public.efris_module_item_mappings;
CREATE TRIGGER trg_validate_efris_module_item_mapping BEFORE INSERT OR UPDATE ON public.efris_module_item_mappings FOR EACH ROW EXECUTE FUNCTION public.validate_efris_module_item_mapping();

-- This single gateway makes configuration explicit. It is intentionally not
-- called by savings, loans, internal transfers, payroll or other financial
-- movements that are not evidence of a supply.
CREATE OR REPLACE FUNCTION public.submit_efris_module_document(
  p_source_module text,
  p_source_transaction_id text,
  p_supply_event text,
  p_document_type text,
  p_lines jsonb,
  p_payments jsonb DEFAULT '[]'::jsonb,
  p_customer jsonb DEFAULT '{}'::jsonb,
  p_currency text DEFAULT 'UGX',
  p_snapshot jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_config public.efris_configurations%ROWTYPE; v_policy public.efris_module_fiscalisation_policies%ROWTYPE; v_rule public.efris_fiscalisation_rules%ROWTYPE; v_document_id uuid; v_document_status text; v_idempotency_key text;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org,'efris_document_submit') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fiscal document submission permission is required.';
  END IF;
  IF p_source_module NOT IN ('retail_pos','clinic_pos','marketplace','school','manufacturing','general_accounting') OR nullif(trim(coalesce(p_source_transaction_id,'')),'') IS NULL OR nullif(trim(coalesce(p_supply_event,'')),'') IS NULL OR p_document_type NOT IN ('receipt','invoice') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='A supported source, source reference, supply event and receipt or invoice type are required.';
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines)<>'array' OR jsonb_array_length(p_lines)=0 THEN RAISE EXCEPTION 'At least one mapped supply line is required.'; END IF;
  SELECT * INTO v_config FROM public.efris_configurations WHERE organization_id=v_org;
  IF v_config.id IS NULL OR NOT v_config.enabled THEN RETURN jsonb_build_object('decision','not_enabled','reason','EFRIS is not enabled for this organisation.'); END IF;
  SELECT * INTO v_policy FROM public.efris_module_fiscalisation_policies
    WHERE organization_id=v_org AND source_module=p_source_module AND supply_event=trim(p_supply_event) AND document_type=p_document_type AND active
    LIMIT 1;
  IF v_policy.id IS NULL OR v_policy.fiscal_treatment='not_reportable' OR NOT v_policy.fiscalisation_required THEN
    RETURN jsonb_build_object('decision','not_reportable','reason','This source event has not been explicitly configured as a fiscalisable supply.');
  END IF;
  SELECT * INTO v_rule FROM public.efris_fiscalisation_rules
    WHERE organization_id=v_org AND source_module=p_source_module AND supply_event=trim(p_supply_event) AND document_type=p_document_type AND active
      AND effective_from<=current_date AND (effective_to IS NULL OR effective_to>=current_date)
    ORDER BY effective_from DESC LIMIT 1;
  IF v_rule.id IS NULL THEN RETURN jsonb_build_object('decision','requires_review','reason','No active EFRIS fiscalisation rule matches this configured supply event.'); END IF;
  IF NOT v_rule.fiscalisation_required THEN RETURN jsonb_build_object('decision','not_required','rule_id',v_rule.id); END IF;
  v_idempotency_key:=p_source_module||':'||trim(p_source_transaction_id)||':'||p_document_type;
  SELECT id,status INTO v_document_id,v_document_status FROM public.fiscal_documents WHERE organization_id=v_org AND idempotency_key=v_idempotency_key FOR UPDATE;
  IF v_document_id IS NULL THEN
    v_document_id:=public.create_fiscal_document_draft(p_source_module,trim(p_source_transaction_id),p_document_type,trim(p_supply_event),v_idempotency_key,p_lines,coalesce(p_payments,'[]'::jsonb),coalesce(p_customer,'{}'::jsonb),coalesce(nullif(trim(p_currency),''),'UGX'),NULL,NULL,coalesce(p_snapshot,'{}'::jsonb));
    SELECT status INTO v_document_status FROM public.fiscal_documents WHERE id=v_document_id;
  END IF;
  IF v_document_status='draft' THEN PERFORM public.queue_fiscal_document(v_document_id); ELSE RETURN jsonb_build_object('decision','already_created','fiscal_document_id',v_document_id,'status',v_document_status); END IF;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details)
    VALUES(v_org,v_document_id,auth.uid(),'module_fiscal_document_queued',jsonb_build_object('source_module',p_source_module,'source_transaction_id',p_source_transaction_id,'supply_event',p_supply_event,'policy_id',v_policy.id,'rule_id',v_rule.id));
  RETURN jsonb_build_object('decision','queued','fiscal_document_id',v_document_id,'policy_id',v_policy.id,'rule_id',v_rule.id);
END $$;

CREATE OR REPLACE FUNCTION public.fiscalise_retail_pos_sale(p_retail_sale_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_sale public.retail_sales%ROWTYPE; v_lines jsonb; v_payments jsonb; v_source text; v_document_type text;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='No active organization context.'; END IF;
  SELECT * INTO v_sale FROM public.retail_sales WHERE id=p_retail_sale_id AND organization_id=v_org FOR SHARE;
  IF v_sale.id IS NULL OR v_sale.sale_status<>'posted' THEN RAISE EXCEPTION 'Only a posted retail or clinic sale may be fiscalised.'; END IF;
  IF EXISTS(SELECT 1 FROM public.retail_sale_lines WHERE sale_id=v_sale.id AND product_id IS NULL) THEN RETURN jsonb_build_object('decision','requires_review','reason','Every retail or clinic sale line needs a mapped BOAT product before it can be fiscalised.'); END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id',product_id,'description',description,'quantity',quantity,'unit_price',unit_price,'gross_amount',line_total) ORDER BY line_no) INTO v_lines FROM public.retail_sale_lines WHERE sale_id=v_sale.id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('payment_method',payment_method,'amount',amount,'payment_status',payment_status,'reference',reference) ORDER BY paid_at,id),'[]'::jsonb) INTO v_payments FROM public.retail_sale_payments WHERE sale_id=v_sale.id;
  v_source:=CASE WHEN v_sale.clinic_patient_id IS NULL THEN 'retail_pos' ELSE 'clinic_pos' END;
  v_document_type:=CASE WHEN coalesce(v_sale.sale_type,'cash')='cash' THEN 'receipt' ELSE 'invoice' END;
  RETURN public.submit_efris_module_document(v_source,v_sale.id::text,'sale_completed',v_document_type,v_lines,v_payments,jsonb_build_object('name',v_sale.customer_name,'phone',v_sale.customer_phone),coalesce((SELECT default_currency FROM public.efris_configurations WHERE organization_id=v_org),'UGX'),jsonb_build_object('retail_sale_number',v_sale.sale_number,'sale_type',v_sale.sale_type,'clinic_patient_id',v_sale.clinic_patient_id,'amount_paid',v_sale.amount_paid,'amount_due',v_sale.amount_due));
END $$;

CREATE OR REPLACE FUNCTION public.fiscalise_marketplace_order(p_marketplace_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_order public.marketplace_orders%ROWTYPE; v_customer record; v_lines jsonb; v_unmapped integer;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='No active organization context.'; END IF;
  SELECT * INTO v_order FROM public.marketplace_orders WHERE id=p_marketplace_order_id AND organization_id=v_org FOR SHARE;
  IF v_order.id IS NULL OR v_order.status NOT IN ('paid','fulfilled') THEN RAISE EXCEPTION 'Only a paid or fulfilled merchant order may be fiscalised.'; END IF;
  SELECT count(*) INTO v_unmapped FROM public.marketplace_order_items item
    LEFT JOIN public.efris_module_item_mappings map ON map.organization_id=v_org AND map.source_module='marketplace' AND map.source_reference=item.listing_id::text AND map.active AND map.fiscal_treatment<>'not_reportable'
    WHERE item.order_id=v_order.id AND map.id IS NULL;
  IF v_unmapped>0 THEN RETURN jsonb_build_object('decision','requires_review','reason','Map every marketplace listing as a taxable, zero-rated or exempt merchant supply before fiscalising the order.','unmapped_item_count',v_unmapped); END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id',map.product_id,'description',item.title,'quantity',item.quantity,'unit_price',item.unit_price,'gross_amount',item.total_amount) ORDER BY item.id) INTO v_lines
  FROM public.marketplace_order_items item JOIN public.efris_module_item_mappings map ON map.organization_id=v_org AND map.source_module='marketplace' AND map.source_reference=item.listing_id::text AND map.active AND map.fiscal_treatment<>'not_reportable' WHERE item.order_id=v_order.id;
  IF v_lines IS NULL THEN RETURN jsonb_build_object('decision','requires_review','reason','The marketplace order has no mapped merchant supply lines.'); END IF;
  SELECT full_name,phone,email INTO v_customer FROM public.marketplace_customers WHERE id=v_order.customer_id;
  RETURN public.submit_efris_module_document('marketplace',v_order.id::text,'order_paid','receipt',v_lines,jsonb_build_array(jsonb_build_object('payment_method','marketplace','amount',v_order.gross_amount,'payment_status','completed','reference',v_order.payment_reference)),jsonb_build_object('name',v_customer.full_name,'phone',v_customer.phone,'email',v_customer.email),v_order.currency,jsonb_build_object('marketplace_order_number',v_order.order_number,'merchant_id',v_order.merchant_id,'platform_fee',v_order.platform_fee,'merchant_amount',v_order.merchant_amount,'commission_excluded_from_fiscal_sale',true));
END $$;

CREATE OR REPLACE FUNCTION public.fiscalise_school_invoice(p_student_invoice_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_invoice public.student_invoices%ROWTYPE; v_student record; v_lines jsonb; v_unmapped integer;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='No active organization context.'; END IF;
  SELECT * INTO v_invoice FROM public.student_invoices WHERE id=p_student_invoice_id AND organization_id=v_org FOR SHARE;
  IF v_invoice.id IS NULL OR v_invoice.status='cancelled' THEN RAISE EXCEPTION 'Only an active school invoice may be assessed for fiscalisation.'; END IF;
  SELECT count(*) INTO v_unmapped FROM jsonb_array_elements(coalesce(v_invoice.line_items,'[]'::jsonb)) item
    LEFT JOIN public.efris_module_item_mappings map ON map.organization_id=v_org AND map.source_module='school' AND map.source_reference=coalesce(nullif(item->>'code',''),nullif(item->>'label','')) AND map.active
    WHERE coalesce((item->>'amount')::numeric,0)>0 AND (map.id IS NULL OR map.fiscal_treatment='not_reportable');
  IF v_unmapped>0 THEN RETURN jsonb_build_object('decision','not_reportable','reason','No complete taxable, zero-rated or exempt school-service mapping is configured. Educational fees remain non-fiscalised unless explicitly configured.','unmapped_item_count',v_unmapped); END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id',map.product_id,'description',coalesce(item->>'label',item->>'code','School service'),'quantity',1,'unit_price',coalesce((item->>'amount')::numeric,0),'gross_amount',coalesce((item->>'amount')::numeric,0))) INTO v_lines
  FROM jsonb_array_elements(coalesce(v_invoice.line_items,'[]'::jsonb)) item JOIN public.efris_module_item_mappings map ON map.organization_id=v_org AND map.source_module='school' AND map.source_reference=coalesce(nullif(item->>'code',''),nullif(item->>'label','')) AND map.active AND map.fiscal_treatment<>'not_reportable' WHERE coalesce((item->>'amount')::numeric,0)>0;
  IF v_lines IS NULL THEN RETURN jsonb_build_object('decision','not_reportable','reason','This school invoice has no explicitly fiscalisable supply lines.'); END IF;
  SELECT trim(concat_ws(' ',first_name,last_name)) AS full_name,admission_number INTO v_student FROM public.students WHERE id=v_invoice.student_id;
  RETURN public.submit_efris_module_document('school',v_invoice.id::text,'taxable_service_invoice','invoice',v_lines,'[]'::jsonb,jsonb_build_object('name',v_student.full_name,'reference',v_student.admission_number),coalesce((SELECT default_currency FROM public.efris_configurations WHERE organization_id=v_org),'UGX'),jsonb_build_object('school_invoice_number',v_invoice.invoice_number,'academic_year',v_invoice.academic_year,'term_name',v_invoice.term_name,'discount_amount',v_invoice.discount_amount,'bursary_amount',v_invoice.bursary_amount,'scholarship_amount',v_invoice.scholarship_amount));
END $$;

CREATE OR REPLACE FUNCTION public.fiscalise_general_accounting_supply(p_source_reference text,p_document_type text,p_supply_event text,p_lines jsonb,p_payments jsonb DEFAULT '[]'::jsonb,p_customer jsonb DEFAULT '{}'::jsonb,p_currency text DEFAULT 'UGX',p_snapshot jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  -- This is an explicit source-document gateway. It intentionally accepts no
  -- journal, savings, loan or internal-transfer identifier and never scans
  -- accounting movements for automatic fiscalisation.
  RETURN public.submit_efris_module_document('general_accounting',p_source_reference,p_supply_event,p_document_type,p_lines,p_payments,p_customer,p_currency,p_snapshot);
END $$;

CREATE OR REPLACE FUNCTION public.fiscalise_manufacturing_supply(p_source_reference text,p_document_type text,p_supply_event text,p_lines jsonb,p_payments jsonb DEFAULT '[]'::jsonb,p_customer jsonb DEFAULT '{}'::jsonb,p_currency text DEFAULT 'UGX',p_snapshot jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  -- Finished-goods counter sales are already picked up through retail POS.
  -- This explicit gateway covers wholesale invoices and distributor supplies
  -- from their approved source document, never a production or stock movement.
  RETURN public.submit_efris_module_document('manufacturing',p_source_reference,p_supply_event,p_document_type,p_lines,p_payments,p_customer,p_currency,p_snapshot);
END $$;

REVOKE ALL ON FUNCTION public.submit_efris_module_document(text,text,text,text,jsonb,jsonb,jsonb,text,jsonb),public.fiscalise_retail_pos_sale(uuid),public.fiscalise_marketplace_order(uuid),public.fiscalise_school_invoice(uuid),public.fiscalise_general_accounting_supply(text,text,text,jsonb,jsonb,jsonb,text,jsonb),public.fiscalise_manufacturing_supply(text,text,text,jsonb,jsonb,jsonb,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_efris_module_document(text,text,text,text,jsonb,jsonb,jsonb,text,jsonb),public.fiscalise_retail_pos_sale(uuid),public.fiscalise_marketplace_order(uuid),public.fiscalise_school_invoice(uuid),public.fiscalise_general_accounting_supply(text,text,text,jsonb,jsonb,jsonb,text,jsonb),public.fiscalise_manufacturing_supply(text,text,text,jsonb,jsonb,jsonb,text,jsonb) TO authenticated;

-- Phase 4: provider-neutral fiscal document engine. It models BOAT documents
-- and their lifecycle; it does not assert that any document was accepted by URA.

ALTER TABLE public.fiscal_documents
  ADD COLUMN IF NOT EXISTS supply_event text,
  ADD COLUMN IF NOT EXISTS supply_event_at timestamptz,
  ADD COLUMN IF NOT EXISTS customer_address text,
  ADD COLUMN IF NOT EXISTS customer_phone text,
  ADD COLUMN IF NOT EXISTS customer_email text,
  ADD COLUMN IF NOT EXISTS buyer_type text CHECK(buyer_type IS NULL OR buyer_type IN ('business','consumer')),
  ADD COLUMN IF NOT EXISTS source_reference text;

CREATE TABLE IF NOT EXISTS public.fiscal_document_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_document_id uuid NOT NULL REFERENCES public.fiscal_documents(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  line_number integer NOT NULL CHECK(line_number>0),
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  description text NOT NULL,
  quantity numeric(18,4) NOT NULL CHECK(quantity>0),
  unit_price numeric(18,4) NOT NULL CHECK(unit_price>=0),
  discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(discount_amount>=0),
  net_amount numeric(18,2) NOT NULL CHECK(net_amount>=0),
  tax_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(tax_amount>=0),
  gross_amount numeric(18,2) NOT NULL CHECK(gross_amount>=0),
  commodity_code text,
  goods_or_service_id text,
  classification text,
  unit_of_measure_code text,
  tax_category text,
  vat_rate numeric(7,4),
  immutable_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(fiscal_document_id,line_number),
  CHECK(gross_amount=round(net_amount+tax_amount,2))
);
CREATE INDEX IF NOT EXISTS fiscal_document_items_doc_idx ON public.fiscal_document_items(fiscal_document_id,line_number);

CREATE TABLE IF NOT EXISTS public.fiscal_document_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_document_id uuid NOT NULL REFERENCES public.fiscal_documents(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  payment_method text NOT NULL,
  amount numeric(18,2) NOT NULL CHECK(amount>=0),
  payment_reference text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiscal_document_payments_doc_idx ON public.fiscal_document_payments(fiscal_document_id);

CREATE TABLE IF NOT EXISTS public.fiscal_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  original_fiscal_document_id uuid NOT NULL REFERENCES public.fiscal_documents(id) ON DELETE RESTRICT,
  adjustment_fiscal_document_id uuid UNIQUE REFERENCES public.fiscal_documents(id) ON DELETE RESTRICT,
  adjustment_type text NOT NULL CHECK(adjustment_type IN ('credit_note','debit_note')),
  reason text NOT NULL,
  approved_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_document_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_document_id uuid NOT NULL REFERENCES public.fiscal_documents(id) ON DELETE CASCADE,
  previous_status text,
  next_status text NOT NULL,
  actor_id uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiscal_document_status_history_doc_idx ON public.fiscal_document_status_history(fiscal_document_id,created_at);

CREATE TABLE IF NOT EXISTS public.efris_fiscalisation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source_module text NOT NULL,
  supply_event text NOT NULL,
  document_type text NOT NULL CHECK(document_type IN ('receipt','invoice','credit_note','debit_note')),
  fiscalisation_required boolean NOT NULL,
  effective_from date NOT NULL DEFAULT current_date,
  effective_to date,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(effective_to IS NULL OR effective_to>=effective_from),
  UNIQUE(organization_id,source_module,supply_event,document_type,effective_from)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['fiscal_document_items','fiscal_document_payments','fiscal_adjustments','fiscal_document_status_history','efris_fiscalisation_rules'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role',t);
  END LOOP;
END $$;
CREATE POLICY fiscal_document_items_read ON public.fiscal_document_items FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY fiscal_document_payments_read ON public.fiscal_document_payments FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY fiscal_adjustments_read ON public.fiscal_adjustments FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY fiscal_status_history_read ON public.fiscal_document_status_history FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_fiscal_rules_read ON public.efris_fiscalisation_rules FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_fiscal_rules_manage ON public.efris_fiscalisation_rules FOR ALL TO authenticated USING(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_fiscalisation_rules.organization_id AND lower(s.role) IN ('admin','super_admin','manager'))) WITH CHECK(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_fiscalisation_rules.organization_id AND lower(s.role) IN ('admin','super_admin','manager')));
GRANT SELECT ON public.fiscal_document_items,public.fiscal_document_payments,public.fiscal_adjustments,public.fiscal_document_status_history TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_fiscalisation_rules TO authenticated;

CREATE OR REPLACE FUNCTION public.record_fiscal_document_status_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.fiscal_document_status_history(organization_id,fiscal_document_id,previous_status,next_status,actor_id)
    VALUES(NEW.organization_id,NEW.id,CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.status END,NEW.status,auth.uid());
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_fiscal_document_status_history ON public.fiscal_documents;
CREATE TRIGGER trg_fiscal_document_status_history AFTER INSERT OR UPDATE OF status ON public.fiscal_documents FOR EACH ROW EXECUTE FUNCTION public.record_fiscal_document_status_history();

CREATE OR REPLACE FUNCTION public.evaluate_fiscalisation_requirement(p_source_module text,p_supply_event text,p_document_type text,p_event_date date DEFAULT current_date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_rule public.efris_fiscalisation_rules%ROWTYPE; v_enabled boolean;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='No active organization context.'; END IF;
  SELECT enabled INTO v_enabled FROM public.efris_configurations WHERE organization_id=v_org;
  IF NOT coalesce(v_enabled,false) THEN RETURN jsonb_build_object('decision','not_enabled','requires_fiscalisation',false); END IF;
  SELECT * INTO v_rule FROM public.efris_fiscalisation_rules WHERE organization_id=v_org AND source_module=p_source_module AND supply_event=p_supply_event AND document_type=p_document_type AND active AND effective_from<=coalesce(p_event_date,current_date) AND (effective_to IS NULL OR effective_to>=coalesce(p_event_date,current_date)) ORDER BY effective_from DESC LIMIT 1;
  IF v_rule.id IS NULL THEN RETURN jsonb_build_object('decision','requires_review','requires_fiscalisation',NULL,'reason','No approved fiscalisation rule matches this supply event.'); END IF;
  RETURN jsonb_build_object('decision',CASE WHEN v_rule.fiscalisation_required THEN 'required' ELSE 'not_required' END,'requires_fiscalisation',v_rule.fiscalisation_required,'rule_id',v_rule.id);
END $$;

CREATE OR REPLACE FUNCTION public.create_fiscal_document_draft(p_source_module text,p_source_transaction_id text,p_document_type text,p_supply_event text,p_idempotency_key text,p_lines jsonb,p_payments jsonb DEFAULT '[]'::jsonb,p_customer jsonb DEFAULT '{}'::jsonb,p_currency text DEFAULT NULL,p_exchange_rate numeric DEFAULT NULL,p_hospitality_branch_id uuid DEFAULT NULL,p_original_fiscal_document_id uuid DEFAULT NULL,p_snapshot jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_doc uuid; v_line jsonb; v_payment jsonb; v_n integer:=0; v_net numeric:=0; v_tax numeric:=0; v_gross numeric:=0; v_discount numeric:=0; v_qty numeric; v_price numeric; v_line_net numeric; v_line_tax numeric; v_line_gross numeric; v_tax_inclusive boolean; v_product uuid; v_map public.efris_product_mappings%ROWTYPE; v_currency text;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='No active organization context.'; END IF;
  IF nullif(trim(p_source_module),'') IS NULL OR nullif(trim(p_source_transaction_id),'') IS NULL OR nullif(trim(p_supply_event),'') IS NULL OR nullif(trim(p_idempotency_key),'') IS NULL THEN RAISE EXCEPTION 'Source, supply event and idempotency key are required.'; END IF;
  IF p_document_type NOT IN ('receipt','invoice','credit_note','debit_note') OR p_lines IS NULL OR jsonb_typeof(p_lines)<>'array' OR jsonb_array_length(p_lines)=0 THEN RAISE EXCEPTION 'Document type and at least one item are required.'; END IF;
  IF p_original_fiscal_document_id IS NOT NULL AND p_document_type NOT IN ('credit_note','debit_note') THEN RAISE EXCEPTION 'Only a credit or debit note may reference an original fiscal document.'; END IF;
  IF p_original_fiscal_document_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.fiscal_documents WHERE id=p_original_fiscal_document_id AND organization_id=v_org) THEN RAISE EXCEPTION 'Original fiscal document must belong to the active organization.'; END IF;
  IF p_original_fiscal_document_id IS NOT NULL AND nullif(trim(p_snapshot->>'adjustment_reason'),'') IS NULL THEN RAISE EXCEPTION 'An adjustment reason is required for a credit or debit note.'; END IF;
  SELECT coalesce(nullif(trim(p_currency),''),default_currency,'UGX') INTO v_currency FROM public.efris_configurations WHERE organization_id=v_org;
  v_currency:=coalesce(v_currency,'UGX');
  INSERT INTO public.fiscal_documents(organization_id,hospitality_branch_id,source_module,source_transaction_id,document_type,original_fiscal_document_id,status,supply_event,supply_event_at,customer_name,customer_tin,customer_address,customer_phone,customer_email,buyer_type,currency,exchange_rate,idempotency_key,immutable_snapshot,created_by)
  VALUES(v_org,p_hospitality_branch_id,trim(p_source_module),trim(p_source_transaction_id),p_document_type,p_original_fiscal_document_id,'draft',trim(p_supply_event),now(),nullif(trim(p_customer->>'name'),''),nullif(trim(p_customer->>'tin'),''),nullif(trim(p_customer->>'address'),''),nullif(trim(p_customer->>'phone'),''),nullif(trim(p_customer->>'email'),''),nullif(trim(p_customer->>'buyer_type'),''),v_currency,p_exchange_rate,trim(p_idempotency_key),coalesce(p_snapshot,'{}'::jsonb),auth.uid())
  ON CONFLICT(organization_id,idempotency_key) DO UPDATE SET updated_at=public.fiscal_documents.updated_at RETURNING id INTO v_doc;
  IF EXISTS(SELECT 1 FROM public.fiscal_document_items WHERE fiscal_document_id=v_doc) THEN RETURN v_doc; END IF;
  IF p_original_fiscal_document_id IS NOT NULL THEN
    INSERT INTO public.fiscal_adjustments(organization_id,original_fiscal_document_id,adjustment_fiscal_document_id,adjustment_type,reason,created_by)
    VALUES(v_org,p_original_fiscal_document_id,v_doc,p_document_type,trim(p_snapshot->>'adjustment_reason'),auth.uid())
    ON CONFLICT(adjustment_fiscal_document_id) DO NOTHING;
  END IF;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_n:=v_n+1; v_qty:=coalesce((v_line->>'quantity')::numeric,0); v_price:=coalesce((v_line->>'unit_price')::numeric,0); v_product:=nullif(v_line->>'product_id','')::uuid;
    IF v_qty<=0 OR v_price<0 OR nullif(trim(v_line->>'description'),'') IS NULL THEN RAISE EXCEPTION 'Each item needs a description, positive quantity and valid unit price.'; END IF;
    IF v_product IS NOT NULL THEN
      IF NOT EXISTS(SELECT 1 FROM public.products WHERE id=v_product AND organization_id=v_org) THEN RAISE EXCEPTION 'Fiscal item product must belong to the active organization.'; END IF;
      SELECT * INTO v_map FROM public.efris_product_mappings WHERE organization_id=v_org AND product_id=v_product;
    END IF;
    v_tax_inclusive:=coalesce((v_line->>'tax_inclusive')::boolean,v_map.tax_inclusive,false);
    v_line_gross:=coalesce((v_line->>'gross_amount')::numeric,round(v_qty*v_price-coalesce((v_line->>'discount_amount')::numeric,0),2));
    v_line_net:=coalesce((v_line->>'net_amount')::numeric,CASE WHEN v_tax_inclusive AND coalesce((v_line->>'vat_rate')::numeric,v_map.vat_rate,0)>0 THEN round(v_line_gross/(1+coalesce((v_line->>'vat_rate')::numeric,v_map.vat_rate,0)/100),2) ELSE v_line_gross END);
    v_line_tax:=coalesce((v_line->>'tax_amount')::numeric,CASE WHEN v_tax_inclusive THEN round(v_line_gross-v_line_net,2) ELSE round(v_line_net*coalesce((v_line->>'vat_rate')::numeric,v_map.vat_rate,0)/100,2) END);
    v_line_gross:=coalesce((v_line->>'gross_amount')::numeric,round(v_line_net+v_line_tax,2));
    IF v_line_net<0 OR v_line_tax<0 OR v_line_gross<>round(v_line_net+v_line_tax,2) THEN RAISE EXCEPTION 'Fiscal item totals are invalid.'; END IF;
    INSERT INTO public.fiscal_document_items(fiscal_document_id,organization_id,line_number,product_id,description,quantity,unit_price,discount_amount,net_amount,tax_amount,gross_amount,commodity_code,goods_or_service_id,classification,unit_of_measure_code,tax_category,vat_rate,immutable_snapshot)
    VALUES(v_doc,v_org,v_n,v_product,trim(v_line->>'description'),v_qty,v_price,coalesce((v_line->>'discount_amount')::numeric,0),v_line_net,v_line_tax,v_line_gross,coalesce(nullif(v_line->>'commodity_code',''),v_map.commodity_code),coalesce(nullif(v_line->>'goods_or_service_id',''),v_map.goods_or_service_id),coalesce(nullif(v_line->>'classification',''),v_map.classification),coalesce(nullif(v_line->>'unit_of_measure_code',''),v_map.unit_of_measure_code),coalesce(nullif(v_line->>'tax_category',''),v_map.tax_category),coalesce((v_line->>'vat_rate')::numeric,v_map.vat_rate),coalesce(v_line,'{}'::jsonb));
    v_net:=v_net+v_line_net; v_tax:=v_tax+v_line_tax; v_gross:=v_gross+v_line_gross; v_discount:=v_discount+coalesce((v_line->>'discount_amount')::numeric,0);
  END LOOP;
  FOR v_payment IN SELECT value FROM jsonb_array_elements(coalesce(p_payments,'[]'::jsonb)) LOOP
    INSERT INTO public.fiscal_document_payments(fiscal_document_id,organization_id,payment_method,amount,payment_reference,paid_at) VALUES(v_doc,v_org,coalesce(nullif(trim(v_payment->>'payment_method'),''),'other'),coalesce((v_payment->>'amount')::numeric,0),nullif(trim(v_payment->>'reference'),''),nullif(v_payment->>'paid_at','')::timestamptz);
  END LOOP;
  UPDATE public.fiscal_documents SET net_amount=round(v_net,2),tax_amount=round(v_tax,2),gross_amount=round(v_gross,2),discount_amount=round(v_discount,2) WHERE id=v_doc;
  RETURN v_doc;
END $$;

CREATE OR REPLACE FUNCTION public.queue_fiscal_document(p_fiscal_document_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_doc public.fiscal_documents%ROWTYPE; v_enabled boolean;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  SELECT * INTO v_doc FROM public.fiscal_documents WHERE id=p_fiscal_document_id FOR UPDATE;
  IF v_doc.id IS NULL OR v_doc.organization_id IS DISTINCT FROM v_org THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fiscal document not found.'; END IF;
  SELECT enabled INTO v_enabled FROM public.efris_configurations WHERE organization_id=v_org;
  IF NOT coalesce(v_enabled,false) THEN RAISE EXCEPTION 'EFRIS is not enabled.'; END IF;
  IF v_doc.status<>'draft' THEN RAISE EXCEPTION 'Only a draft fiscal document can be queued.'; END IF;
  IF EXISTS(SELECT 1 FROM public.fiscal_document_items i WHERE i.fiscal_document_id=v_doc.id AND (i.commodity_code IS NULL OR i.unit_of_measure_code IS NULL OR i.tax_category IS NULL)) THEN RAISE EXCEPTION 'All fiscal document items require a commodity/service code, unit of measure and tax category.'; END IF;
  UPDATE public.fiscal_documents SET status='pending_submission' WHERE id=v_doc.id;
  INSERT INTO public.fiscal_submission_queue(organization_id,fiscal_document_id,status) VALUES(v_org,v_doc.id,'pending') ON CONFLICT(fiscal_document_id) DO NOTHING;
END $$;

REVOKE ALL ON FUNCTION public.evaluate_fiscalisation_requirement(text,text,text,date),public.create_fiscal_document_draft(text,text,text,text,text,jsonb,jsonb,jsonb,text,numeric,uuid,uuid,jsonb),public.queue_fiscal_document(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.evaluate_fiscalisation_requirement(text,text,text,date),public.create_fiscal_document_draft(text,text,text,text,text,jsonb,jsonb,jsonb,text,numeric,uuid,uuid,jsonb),public.queue_fiscal_document(uuid) TO authenticated;

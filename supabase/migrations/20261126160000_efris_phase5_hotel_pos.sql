-- Phase 5: hotel POS adapter. The source sale remains authoritative; this
-- function only turns an already-posted order into a fiscal draft/outbox item
-- when an administrator has configured an applicable supply-event rule.

ALTER TABLE public.kitchen_orders
  ADD COLUMN IF NOT EXISTS fiscal_document_id uuid REFERENCES public.fiscal_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fiscalisation_state text NOT NULL DEFAULT 'not_evaluated' CHECK(fiscalisation_state IN ('not_evaluated','not_required','requires_review','mapping_incomplete','queued','fiscalised','error')),
  ADD COLUMN IF NOT EXISTS fiscal_discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(fiscal_discount_amount>=0);
CREATE INDEX IF NOT EXISTS kitchen_orders_fiscal_document_idx ON public.kitchen_orders(fiscal_document_id) WHERE fiscal_document_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.finalize_hotel_pos_fiscalisation(p_order_id uuid,p_supply_event text,p_document_type text DEFAULT 'receipt',p_discount_amount numeric DEFAULT 0,p_customer jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_order public.kitchen_orders%ROWTYPE; v_rule public.efris_fiscalisation_rules%ROWTYPE; v_enabled boolean; v_doc uuid; v_lines jsonb; v_payments jsonb; v_mapping_missing boolean; v_branch_mapping_missing boolean:=false; v_idempotency text; v_total numeric;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='No active organization context.'; END IF;
  SELECT * INTO v_order FROM public.kitchen_orders WHERE id=p_order_id AND organization_id=v_org FOR UPDATE;
  IF v_order.id IS NULL THEN RAISE EXCEPTION 'Hotel POS order not found.'; END IF;
  IF p_document_type NOT IN ('receipt','invoice') OR nullif(trim(p_supply_event),'') IS NULL THEN RAISE EXCEPTION 'A supported document type and supply event are required.'; END IF;
  SELECT enabled INTO v_enabled FROM public.efris_configurations WHERE organization_id=v_org;
  IF NOT coalesce(v_enabled,false) THEN UPDATE public.kitchen_orders SET fiscalisation_state='not_required' WHERE id=v_order.id; RETURN jsonb_build_object('decision','not_enabled'); END IF;
  SELECT * INTO v_rule FROM public.efris_fiscalisation_rules WHERE organization_id=v_org AND source_module='hotel_pos' AND supply_event=trim(p_supply_event) AND document_type=p_document_type AND active AND effective_from<=current_date AND (effective_to IS NULL OR effective_to>=current_date) ORDER BY effective_from DESC LIMIT 1;
  IF v_rule.id IS NULL THEN UPDATE public.kitchen_orders SET fiscalisation_state='requires_review' WHERE id=v_order.id; RETURN jsonb_build_object('decision','requires_review','reason','No approved hotel POS fiscalisation rule matches this supply event.'); END IF;
  IF NOT v_rule.fiscalisation_required THEN UPDATE public.kitchen_orders SET fiscalisation_state='not_required' WHERE id=v_order.id; RETURN jsonb_build_object('decision','not_required','rule_id',v_rule.id); END IF;
  IF v_order.hospitality_branch_id IS NOT NULL THEN
    SELECT NOT EXISTS(SELECT 1 FROM public.efris_branch_mappings WHERE organization_id=v_org AND hospitality_branch_id=v_order.hospitality_branch_id AND active) INTO v_branch_mapping_missing;
  END IF;
  SELECT coalesce(sum(round(koi.quantity*coalesce(koi.unit_price,p.sales_price,0),2)),0) INTO v_total FROM public.kitchen_order_items koi LEFT JOIN public.products p ON p.id=koi.product_id WHERE koi.order_id=v_order.id;
  IF v_total<=0 THEN RAISE EXCEPTION 'Hotel POS order has no fiscalisable value.'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'product_id',koi.product_id,'description',coalesce(p.name,'POS item'),'quantity',koi.quantity,'unit_price',coalesce(koi.unit_price,p.sales_price,0),
    'discount_amount',round(least(coalesce(p_discount_amount,0),v_total)*round(koi.quantity*coalesce(koi.unit_price,p.sales_price,0),2)/v_total,2),
    'commodity_code',m.commodity_code,'goods_or_service_id',m.goods_or_service_id,'classification',m.classification,'unit_of_measure_code',m.unit_of_measure_code,'tax_category',m.tax_category,'vat_rate',m.vat_rate,'tax_inclusive',m.tax_inclusive
  ) ORDER BY koi.id),'[]'::jsonb), bool_or(m.id IS NULL OR m.registration_status NOT IN ('mapped','validated') OR m.commodity_code IS NULL OR m.unit_of_measure_code IS NULL OR m.tax_category IS NULL) INTO v_lines,v_mapping_missing
  FROM public.kitchen_order_items koi LEFT JOIN public.products p ON p.id=koi.product_id LEFT JOIN public.efris_product_mappings m ON m.organization_id=v_org AND m.product_id=koi.product_id WHERE koi.order_id=v_order.id;
  v_idempotency:='hotel-pos:'||v_order.id::text||':'||p_document_type;
  SELECT id INTO v_doc FROM public.fiscal_documents WHERE organization_id=v_org AND idempotency_key=v_idempotency;
  IF v_doc IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('payment_method',payment_method,'amount',amount,'reference',transaction_id,'paid_at',paid_at) ORDER BY paid_at),'[]'::jsonb) INTO v_payments FROM public.payments WHERE organization_id=v_org AND payment_source='pos_hotel' AND transaction_id=v_order.id::text AND payment_status IN ('completed','pending');
    v_doc:=public.create_fiscal_document_draft('hotel_pos',v_order.id::text,p_document_type,trim(p_supply_event),v_idempotency,v_lines,v_payments,coalesce(p_customer,'{}'::jsonb),NULL,NULL,v_order.hospitality_branch_id,NULL,jsonb_build_object('hotel_pos_order_id',v_order.id,'supply_event',p_supply_event,'discount_amount',coalesce(p_discount_amount,0),'created_at',v_order.created_at));
  END IF;
  UPDATE public.kitchen_orders SET fiscal_document_id=v_doc,fiscal_discount_amount=coalesce(p_discount_amount,0),fiscalisation_state=CASE WHEN v_mapping_missing OR v_branch_mapping_missing THEN 'mapping_incomplete' ELSE 'queued' END WHERE id=v_order.id;
  IF v_mapping_missing OR v_branch_mapping_missing THEN RETURN jsonb_build_object('decision','mapping_incomplete','fiscal_document_id',v_doc,'reason',CASE WHEN v_branch_mapping_missing THEN 'The hotel outlet has no active EFRIS branch mapping.' ELSE 'One or more POS products lacks a complete EFRIS mapping.' END); END IF;
  PERFORM public.queue_fiscal_document(v_doc);
  RETURN jsonb_build_object('decision','queued','fiscal_document_id',v_doc);
EXCEPTION WHEN OTHERS THEN
  UPDATE public.kitchen_orders SET fiscalisation_state='error' WHERE id=p_order_id AND organization_id=v_org;
  RAISE;
END $$;

REVOKE ALL ON FUNCTION public.finalize_hotel_pos_fiscalisation(uuid,text,text,numeric,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finalize_hotel_pos_fiscalisation(uuid,text,text,numeric,jsonb) TO authenticated;

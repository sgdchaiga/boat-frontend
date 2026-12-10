-- Phase 6: controlled rendering and reprinting of existing fiscal documents.

CREATE TABLE IF NOT EXISTS public.fiscal_document_output_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_document_id uuid NOT NULL REFERENCES public.fiscal_documents(id) ON DELETE CASCADE,
  output_kind text NOT NULL CHECK(output_kind IN ('fiscal_receipt','provisional_document')),
  output_format text NOT NULL CHECK(output_format IN ('thermal_58','thermal_80','a4','pdf','digital_share')),
  rendered_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiscal_document_output_events_doc_idx ON public.fiscal_document_output_events(fiscal_document_id,created_at DESC);
ALTER TABLE public.fiscal_document_output_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY fiscal_document_output_events_read ON public.fiscal_document_output_events FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
GRANT SELECT ON public.fiscal_document_output_events TO authenticated;
GRANT ALL ON public.fiscal_document_output_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_fiscal_document_output(p_fiscal_document_id uuid,p_output_kind text,p_output_format text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_doc public.fiscal_documents%ROWTYPE; v_id uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  SELECT * INTO v_doc FROM public.fiscal_documents WHERE id=p_fiscal_document_id FOR SHARE;
  IF v_org IS NULL OR v_doc.id IS NULL OR v_doc.organization_id IS DISTINCT FROM v_org THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fiscal document not found.'; END IF;
  IF p_output_kind='fiscal_receipt' AND (v_doc.status<>'fiscalised' OR nullif(trim(v_doc.fiscal_document_number),'') IS NULL) THEN RAISE EXCEPTION 'Only an accepted fiscal document with an FDN can be rendered as a fiscal receipt.'; END IF;
  IF p_output_kind='provisional_document' AND v_doc.status='fiscalised' THEN RAISE EXCEPTION 'Accepted fiscal documents must be rendered as fiscal receipts.'; END IF;
  IF p_output_kind NOT IN ('fiscal_receipt','provisional_document') OR p_output_format NOT IN ('thermal_58','thermal_80','a4','pdf','digital_share') THEN RAISE EXCEPTION 'Unsupported document output.'; END IF;
  INSERT INTO public.fiscal_document_output_events(organization_id,fiscal_document_id,output_kind,output_format,rendered_by) VALUES(v_org,v_doc.id,p_output_kind,p_output_format,auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.record_fiscal_document_output(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_fiscal_document_output(uuid,text,text) TO authenticated;

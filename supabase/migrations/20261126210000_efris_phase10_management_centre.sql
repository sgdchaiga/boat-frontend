-- Phase 10: an operational control centre. It exposes fiscal state and requests
-- safe actions, but never lets a browser manufacture a provider outcome.

CREATE TABLE IF NOT EXISTS public.efris_management_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_document_id uuid NOT NULL REFERENCES public.fiscal_documents(id) ON DELETE CASCADE,
  action_type text NOT NULL CHECK(action_type IN ('status_query')),
  status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','processing','completed','failed','cancelled')),
  request_note text,
  requested_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  result_reference text,
  result_note text
);
CREATE UNIQUE INDEX IF NOT EXISTS efris_management_open_action_unique
  ON public.efris_management_action_requests(organization_id,fiscal_document_id,action_type)
  WHERE status IN ('requested','processing');
CREATE INDEX IF NOT EXISTS efris_management_action_org_status_idx
  ON public.efris_management_action_requests(organization_id,status,requested_at DESC);
ALTER TABLE public.efris_management_action_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_management_action_read ON public.efris_management_action_requests FOR SELECT TO authenticated
  USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
GRANT SELECT ON public.efris_management_action_requests TO authenticated;
GRANT ALL ON public.efris_management_action_requests TO service_role;

CREATE OR REPLACE FUNCTION public.retry_efris_submission(p_fiscal_document_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_role text; v_document public.fiscal_documents%ROWTYPE; v_queue public.fiscal_submission_queue%ROWTYPE;
BEGIN
  SELECT organization_id,lower(coalesce(role,'')) INTO v_org,v_role FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR (NOT public.is_platform_admin() AND v_role NOT IN ('manager','supervisor','admin','super_admin','accountant','finance_manager')) THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='An authorised fiscal supervisor or accountant must request a retry.';
  END IF;
  SELECT * INTO v_document FROM public.fiscal_documents WHERE id=p_fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_document.id IS NULL OR v_document.status<>'retry_pending' THEN
    RAISE EXCEPTION 'Only a retry-pending fiscal document is eligible for a manual retry.';
  END IF;
  SELECT * INTO v_queue FROM public.fiscal_submission_queue WHERE fiscal_document_id=v_document.id AND organization_id=v_org FOR UPDATE;
  IF v_queue.id IS NULL OR v_queue.status NOT IN ('retry_pending','pending') THEN
    RAISE EXCEPTION 'This document has no retryable fiscal submission queue item.';
  END IF;
  UPDATE public.fiscal_submission_queue
    SET status='retry_pending',available_at=now(),locked_at=NULL,locked_by=NULL
    WHERE id=v_queue.id;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details)
    VALUES(v_org,v_document.id,auth.uid(),'manual_submission_retry_requested',jsonb_build_object('queue_id',v_queue.id));
END $$;

CREATE OR REPLACE FUNCTION public.request_efris_document_status_query(p_fiscal_document_id uuid,p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_role text; v_document public.fiscal_documents%ROWTYPE; v_action uuid;
BEGIN
  SELECT organization_id,lower(coalesce(role,'')) INTO v_org,v_role FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR (NOT public.is_platform_admin() AND v_role NOT IN ('manager','supervisor','admin','super_admin','accountant','finance_manager')) THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='An authorised fiscal supervisor or accountant must request a provider status query.';
  END IF;
  SELECT * INTO v_document FROM public.fiscal_documents WHERE id=p_fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_document.id IS NULL OR v_document.status='draft' THEN RAISE EXCEPTION 'Only a created fiscal document can be queried.'; END IF;
  SELECT id INTO v_action FROM public.efris_management_action_requests
    WHERE organization_id=v_org AND fiscal_document_id=v_document.id AND action_type='status_query' AND status IN ('requested','processing')
    ORDER BY requested_at DESC LIMIT 1 FOR UPDATE;
  IF v_action IS NOT NULL THEN RETURN v_action; END IF;
  BEGIN
    INSERT INTO public.efris_management_action_requests(organization_id,fiscal_document_id,action_type,request_note,requested_by)
      VALUES(v_org,v_document.id,'status_query',nullif(left(trim(coalesce(p_note,'')),1000),''),auth.uid()) RETURNING id INTO v_action;
  EXCEPTION WHEN unique_violation THEN
    SELECT id INTO v_action FROM public.efris_management_action_requests
      WHERE organization_id=v_org AND fiscal_document_id=v_document.id AND action_type='status_query' AND status IN ('requested','processing')
      ORDER BY requested_at DESC LIMIT 1;
  END;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details)
    VALUES(v_org,v_document.id,auth.uid(),'provider_status_query_requested',jsonb_build_object('action_request_id',v_action));
  RETURN v_action;
END $$;

CREATE OR REPLACE FUNCTION public.record_efris_exception_investigation(p_fiscal_document_id uuid,p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_role text;
BEGIN
  SELECT organization_id,lower(coalesce(role,'')) INTO v_org,v_role FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR (NOT public.is_platform_admin() AND v_role NOT IN ('manager','supervisor','admin','super_admin','accountant','finance_manager')) THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='An authorised fiscal supervisor or accountant must record an investigation note.';
  END IF;
  IF nullif(trim(coalesce(p_note,'')),'') IS NULL THEN RAISE EXCEPTION 'Enter an investigation note.'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.fiscal_documents WHERE id=p_fiscal_document_id AND organization_id=v_org AND status IN ('rejected','reconciliation_required','retry_pending')) THEN
    RAISE EXCEPTION 'An investigation note is allowed only for a fiscal exception in the active organization.';
  END IF;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details)
    VALUES(v_org,p_fiscal_document_id,auth.uid(),'management_investigation_note',jsonb_build_object('note',left(trim(p_note),2000)));
END $$;

CREATE OR REPLACE FUNCTION public.schedule_efris_reconciliation_retry(p_reconciliation_case_id uuid,p_provider_confirmation_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_role text; v_case public.efris_submission_reconciliation_cases%ROWTYPE; v_queue public.fiscal_submission_queue%ROWTYPE;
BEGIN
  SELECT organization_id,lower(coalesce(role,'')) INTO v_org,v_role FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR (NOT public.is_platform_admin() AND v_role NOT IN ('manager','supervisor','admin','super_admin','accountant','finance_manager')) THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='An authorised fiscal supervisor or accountant must reconcile an uncertain submission.';
  END IF;
  IF nullif(trim(coalesce(p_provider_confirmation_note,'')),'') IS NULL THEN RAISE EXCEPTION 'Record the provider confirmation that this document was not accepted before retrying it.'; END IF;
  SELECT * INTO v_case FROM public.efris_submission_reconciliation_cases WHERE id=p_reconciliation_case_id AND organization_id=v_org AND status='open' FOR UPDATE;
  IF v_case.id IS NULL THEN RAISE EXCEPTION 'Open reconciliation case not found.'; END IF;
  SELECT * INTO v_queue FROM public.fiscal_submission_queue WHERE fiscal_document_id=v_case.fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_queue.id IS NULL THEN RAISE EXCEPTION 'Fiscal submission queue item not found.'; END IF;
  UPDATE public.efris_submission_reconciliation_cases
    SET status='resolved',resolved_at=now(),resolved_by=auth.uid(),resolution_note=left(trim(p_provider_confirmation_note),2000)
    WHERE id=v_case.id;
  UPDATE public.fiscal_submission_queue SET status='retry_pending',available_at=now(),locked_at=NULL,locked_by=NULL WHERE id=v_queue.id;
  UPDATE public.fiscal_documents SET status='retry_pending',last_error_code=NULL,last_error_description=NULL WHERE id=v_case.fiscal_document_id;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details)
    VALUES(v_org,v_case.fiscal_document_id,auth.uid(),'reconciliation_retry_scheduled',jsonb_build_object('case_id',v_case.id,'provider_confirmation_note',left(trim(p_provider_confirmation_note),2000)));
  RETURN v_case.fiscal_document_id;
END $$;

CREATE OR REPLACE VIEW public.efris_management_dashboard WITH (security_invoker=true) AS
WITH clock AS (SELECT (now() AT TIME ZONE 'Africa/Kampala')::date AS today),
document_totals AS (
  SELECT d.organization_id,
    coalesce(sum(d.gross_amount) FILTER (WHERE d.document_type IN ('receipt','invoice') AND (d.transaction_at AT TIME ZONE 'Africa/Kampala')::date=clock.today),0) AS fiscalisable_sales_today,
    coalesce(sum(d.gross_amount) FILTER (WHERE d.document_type IN ('receipt','invoice') AND d.status IN ('fiscalised','partially_credited','fully_credited') AND (d.transaction_at AT TIME ZONE 'Africa/Kampala')::date=clock.today),0) AS fiscalised_sales_today,
    count(*) FILTER (WHERE d.status IN ('draft','pending_submission','submitting','retry_pending'))::integer AS pending_fiscalisation_count,
    count(*) FILTER (WHERE d.status='rejected')::integer AS rejected_transaction_count,
    coalesce(sum(CASE WHEN d.document_type='credit_note' THEN -d.tax_amount ELSE d.tax_amount END) FILTER (WHERE d.status IN ('fiscalised','partially_credited','fully_credited') AND (d.transaction_at AT TIME ZONE 'Africa/Kampala')::date=clock.today),0) AS vat_recorded_in_efris
  FROM public.fiscal_documents d CROSS JOIN clock GROUP BY d.organization_id
),
unmapped AS (
  SELECT p.organization_id,count(*)::integer AS unmapped_product_count FROM public.products p
  LEFT JOIN public.efris_product_mappings m ON m.organization_id=p.organization_id AND m.product_id=p.id
  WHERE coalesce(p.active,true) AND coalesce(m.registration_status,'unmapped') NOT IN ('mapped','validated') GROUP BY p.organization_id
),
overdue AS (SELECT organization_id,count(*)::integer AS overdue_submission_count FROM public.efris_submission_ageing WHERE overdue GROUP BY organization_id),
differences AS (
  SELECT organization_id,count(*)::integer AS reconciliation_difference_count FROM (
    SELECT organization_id FROM public.efris_document_reconciliation WHERE reconciliation_status NOT IN ('matched','not_assessed','not_fiscalised')
    UNION ALL
    SELECT organization_id FROM public.efris_adjustment_reconciliation WHERE reconciliation_status<>'matched_or_pending'
    UNION ALL
    SELECT organization_id FROM public.efris_submission_reconciliation_cases WHERE status='open'
  ) differences GROUP BY organization_id
),
boat_vat AS (
  SELECT je.organization_id,coalesce(sum(jel.credit-jel.debit),0) AS vat_recorded_in_boat
  FROM public.journal_entries je JOIN public.journal_entry_lines jel ON jel.journal_entry_id=je.id CROSS JOIN clock
  WHERE je.entry_date=clock.today AND jel.gl_account_id IN (
    SELECT vat_gl_account_id FROM public.journal_gl_settings WHERE organization_id=je.organization_id AND vat_gl_account_id IS NOT NULL
    UNION
    SELECT vat_gl_account_id FROM public.efris_accounting_settings WHERE organization_id=je.organization_id AND vat_gl_account_id IS NOT NULL
  ) GROUP BY je.organization_id
)
SELECT c.organization_id,c.enabled,c.environment,c.connection_status,c.connection_checked_at,c.connection_message,c.certificate_expires_at,
  CASE WHEN c.certificate_expires_at IS NULL THEN 'not_recorded' WHEN c.certificate_expires_at<now() THEN 'expired' WHEN c.certificate_expires_at<=now()+interval '30 days' THEN 'expires_soon' ELSE 'valid' END AS certificate_status,
  coalesce(dt.fiscalisable_sales_today,0)::numeric(18,2) AS fiscalisable_sales_today,
  coalesce(dt.fiscalised_sales_today,0)::numeric(18,2) AS fiscalised_sales_today,
  coalesce(dt.pending_fiscalisation_count,0) AS pending_fiscalisation_count,coalesce(dt.rejected_transaction_count,0) AS rejected_transaction_count,
  coalesce(o.overdue_submission_count,0) AS overdue_submission_count,coalesce(u.unmapped_product_count,0) AS unmapped_product_count,
  coalesce(bv.vat_recorded_in_boat,0)::numeric(18,2) AS vat_recorded_in_boat,coalesce(dt.vat_recorded_in_efris,0)::numeric(18,2) AS vat_recorded_in_efris,
  coalesce(diff.reconciliation_difference_count,0) AS reconciliation_difference_count
FROM public.efris_configurations c
LEFT JOIN document_totals dt ON dt.organization_id=c.organization_id
LEFT JOIN unmapped u ON u.organization_id=c.organization_id
LEFT JOIN overdue o ON o.organization_id=c.organization_id
LEFT JOIN differences diff ON diff.organization_id=c.organization_id
LEFT JOIN boat_vat bv ON bv.organization_id=c.organization_id;
GRANT SELECT ON public.efris_management_dashboard TO authenticated;

REVOKE ALL ON FUNCTION public.retry_efris_submission(uuid),public.request_efris_document_status_query(uuid,text),public.record_efris_exception_investigation(uuid,text),public.schedule_efris_reconciliation_retry(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.retry_efris_submission(uuid),public.request_efris_document_status_query(uuid,text),public.record_efris_exception_investigation(uuid,text),public.schedule_efris_reconciliation_retry(uuid,text) TO authenticated;

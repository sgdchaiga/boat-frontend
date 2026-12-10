-- Phase 7: provider-approved offline policy and server-outbox ageing. BOAT's
-- local recovery queue is never itself an EFRIS offline receipt mechanism.

CREATE TABLE IF NOT EXISTS public.efris_offline_recovery_policies (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  authorised_offline_issuance boolean NOT NULL DEFAULT false,
  submission_deadline_hours integer CHECK(submission_deadline_hours IS NULL OR submission_deadline_hours BETWEEN 1 AND 720),
  approved_method_reference text,
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(NOT authorised_offline_issuance OR submission_deadline_hours IS NOT NULL)
);
ALTER TABLE public.efris_offline_recovery_policies ENABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS trg_efris_offline_recovery_policies_touch ON public.efris_offline_recovery_policies;
CREATE TRIGGER trg_efris_offline_recovery_policies_touch BEFORE UPDATE ON public.efris_offline_recovery_policies FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();
CREATE POLICY efris_offline_policy_read ON public.efris_offline_recovery_policies FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_offline_policy_manage ON public.efris_offline_recovery_policies FOR ALL TO authenticated USING(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_offline_recovery_policies.organization_id AND lower(s.role) IN ('admin','super_admin','manager'))) WITH CHECK(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_offline_recovery_policies.organization_id AND lower(s.role) IN ('admin','super_admin','manager')));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_offline_recovery_policies TO authenticated;
GRANT ALL ON public.efris_offline_recovery_policies TO service_role;

-- An uncertain provider response must be reconciled before a document can be
-- submitted again. Retrying it blindly could produce a duplicate fiscal record.
CREATE TABLE IF NOT EXISTS public.efris_submission_reconciliation_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_document_id uuid NOT NULL UNIQUE REFERENCES public.fiscal_documents(id) ON DELETE CASCADE,
  queue_id uuid REFERENCES public.fiscal_submission_queue(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','cancelled')),
  provider_reference text,
  reason text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  resolution_note text,
  CHECK((status='resolved') = (resolved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS efris_reconciliation_open_idx ON public.efris_submission_reconciliation_cases(organization_id,status,opened_at);
ALTER TABLE public.efris_submission_reconciliation_cases ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_reconciliation_read ON public.efris_submission_reconciliation_cases FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_reconciliation_manage ON public.efris_submission_reconciliation_cases FOR ALL TO authenticated USING(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_submission_reconciliation_cases.organization_id AND lower(s.role) IN ('admin','super_admin','manager'))) WITH CHECK(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_submission_reconciliation_cases.organization_id AND lower(s.role) IN ('admin','super_admin','manager')));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_submission_reconciliation_cases TO authenticated;
GRANT ALL ON public.efris_submission_reconciliation_cases TO service_role;

CREATE OR REPLACE FUNCTION public.record_efris_submission_result(p_queue_id uuid,p_outcome text,p_error_code text DEFAULT NULL,p_error_description text DEFAULT NULL,p_retry_after_seconds integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_queue public.fiscal_submission_queue%ROWTYPE; v_document public.fiscal_documents%ROWTYPE; v_next timestamptz;
BEGIN
  SELECT * INTO v_queue FROM public.fiscal_submission_queue WHERE id=p_queue_id FOR UPDATE;
  IF v_queue.id IS NULL THEN RAISE EXCEPTION 'Fiscal submission queue item not found'; END IF;
  SELECT * INTO v_document FROM public.fiscal_documents WHERE id=v_queue.fiscal_document_id FOR UPDATE;
  IF p_outcome NOT IN ('accepted','rejected','retryable_error','uncertain') THEN RAISE EXCEPTION 'Unsupported submission outcome'; END IF;
  v_next:=now()+make_interval(secs=>GREATEST(30,LEAST(coalesce(p_retry_after_seconds,60*power(2,LEAST(v_queue.attempts,8))::integer),86400)));
  INSERT INTO public.fiscal_submission_attempts(organization_id,fiscal_document_id,queue_id,attempt_number,outcome,completed_at,error_code,error_description)
  VALUES(v_queue.organization_id,v_queue.fiscal_document_id,v_queue.id,v_queue.attempts,p_outcome,now(),p_error_code,left(p_error_description,1000));
  IF p_outcome='accepted' THEN
    UPDATE public.fiscal_submission_queue SET status='completed',locked_at=NULL,locked_by=NULL WHERE id=v_queue.id;
    UPDATE public.fiscal_documents SET status='fiscalised',accepted_at=now(),submitted_at=coalesce(submitted_at,now()),last_error_code=NULL,last_error_description=NULL,retry_count=v_queue.attempts WHERE id=v_document.id;
  ELSIF p_outcome='rejected' THEN
    UPDATE public.fiscal_submission_queue SET status='failed',locked_at=NULL,locked_by=NULL WHERE id=v_queue.id;
    UPDATE public.fiscal_documents SET status='rejected',submitted_at=coalesce(submitted_at,now()),last_error_code=p_error_code,last_error_description=left(p_error_description,1000),retry_count=v_queue.attempts WHERE id=v_document.id;
  ELSIF p_outcome='uncertain' THEN
    UPDATE public.fiscal_submission_queue SET status='failed',locked_at=NULL,locked_by=NULL WHERE id=v_queue.id;
    UPDATE public.fiscal_documents SET status='reconciliation_required',submitted_at=coalesce(submitted_at,now()),last_error_code=p_error_code,last_error_description=left(p_error_description,1000),retry_count=v_queue.attempts WHERE id=v_document.id;
    INSERT INTO public.efris_submission_reconciliation_cases(organization_id,fiscal_document_id,queue_id,reason)
    VALUES(v_queue.organization_id,v_document.id,v_queue.id,left(coalesce(p_error_description,p_error_code,'Provider response was uncertain'),1000))
    ON CONFLICT(fiscal_document_id) DO UPDATE SET status='open',reason=EXCLUDED.reason,opened_at=now(),resolved_at=NULL,resolved_by=NULL,resolution_note=NULL;
  ELSE
    UPDATE public.fiscal_submission_queue SET status='retry_pending',available_at=v_next,locked_at=NULL,locked_by=NULL WHERE id=v_queue.id;
    UPDATE public.fiscal_documents SET status='retry_pending',submitted_at=coalesce(submitted_at,now()),last_error_code=p_error_code,last_error_description=left(p_error_description,1000),retry_count=v_queue.attempts WHERE id=v_document.id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.record_efris_submission_result(uuid,text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_efris_submission_result(uuid,text,text,text,integer) TO service_role;

CREATE OR REPLACE VIEW public.efris_submission_ageing WITH (security_invoker=true) AS
  SELECT q.id AS queue_id,q.organization_id,q.fiscal_document_id,q.status,q.attempts,q.created_at,q.last_attempt_at,q.available_at,
    floor(extract(epoch FROM (now()-q.created_at))/3600)::integer AS age_hours,
    p.authorised_offline_issuance,p.submission_deadline_hours,
    CASE WHEN p.authorised_offline_issuance AND p.submission_deadline_hours IS NOT NULL AND q.created_at+make_interval(hours=>p.submission_deadline_hours)<now() THEN true ELSE false END AS overdue
  FROM public.fiscal_submission_queue q LEFT JOIN public.efris_offline_recovery_policies p ON p.organization_id=q.organization_id
  WHERE q.status IN ('pending','processing','retry_pending');
GRANT SELECT ON public.efris_submission_ageing TO authenticated;

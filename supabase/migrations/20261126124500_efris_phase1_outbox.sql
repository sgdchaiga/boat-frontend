-- Phase 1 operational outbox. Provider calls remain outside PostgreSQL so that
-- credentials and protocol details stay in a server-side integration runtime.

CREATE TABLE IF NOT EXISTS public.efris_provider_secrets (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  credential_secret_ref text,
  certificate_secret_ref text,
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.efris_provider_secrets ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.efris_provider_secrets TO service_role;

-- Do not make secret-store references available to ordinary application users.
ALTER TABLE public.efris_configurations DROP COLUMN IF EXISTS credential_secret_ref;
ALTER TABLE public.efris_configurations DROP COLUMN IF EXISTS certificate_secret_ref;

CREATE OR REPLACE FUNCTION public.enqueue_fiscal_document(
  p_source_module text,
  p_source_transaction_id text,
  p_document_type text,
  p_idempotency_key text,
  p_snapshot jsonb,
  p_gross_amount numeric DEFAULT 0,
  p_net_amount numeric DEFAULT 0,
  p_tax_amount numeric DEFAULT 0,
  p_discount_amount numeric DEFAULT 0,
  p_currency text DEFAULT 'UGX',
  p_hospitality_branch_id uuid DEFAULT NULL,
  p_original_fiscal_document_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_document uuid; v_config public.efris_configurations%ROWTYPE;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true);
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='No active organization context.'; END IF;
  SELECT * INTO v_config FROM public.efris_configurations WHERE organization_id=v_org FOR SHARE;
  IF v_config.id IS NULL OR NOT v_config.enabled THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='EFRIS is not enabled for this organization.'; END IF;
  IF v_config.activation_date IS NOT NULL AND v_config.activation_date>current_date THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='EFRIS activation date has not been reached.'; END IF;
  IF p_source_module IS NULL OR length(trim(p_source_module))=0 OR p_source_transaction_id IS NULL OR length(trim(p_source_transaction_id))=0 OR p_idempotency_key IS NULL OR length(trim(p_idempotency_key))=0 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Source module, source transaction and idempotency key are required.'; END IF;
  IF p_document_type NOT IN ('receipt','invoice','credit_note','debit_note') THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Unsupported fiscal document type.'; END IF;
  INSERT INTO public.fiscal_documents(organization_id,hospitality_branch_id,source_module,source_transaction_id,document_type,original_fiscal_document_id,status,gross_amount,net_amount,tax_amount,discount_amount,currency,idempotency_key,immutable_snapshot,created_by)
  VALUES(v_org,p_hospitality_branch_id,trim(p_source_module),trim(p_source_transaction_id),p_document_type,p_original_fiscal_document_id,'pending_submission',coalesce(p_gross_amount,0),coalesce(p_net_amount,0),coalesce(p_tax_amount,0),coalesce(p_discount_amount,0),coalesce(nullif(trim(p_currency),''),v_config.default_currency),trim(p_idempotency_key),coalesce(p_snapshot,'{}'::jsonb),auth.uid())
  ON CONFLICT(organization_id,idempotency_key) DO UPDATE SET updated_at=public.fiscal_documents.updated_at
  RETURNING id INTO v_document;
  INSERT INTO public.fiscal_submission_queue(organization_id,fiscal_document_id,status)
  VALUES(v_org,v_document,'pending') ON CONFLICT(fiscal_document_id) DO NOTHING;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details)
  VALUES(v_org,v_document,auth.uid(),'queued',jsonb_build_object('source_module',p_source_module,'source_transaction_id',p_source_transaction_id)) ;
  RETURN v_document;
END $$;

CREATE OR REPLACE FUNCTION public.claim_efris_submission_jobs(p_limit integer DEFAULT 20, p_worker_id text DEFAULT 'worker')
RETURNS TABLE(queue_id uuid, fiscal_document_id uuid, organization_id uuid, attempts integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  RETURN QUERY WITH candidates AS (
    SELECT q.id FROM public.fiscal_submission_queue q
    WHERE q.status IN ('pending','retry_pending') AND q.available_at<=now()
    ORDER BY q.available_at,q.created_at FOR UPDATE SKIP LOCKED LIMIT GREATEST(1,LEAST(coalesce(p_limit,20),100))
  ), claimed AS (
    UPDATE public.fiscal_submission_queue q SET status='processing',locked_at=now(),locked_by=left(coalesce(p_worker_id,'worker'),120),attempts=q.attempts+1,last_attempt_at=now()
    FROM candidates c WHERE q.id=c.id RETURNING q.id,q.fiscal_document_id,q.organization_id,q.attempts
  ) SELECT claimed.id,claimed.fiscal_document_id,claimed.organization_id,claimed.attempts FROM claimed;
END $$;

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
  ELSE
    UPDATE public.fiscal_submission_queue SET status='retry_pending',available_at=v_next,locked_at=NULL,locked_by=NULL WHERE id=v_queue.id;
    UPDATE public.fiscal_documents SET status=CASE WHEN p_outcome='uncertain' THEN 'reconciliation_required' ELSE 'retry_pending' END,submitted_at=coalesce(submitted_at,now()),last_error_code=p_error_code,last_error_description=left(p_error_description,1000),retry_count=v_queue.attempts WHERE id=v_document.id;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.enqueue_fiscal_document(text,text,text,text,jsonb,numeric,numeric,numeric,numeric,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_fiscal_document(text,text,text,text,jsonb,numeric,numeric,numeric,numeric,text,uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.claim_efris_submission_jobs(integer,text),public.record_efris_submission_result(uuid,text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_efris_submission_jobs(integer,text),public.record_efris_submission_result(uuid,text,text,text,integer) TO service_role;

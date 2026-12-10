-- Phase 11: tenant-safe fiscal relationships and defensible diagnostic retention.
-- This extends the existing shared fiscal engine rather than introducing a second
-- submission path or exposing provider protocol data to the application client.

ALTER TABLE public.fiscal_documents
  ADD CONSTRAINT fiscal_documents_id_organization_unique UNIQUE(id,organization_id);
ALTER TABLE public.fiscal_adjustments
  ADD CONSTRAINT fiscal_adjustments_id_organization_unique UNIQUE(id,organization_id);

ALTER TABLE public.fiscal_document_items
  ADD CONSTRAINT fiscal_document_items_document_organization_fkey
  FOREIGN KEY(fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.fiscal_document_payments
  ADD CONSTRAINT fiscal_document_payments_document_organization_fkey
  FOREIGN KEY(fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.fiscal_document_status_history
  ADD CONSTRAINT fiscal_document_status_history_document_organization_fkey
  FOREIGN KEY(fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.fiscal_submission_queue
  ADD CONSTRAINT fiscal_submission_queue_document_organization_fkey
  FOREIGN KEY(fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.fiscal_submission_attempts
  ADD CONSTRAINT fiscal_submission_attempts_document_organization_fkey
  FOREIGN KEY(fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.fiscal_adjustments
  ADD CONSTRAINT fiscal_adjustments_original_document_organization_fkey
  FOREIGN KEY(original_fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE RESTRICT NOT VALID,
  ADD CONSTRAINT fiscal_adjustments_adjustment_document_organization_fkey
  FOREIGN KEY(adjustment_fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE public.fiscal_adjustment_items
  ADD CONSTRAINT fiscal_adjustment_items_adjustment_organization_fkey
  FOREIGN KEY(fiscal_adjustment_id,organization_id) REFERENCES public.fiscal_adjustments(id,organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.fiscal_adjustment_refunds
  ADD CONSTRAINT fiscal_adjustment_refunds_adjustment_organization_fkey
  FOREIGN KEY(fiscal_adjustment_id,organization_id) REFERENCES public.fiscal_adjustments(id,organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.efris_submission_reconciliation_cases
  ADD CONSTRAINT efris_reconciliation_case_document_organization_fkey
  FOREIGN KEY(fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.efris_management_action_requests
  ADD CONSTRAINT efris_management_action_document_organization_fkey
  FOREIGN KEY(fiscal_document_id,organization_id) REFERENCES public.fiscal_documents(id,organization_id) ON DELETE CASCADE NOT VALID;

ALTER TABLE public.fiscal_document_items VALIDATE CONSTRAINT fiscal_document_items_document_organization_fkey;
ALTER TABLE public.fiscal_document_payments VALIDATE CONSTRAINT fiscal_document_payments_document_organization_fkey;
ALTER TABLE public.fiscal_document_status_history VALIDATE CONSTRAINT fiscal_document_status_history_document_organization_fkey;
ALTER TABLE public.fiscal_submission_queue VALIDATE CONSTRAINT fiscal_submission_queue_document_organization_fkey;
ALTER TABLE public.fiscal_submission_attempts VALIDATE CONSTRAINT fiscal_submission_attempts_document_organization_fkey;
ALTER TABLE public.fiscal_adjustments VALIDATE CONSTRAINT fiscal_adjustments_original_document_organization_fkey;
ALTER TABLE public.fiscal_adjustments VALIDATE CONSTRAINT fiscal_adjustments_adjustment_document_organization_fkey;
ALTER TABLE public.fiscal_adjustment_items VALIDATE CONSTRAINT fiscal_adjustment_items_adjustment_organization_fkey;
ALTER TABLE public.fiscal_adjustment_refunds VALIDATE CONSTRAINT fiscal_adjustment_refunds_adjustment_organization_fkey;
ALTER TABLE public.efris_submission_reconciliation_cases VALIDATE CONSTRAINT efris_reconciliation_case_document_organization_fkey;
ALTER TABLE public.efris_management_action_requests VALIDATE CONSTRAINT efris_management_action_document_organization_fkey;

CREATE INDEX IF NOT EXISTS fiscal_documents_org_transaction_type_idx ON public.fiscal_documents(organization_id,transaction_at DESC,document_type,status);
CREATE INDEX IF NOT EXISTS fiscal_attempts_org_document_started_idx ON public.fiscal_submission_attempts(organization_id,fiscal_document_id,started_at DESC);
CREATE INDEX IF NOT EXISTS fiscal_audit_logs_org_document_created_idx ON public.fiscal_audit_logs(organization_id,fiscal_document_id,created_at DESC);
CREATE INDEX IF NOT EXISTS fiscal_document_items_org_document_idx ON public.fiscal_document_items(organization_id,fiscal_document_id,line_number);
CREATE INDEX IF NOT EXISTS fiscal_document_payments_org_document_idx ON public.fiscal_document_payments(organization_id,fiscal_document_id);

CREATE OR REPLACE FUNCTION public.redact_efris_diagnostic_payload(p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE v_key text; v_value jsonb; v_result jsonb:='{}'::jsonb; v_item jsonb; v_array jsonb:='[]'::jsonb;
BEGIN
  IF p_payload IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_payload)='array' THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_payload) LOOP
      v_array:=v_array || jsonb_build_array(public.redact_efris_diagnostic_payload(v_item));
    END LOOP;
    RETURN v_array;
  END IF;
  IF jsonb_typeof(p_payload)<>'object' THEN
    IF jsonb_typeof(p_payload)='string' AND length(p_payload #>> '{}')>2000 THEN
      RETURN to_jsonb(left(p_payload #>> '{}',2000)||' [truncated]');
    END IF;
    RETURN p_payload;
  END IF;
  FOR v_key,v_value IN SELECT key,value FROM jsonb_each(p_payload) LOOP
    IF lower(v_key) ~ '(password|secret|token|authorization|certificate|private.?key|api.?key|signature|customer|buyer|email|phone|address|tin)' THEN
      v_result:=v_result || jsonb_build_object(v_key,'[redacted]'::text);
    ELSE
      v_result:=v_result || jsonb_build_object(v_key,public.redact_efris_diagnostic_payload(v_value));
    END IF;
  END LOOP;
  RETURN v_result;
END $$;

ALTER TABLE public.fiscal_submission_attempts
  ADD COLUMN IF NOT EXISTS diagnostic_scrubbed_at timestamptz,
  ADD COLUMN IF NOT EXISTS diagnostic_redaction_version integer NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION public.redact_fiscal_diagnostics_before_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  NEW.request_redacted:=public.redact_efris_diagnostic_payload(NEW.request_redacted);
  NEW.response_redacted:=public.redact_efris_diagnostic_payload(NEW.response_redacted);
  NEW.diagnostic_redaction_version:=1;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_redact_fiscal_submission_attempt_diagnostics ON public.fiscal_submission_attempts;
CREATE TRIGGER trg_redact_fiscal_submission_attempt_diagnostics
  BEFORE INSERT OR UPDATE OF request_redacted,response_redacted ON public.fiscal_submission_attempts
  FOR EACH ROW EXECUTE FUNCTION public.redact_fiscal_diagnostics_before_write();

CREATE OR REPLACE FUNCTION public.redact_fiscal_audit_details_before_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  NEW.details:=coalesce(public.redact_efris_diagnostic_payload(NEW.details),'{}'::jsonb);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_redact_fiscal_audit_details ON public.fiscal_audit_logs;
CREATE TRIGGER trg_redact_fiscal_audit_details
  BEFORE INSERT ON public.fiscal_audit_logs FOR EACH ROW EXECUTE FUNCTION public.redact_fiscal_audit_details_before_write();

CREATE OR REPLACE FUNCTION public.prevent_fiscal_audit_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  -- Permit cascade cleanup only after the owning organization has been removed.
  IF TG_OP='UPDATE' AND pg_trigger_depth()>1 THEN RETURN NEW; END IF;
  IF TG_OP='DELETE' AND (pg_trigger_depth()>1 OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=OLD.organization_id)) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Fiscal audit records are append-only.';
END $$;
DROP TRIGGER IF EXISTS trg_fiscal_audit_logs_append_only ON public.fiscal_audit_logs;
CREATE TRIGGER trg_fiscal_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.fiscal_audit_logs FOR EACH ROW EXECUTE FUNCTION public.prevent_fiscal_audit_mutation();

CREATE TABLE IF NOT EXISTS public.efris_diagnostic_retention_policies (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  retention_days integer NOT NULL DEFAULT 365 CHECK(retention_days BETWEEN 30 AND 3650),
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.efris_diagnostic_retention_policies ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_diagnostic_retention_read ON public.efris_diagnostic_retention_policies FOR SELECT TO authenticated
  USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_diagnostic_retention_manage ON public.efris_diagnostic_retention_policies FOR ALL TO authenticated
  USING(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_diagnostic_retention_policies.organization_id AND lower(s.role) IN ('admin','super_admin','manager')))
  WITH CHECK(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_diagnostic_retention_policies.organization_id AND lower(s.role) IN ('admin','super_admin','manager')));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_diagnostic_retention_policies TO authenticated;
GRANT ALL ON public.efris_diagnostic_retention_policies TO service_role;
DROP TRIGGER IF EXISTS trg_efris_diagnostic_retention_touch ON public.efris_diagnostic_retention_policies;
CREATE TRIGGER trg_efris_diagnostic_retention_touch BEFORE UPDATE ON public.efris_diagnostic_retention_policies FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();

CREATE OR REPLACE FUNCTION public.scrub_expired_efris_diagnostics(p_limit integer DEFAULT 1000)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_count integer;
BEGIN
  WITH expired AS (
    SELECT a.id FROM public.fiscal_submission_attempts a
    LEFT JOIN public.efris_diagnostic_retention_policies p ON p.organization_id=a.organization_id
    WHERE a.diagnostic_scrubbed_at IS NULL
      AND (a.request_redacted IS NOT NULL OR a.response_redacted IS NOT NULL)
      AND a.started_at < now()-make_interval(days=>coalesce(p.retention_days,365))
    ORDER BY a.started_at LIMIT greatest(1,least(coalesce(p_limit,1000),5000)) FOR UPDATE SKIP LOCKED
  )
  UPDATE public.fiscal_submission_attempts a
    SET request_redacted=NULL,response_redacted=NULL,diagnostic_scrubbed_at=now()
    FROM expired WHERE a.id=expired.id;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END $$;

-- Browser roles are read-only for fiscal records. All lifecycle mutations go
-- through validated SECURITY DEFINER procedures or the server-side worker.
REVOKE INSERT,UPDATE,DELETE ON public.fiscal_documents,public.fiscal_document_items,public.fiscal_document_payments,public.fiscal_submission_queue,public.fiscal_submission_attempts,public.fiscal_document_status_history,public.fiscal_audit_logs FROM authenticated;
REVOKE ALL ON FUNCTION public.redact_efris_diagnostic_payload(jsonb),public.scrub_expired_efris_diagnostics(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scrub_expired_efris_diagnostics(integer) TO service_role;

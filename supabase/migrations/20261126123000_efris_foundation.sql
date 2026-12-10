-- BOAT EFRIS foundation: provider-neutral configuration and an immutable
-- fiscal-document outbox. This migration intentionally contains no URA API
-- contract, endpoint, encryption, or credential implementation.

CREATE TABLE IF NOT EXISTS public.efris_configurations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL UNIQUE REFERENCES public.organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  provider_code text NOT NULL DEFAULT 'midway'
    CHECK (provider_code IN ('midway','efris_gateway','middleware','boat_direct')),
  provider_display_name text,
  environment text NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox','production')),
  taxpayer_tin text,
  registered_business_name text,
  registered_business_address text,
  vat_registered boolean NOT NULL DEFAULT false,
  device_or_system_id text,
  credential_secret_ref text,
  certificate_secret_ref text,
  certificate_expires_at timestamptz,
  activation_date date,
  default_currency text NOT NULL DEFAULT 'UGX',
  connection_status text NOT NULL DEFAULT 'not_configured'
    CHECK (connection_status IN ('not_configured','unverified','connected','degraded','error')),
  connection_checked_at timestamptz,
  connection_message text,
  created_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT enabled OR (taxpayer_tin IS NOT NULL AND length(trim(taxpayer_tin)) > 0))
);

CREATE TABLE IF NOT EXISTS public.efris_branch_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  hospitality_branch_id uuid REFERENCES public.hospitality_branches(id) ON DELETE CASCADE,
  outlet_name text,
  efris_branch_id text NOT NULL,
  efris_device_or_system_id text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, hospitality_branch_id),
  UNIQUE (organization_id, efris_branch_id)
);

CREATE TABLE IF NOT EXISTS public.efris_product_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  commodity_code text,
  goods_or_service_id text,
  classification text,
  unit_of_measure_code text,
  tax_category text,
  vat_rate numeric(7,4),
  excise_classification text,
  registration_status text NOT NULL DEFAULT 'unmapped'
    CHECK (registration_status IN ('unmapped','mapped','validated','rejected')),
  validation_message text,
  last_synchronised_at timestamptz,
  tax_inclusive boolean,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.fiscal_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  hospitality_branch_id uuid REFERENCES public.hospitality_branches(id) ON DELETE SET NULL,
  source_module text NOT NULL,
  source_transaction_id text NOT NULL,
  internal_document_number text,
  document_type text NOT NULL CHECK (document_type IN ('receipt','invoice','credit_note','debit_note')),
  original_fiscal_document_id uuid REFERENCES public.fiscal_documents(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_submission','submitting','fiscalised','retry_pending','rejected','reconciliation_required','credit_note_pending','partially_credited','fully_credited')),
  customer_name text,
  customer_tin text,
  transaction_at timestamptz NOT NULL DEFAULT now(),
  currency text NOT NULL DEFAULT 'UGX',
  exchange_rate numeric(18,6),
  gross_amount numeric(18,2) NOT NULL DEFAULT 0,
  net_amount numeric(18,2) NOT NULL DEFAULT 0,
  discount_amount numeric(18,2) NOT NULL DEFAULT 0,
  tax_amount numeric(18,2) NOT NULL DEFAULT 0,
  fiscal_document_number text,
  verification_code text,
  qr_code_payload text,
  provider_response_reference text,
  submitted_at timestamptz,
  accepted_at timestamptz,
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  last_error_code text,
  last_error_description text,
  idempotency_key text NOT NULL,
  immutable_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.fiscal_submission_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_document_id uuid NOT NULL UNIQUE REFERENCES public.fiscal_documents(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','retry_pending','completed','failed','cancelled')),
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fiscal_submission_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_document_id uuid NOT NULL REFERENCES public.fiscal_documents(id) ON DELETE CASCADE,
  queue_id uuid REFERENCES public.fiscal_submission_queue(id) ON DELETE SET NULL,
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  outcome text NOT NULL CHECK (outcome IN ('started','accepted','rejected','retryable_error','uncertain')),
  provider_reference text,
  error_code text,
  error_description text,
  request_redacted jsonb,
  response_redacted jsonb
);

CREATE TABLE IF NOT EXISTS public.fiscal_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  fiscal_document_id uuid REFERENCES public.fiscal_documents(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS fiscal_documents_org_status_idx ON public.fiscal_documents(organization_id,status,transaction_at DESC);
CREATE INDEX IF NOT EXISTS fiscal_documents_source_idx ON public.fiscal_documents(organization_id,source_module,source_transaction_id);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_documents_source_document_unique ON public.fiscal_documents(organization_id,source_module,source_transaction_id,document_type,COALESCE(original_fiscal_document_id,'00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS fiscal_submission_queue_ready_idx ON public.fiscal_submission_queue(status,available_at) WHERE status IN ('pending','retry_pending');
CREATE INDEX IF NOT EXISTS efris_product_mappings_org_status_idx ON public.efris_product_mappings(organization_id,registration_status);

CREATE OR REPLACE FUNCTION public.efris_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END; $$;
DROP TRIGGER IF EXISTS trg_efris_configurations_touch ON public.efris_configurations;
CREATE TRIGGER trg_efris_configurations_touch BEFORE UPDATE ON public.efris_configurations FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();
DROP TRIGGER IF EXISTS trg_efris_branch_mappings_touch ON public.efris_branch_mappings;
CREATE TRIGGER trg_efris_branch_mappings_touch BEFORE UPDATE ON public.efris_branch_mappings FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();
DROP TRIGGER IF EXISTS trg_efris_product_mappings_touch ON public.efris_product_mappings;
CREATE TRIGGER trg_efris_product_mappings_touch BEFORE UPDATE ON public.efris_product_mappings FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();
DROP TRIGGER IF EXISTS trg_fiscal_documents_touch ON public.fiscal_documents;
CREATE TRIGGER trg_fiscal_documents_touch BEFORE UPDATE ON public.fiscal_documents FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();
DROP TRIGGER IF EXISTS trg_fiscal_submission_queue_touch ON public.fiscal_submission_queue;
CREATE TRIGGER trg_fiscal_submission_queue_touch BEFORE UPDATE ON public.fiscal_submission_queue FOR EACH ROW EXECUTE FUNCTION public.efris_touch_updated_at();

-- Fiscalised documents are immutable. A provider worker may update the fiscal
-- response fields, but no caller may alter the legal transaction snapshot.
CREATE OR REPLACE FUNCTION public.prevent_fiscal_document_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF OLD.status='fiscalised' AND (
    NEW.source_module IS DISTINCT FROM OLD.source_module OR NEW.source_transaction_id IS DISTINCT FROM OLD.source_transaction_id OR
    NEW.document_type IS DISTINCT FROM OLD.document_type OR NEW.gross_amount IS DISTINCT FROM OLD.gross_amount OR
    NEW.net_amount IS DISTINCT FROM OLD.net_amount OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount OR
    NEW.immutable_snapshot IS DISTINCT FROM OLD.immutable_snapshot
  ) THEN RAISE EXCEPTION 'Accepted fiscal documents are immutable'; END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_fiscal_documents_immutable ON public.fiscal_documents;
CREATE TRIGGER trg_fiscal_documents_immutable BEFORE UPDATE ON public.fiscal_documents FOR EACH ROW EXECUTE FUNCTION public.prevent_fiscal_document_mutation();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['efris_configurations','efris_branch_mappings','efris_product_mappings','fiscal_documents','fiscal_submission_queue','fiscal_submission_attempts','fiscal_audit_logs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role',t);
  END LOOP;
END $$;

CREATE POLICY efris_configuration_read ON public.efris_configurations FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_configuration_manage ON public.efris_configurations FOR ALL TO authenticated
  USING (public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_configurations.organization_id AND lower(s.role) IN ('admin','super_admin','manager')))
  WITH CHECK (public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_configurations.organization_id AND lower(s.role) IN ('admin','super_admin','manager')));

CREATE POLICY efris_branch_mapping_org_access ON public.efris_branch_mappings FOR ALL TO authenticated
  USING (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()))
  WITH CHECK (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_product_mapping_org_access ON public.efris_product_mappings FOR ALL TO authenticated
  USING (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()))
  WITH CHECK (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY fiscal_documents_read ON public.fiscal_documents FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY fiscal_queue_read ON public.fiscal_submission_queue FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY fiscal_attempts_read ON public.fiscal_submission_attempts FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY fiscal_audit_read ON public.fiscal_audit_logs FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));

GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_configurations,public.efris_branch_mappings,public.efris_product_mappings TO authenticated;
GRANT SELECT ON public.fiscal_documents,public.fiscal_submission_queue,public.fiscal_submission_attempts,public.fiscal_audit_logs TO authenticated;

COMMENT ON TABLE public.efris_configurations IS 'Provider-neutral EFRIS configuration. Credential references point to a server-side secret store; no credential is stored here.';
COMMENT ON TABLE public.fiscal_documents IS 'Immutable fiscal document lifecycle. This does not certify that a document was accepted by URA.';

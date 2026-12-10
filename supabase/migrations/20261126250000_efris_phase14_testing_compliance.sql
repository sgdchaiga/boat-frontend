-- Phase 14: a controlled evidence register for EFRIS test execution. Passing a
-- BOAT test record is not an assertion of URA approval or production compliance.

CREATE TABLE IF NOT EXISTS public.efris_validation_scenarios (
  code text PRIMARY KEY,
  category text NOT NULL,
  title text NOT NULL,
  testing_guidance text NOT NULL,
  required_for_sandbox boolean NOT NULL DEFAULT true,
  required_for_production boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL UNIQUE CHECK (sort_order > 0)
);

INSERT INTO public.efris_validation_scenarios(code,category,title,testing_guidance,required_for_sandbox,required_for_production,sort_order) VALUES
  ('standard_rated_sale','Sales','Standard-rated sale','Create a normal taxable sale and reconcile its totals, tax treatment, queue record and accepted provider response.',true,true,10),
  ('zero_rated_exempt_sale','Sales','Zero-rated and exempt sales','Use approved zero-rated and exempt mappings; confirm the document keeps each treatment separate and does not infer a tax code.',true,true,20),
  ('mixed_tax_invoice','Sales','Mixed tax-category invoice','Create one invoice with more than one approved tax category and reconcile every line, net amount, VAT and gross total.',true,true,30),
  ('cash_credit_sale','Payments','Cash and credit sales','Test cash receipts and credit or invoice sales separately, including the correct document type and customer balance treatment.',true,true,40),
  ('split_payment','Payments','Split payments','Use at least two payment methods and verify that payment detail totals agree to the fiscal gross amount.',true,true,50),
  ('discount_rounding','Pricing','Discounts and rounding','Test line and document discounts plus rounding boundaries; retain the source total and fiscal calculation evidence.',true,true,60),
  ('business_customer_tin','Customer','Business customer with TIN','Issue a business sale with a customer TIN and verify the stored buyer identity is sent only through the approved provider interface.',true,true,70),
  ('room_charge_checkout','Hospitality','Room charge and guest checkout','Test a room charge and its checkout settlement, including the configured fiscalisation event and branch mapping.',true,true,80),
  ('full_partial_credit_note','Adjustments','Full and partial credit notes','Issue approved full and partial credit notes linked to their original fiscal document, then reconcile revenue, VAT and refunds.',true,true,90),
  ('debit_note','Adjustments','Debit note','Issue an approved debit note linked to the original document and verify the accounting and fiscal references.',true,true,100),
  ('duplicate_submission','Reliability','Duplicate submission','Repeat the same source event or idempotency key and prove a second fiscal document is not created.',true,true,110),
  ('network_interruption','Reliability','Network interruption','Interrupt provider connectivity; verify BOAT preserves the source sale, queues recovery and does not print a false accepted receipt.',true,true,120),
  ('timeout_after_acceptance','Reliability','Timeout after provider acceptance','Simulate a timeout after potential provider acceptance and verify it becomes an uncertain reconciliation case, not an automatic blind retry.',true,true,130),
  ('power_failure','Reliability','Power failure','Interrupt local processing after source posting and confirm the source sale, idempotency key and recovery evidence are preserved.',true,true,140),
  ('application_restart','Reliability','Application restart','Restart the application after local posting and confirm queued recovery and fiscal-document state resume safely.',true,true,145),
  ('concurrent_cashiers','Operations','Multiple concurrent cashiers','Process independent cashier sales concurrently and verify no document, payment or sequence evidence crosses transactions.',true,true,150),
  ('multibranch_operations','Operations','Multi-branch operations','Test separately mapped branches or outlets and confirm fiscal identity, records and reports remain correctly scoped.',true,true,160),
  ('cross_tenant_security','Security','Cross-tenant security','Use separate organisation identities and prove fiscal records, mappings, evidence and actions cannot be read or changed across tenants.',true,true,170),
  ('invalid_credentials','Security','Invalid credentials','Use a safe sandbox failure or configured credential-health test; verify credentials are never exposed and the queue records a controlled error.',true,true,180),
  ('certificate_expiry','Security','Certificate expiry','Verify expired or near-expiry certificate monitoring blocks reliance on connectivity and records the operational warning.',true,true,190),
  ('receipt_qr_verification','Receipts','Fiscal receipt QR verification','Use an accepted sandbox or production response to verify the stored FDN, verification code and QR payload independently.',true,true,200),
  ('accounting_vat_reconciliation','Reconciliation','Accounting and VAT reconciliation','Reconcile BOAT source totals, fiscal documents, VAT and any adjustment journals; retain differences and their resolution.',true,true,210),
  ('official_sandbox_acceptance','Approval','Official sandbox acceptance','Record approved-provider or URA sandbox evidence for representative fiscal documents. A mock response is not sufficient.',true,true,220),
  ('ura_onboarding_production_approval','Approval','URA onboarding and production approval','Record onboarding, testing, approval and production-activation evidence before enabling a live provider adapter.',false,true,230)
ON CONFLICT (code) DO UPDATE SET
  category=EXCLUDED.category,
  title=EXCLUDED.title,
  testing_guidance=EXCLUDED.testing_guidance,
  required_for_sandbox=EXCLUDED.required_for_sandbox,
  required_for_production=EXCLUDED.required_for_production,
  sort_order=EXCLUDED.sort_order;

CREATE TABLE IF NOT EXISTS public.efris_validation_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  scenario_code text NOT NULL REFERENCES public.efris_validation_scenarios(code) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('sandbox','production')),
  test_method text NOT NULL CHECK (test_method IN ('automated_mock','manual','official_sandbox')),
  outcome text NOT NULL CHECK (outcome IN ('passed','failed','blocked')),
  notes text,
  evidence_reference text,
  provider_response_reference text,
  executed_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  executed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS efris_validation_results_org_scenario_idx
  ON public.efris_validation_results(organization_id,scenario_code,executed_at DESC);

ALTER TABLE public.efris_validation_scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.efris_validation_results ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.efris_validation_scenarios,public.efris_validation_results TO service_role;

DROP POLICY IF EXISTS efris_validation_scenarios_read ON public.efris_validation_scenarios;
CREATE POLICY efris_validation_scenarios_read ON public.efris_validation_scenarios
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS efris_validation_results_read ON public.efris_validation_results;
CREATE POLICY efris_validation_results_read ON public.efris_validation_results
  FOR SELECT TO authenticated
  USING (
    public.has_efris_permission(organization_id, 'efris_document_report')
    OR public.has_efris_permission(organization_id, 'efris_reconciliation_manage')
  );
GRANT SELECT ON public.efris_validation_scenarios,public.efris_validation_results TO authenticated;

CREATE OR REPLACE FUNCTION public.record_efris_validation_result(
  p_scenario_code text,
  p_environment text,
  p_test_method text,
  p_outcome text,
  p_notes text DEFAULT NULL,
  p_evidence_reference text DEFAULT NULL,
  p_provider_response_reference text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org uuid;
  v_result_id uuid;
  v_method text := lower(trim(coalesce(p_test_method, '')));
  v_outcome text := lower(trim(coalesce(p_outcome, '')));
  v_environment text := lower(trim(coalesce(p_environment, '')));
  v_scenario text := lower(trim(coalesce(p_scenario_code, '')));
BEGIN
  SELECT organization_id INTO v_org
  FROM public.staff
  WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_reconciliation_manage') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EFRIS reconciliation permission is required to record validation evidence.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.efris_validation_scenarios WHERE code=v_scenario) THEN
    RAISE EXCEPTION 'Unknown EFRIS validation scenario.';
  END IF;
  IF v_environment NOT IN ('sandbox','production') OR v_outcome NOT IN ('passed','failed','blocked') THEN
    RAISE EXCEPTION 'Environment and outcome are invalid.';
  END IF;
  IF v_method NOT IN ('manual','official_sandbox') THEN
    RAISE EXCEPTION 'Browser users may record only manual or official sandbox evidence. Automated mock results belong in the development test suite.';
  END IF;
  IF length(coalesce(p_notes,''))>4000 OR length(coalesce(p_evidence_reference,''))>1024 OR length(coalesce(p_provider_response_reference,''))>512 THEN
    RAISE EXCEPTION 'Validation evidence is too long.';
  END IF;

  INSERT INTO public.efris_validation_results(
    organization_id,scenario_code,environment,test_method,outcome,notes,evidence_reference,provider_response_reference,executed_by
  ) VALUES (
    v_org,v_scenario,v_environment,v_method,v_outcome,
    nullif(trim(coalesce(p_notes,'')),''),nullif(trim(coalesce(p_evidence_reference,'')),''),
    nullif(trim(coalesce(p_provider_response_reference,'')),''),auth.uid()
  ) RETURNING id INTO v_result_id;

  INSERT INTO public.fiscal_audit_logs(organization_id,actor_id,action,details)
  VALUES(v_org,auth.uid(),'efris_validation_result_recorded',jsonb_build_object(
    'validation_result_id',v_result_id,'scenario_code',v_scenario,'environment',v_environment,
    'test_method',v_method,'outcome',v_outcome,'has_evidence_reference',nullif(trim(coalesce(p_evidence_reference,'')),'') IS NOT NULL,
    'has_provider_response_reference',nullif(trim(coalesce(p_provider_response_reference,'')),'') IS NOT NULL
  ));
  RETURN v_result_id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_efris_validation_result(text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_efris_validation_result(text,text,text,text,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_efris_validation_readiness()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org uuid;
  v_config public.efris_configurations%ROWTYPE;
  v_active_products integer := 0;
  v_mapped_products integer := 0;
  v_unmapped_products integer := 0;
  v_required_scenarios integer := 0;
  v_passed_scenarios integer := 0;
  v_outstanding jsonb := '[]'::jsonb;
  v_credential_recorded boolean := false;
  v_hotel_rule_enabled boolean := false;
  v_branch_ready boolean := true;
  v_rule_count integer := 0;
  v_tax_mapping_count integer := 0;
  v_preflight_ready boolean := false;
BEGIN
  SELECT organization_id INTO v_org
  FROM public.staff
  WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT (
    public.has_efris_permission(v_org, 'efris_document_report')
    OR public.has_efris_permission(v_org, 'efris_reconciliation_manage')
  ) THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EFRIS reporting or reconciliation permission is required to view validation readiness.';
  END IF;

  SELECT * INTO v_config FROM public.efris_configurations WHERE organization_id=v_org;
  SELECT count(*) INTO v_active_products FROM public.products WHERE organization_id=v_org AND coalesce(active,true);
  SELECT count(*) INTO v_mapped_products
  FROM public.products p
  JOIN public.efris_product_mappings m ON m.organization_id=p.organization_id AND m.product_id=p.id
  WHERE p.organization_id=v_org AND coalesce(p.active,true) AND m.registration_status IN ('mapped','validated');
  v_unmapped_products := greatest(v_active_products-v_mapped_products,0);
  SELECT count(*) INTO v_tax_mapping_count FROM public.efris_tax_mappings WHERE organization_id=v_org AND active;
  SELECT count(*) INTO v_rule_count FROM public.efris_fiscalisation_rules WHERE organization_id=v_org AND active;
  SELECT EXISTS(
    SELECT 1 FROM public.efris_provider_secrets
    WHERE organization_id=v_org
      AND (nullif(trim(coalesce(credential_secret_ref,'')),'') IS NOT NULL OR nullif(trim(coalesce(certificate_secret_ref,'')),'') IS NOT NULL)
  ) INTO v_credential_recorded;
  SELECT EXISTS(SELECT 1 FROM public.efris_fiscalisation_rules WHERE organization_id=v_org AND active AND source_module='hotel_pos') INTO v_hotel_rule_enabled;
  IF v_hotel_rule_enabled THEN
    SELECT EXISTS(SELECT 1 FROM public.efris_branch_mappings WHERE organization_id=v_org AND active) INTO v_branch_ready;
  END IF;

  SELECT count(*) INTO v_required_scenarios FROM public.efris_validation_scenarios WHERE required_for_production;
  SELECT count(*) INTO v_passed_scenarios
  FROM public.efris_validation_scenarios s
  WHERE s.required_for_production
    AND (SELECT r.outcome FROM public.efris_validation_results r WHERE r.organization_id=v_org AND r.scenario_code=s.code ORDER BY r.executed_at DESC,r.id DESC LIMIT 1)='passed';
  SELECT coalesce(jsonb_agg(jsonb_build_object('code',q.code,'title',q.title,'latest_outcome',q.latest_outcome) ORDER BY q.sort_order),'[]'::jsonb)
  INTO v_outstanding
  FROM (
    SELECT s.code,s.title,s.sort_order,coalesce((SELECT r.outcome FROM public.efris_validation_results r WHERE r.organization_id=v_org AND r.scenario_code=s.code ORDER BY r.executed_at DESC,r.id DESC LIMIT 1),'not_run') AS latest_outcome
    FROM public.efris_validation_scenarios s
    WHERE s.required_for_production
  ) q WHERE q.latest_outcome<>'passed';

  v_preflight_ready := coalesce(v_config.enabled,false)
    AND nullif(trim(coalesce(v_config.taxpayer_tin,'')),'') IS NOT NULL
    AND v_credential_recorded
    AND (v_config.certificate_expires_at IS NULL OR v_config.certificate_expires_at>now())
    AND v_unmapped_products=0
    AND v_tax_mapping_count>0
    AND v_rule_count>0
    AND v_branch_ready;

  RETURN jsonb_build_object(
    'preflight_ready',v_preflight_ready,
    'provider_adapter_ready',false,
    'provider_adapter_message','No authorised EFRIS provider adapter is installed. BOAT cannot submit live URA documents or claim EFRIS compliance.',
    'production_activation_eligible',false,
    'production_activation_message','Production activation remains blocked until an authorised provider adapter, official sandbox evidence, URA onboarding and approval are present.',
    'required_scenario_count',v_required_scenarios,
    'passed_scenario_count',v_passed_scenarios,
    'outstanding_scenarios',v_outstanding,
    'preflight_checks',jsonb_build_array(
      jsonb_build_object('code','configuration_enabled','label','Configuration enabled','passed',coalesce(v_config.enabled,false),'detail',CASE WHEN v_config.id IS NULL THEN 'No EFRIS configuration exists.' WHEN v_config.enabled THEN 'Enabled for controlled testing.' ELSE 'Enable only after configuration is complete.' END),
      jsonb_build_object('code','business_tin','label','Business TIN recorded','passed',nullif(trim(coalesce(v_config.taxpayer_tin,'')),'') IS NOT NULL,'detail','Required before fiscalisation can be enabled.'),
      jsonb_build_object('code','credential_reference','label','Server-side credential reference','passed',v_credential_recorded,'detail','Only opaque secret-store references are assessed.'),
      jsonb_build_object('code','certificate','label','Certificate not expired','passed',v_config.certificate_expires_at IS NULL OR v_config.certificate_expires_at>now(),'detail',CASE WHEN v_config.certificate_expires_at IS NULL THEN 'No certificate expiry is recorded.' WHEN v_config.certificate_expires_at>now() THEN 'Recorded certificate is not expired.' ELSE 'Recorded certificate has expired.' END),
      jsonb_build_object('code','product_mappings','label','Active product mappings','passed',v_unmapped_products=0,'detail',concat(v_unmapped_products,' active product(s) need a complete mapping.')),
      jsonb_build_object('code','tax_mappings','label','Active tax mapping','passed',v_tax_mapping_count>0,'detail',concat(v_tax_mapping_count,' active tax mapping(s) found.')),
      jsonb_build_object('code','fiscalisation_rules','label','Fiscalisation rules','passed',v_rule_count>0,'detail',concat(v_rule_count,' active fiscalisation rule(s) found.')),
      jsonb_build_object('code','hotel_branch_mapping','label','Hotel branch mapping','passed',v_branch_ready,'detail',CASE WHEN NOT v_hotel_rule_enabled THEN 'Not required until an active Hotel POS fiscalisation rule exists.' WHEN v_branch_ready THEN 'At least one active hotel branch mapping exists.' ELSE 'Hotel POS fiscalisation is configured without an active branch mapping.' END)
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_efris_validation_readiness() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_efris_validation_readiness() TO authenticated;

-- The deployed worker intentionally has no authorised live provider adapter.
-- Prevent an unsafe configuration change from representing BOAT as live-ready.
CREATE OR REPLACE FUNCTION public.prevent_unsupported_efris_production_enablement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.enabled AND NEW.environment='production' THEN
    RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Production EFRIS cannot be enabled: no authorised provider adapter or official production approval is installed.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_efris_prevent_unsupported_production_enablement ON public.efris_configurations;
CREATE TRIGGER trg_efris_prevent_unsupported_production_enablement
BEFORE INSERT OR UPDATE OF enabled,environment ON public.efris_configurations
FOR EACH ROW EXECUTE FUNCTION public.prevent_unsupported_efris_production_enablement();

COMMENT ON TABLE public.efris_validation_scenarios IS 'Controlled Phase 14 EFRIS validation catalogue. It does not replace URA testing or approval.';
COMMENT ON TABLE public.efris_validation_results IS 'Append-only test evidence. A passing BOAT record does not certify URA acceptance, onboarding or production activation.';

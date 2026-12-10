-- Phase 12: permissions and credential security. Provider credentials remain in
-- a server-side secret store; BOAT records only opaque secret references.

CREATE OR REPLACE FUNCTION public.efris_default_permission_allowed(p_role text, p_permission_key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN lower(coalesce(p_role, '')) = 'super_admin' THEN true
    WHEN p_permission_key IN ('efris_configuration_manage', 'efris_credential_manage')
      THEN lower(coalesce(p_role, '')) IN ('admin', 'manager')
    WHEN p_permission_key = 'efris_product_mapping_manage'
      THEN lower(coalesce(p_role, '')) IN ('admin', 'manager', 'accountant', 'finance_manager')
    WHEN p_permission_key IN ('efris_document_submit', 'efris_document_report')
      THEN lower(coalesce(p_role, '')) IN ('admin', 'manager', 'cashier', 'waiter', 'supervisor', 'branch_supervisor', 'accountant', 'finance_manager')
    WHEN p_permission_key IN ('efris_adjustment_approve', 'efris_submission_retry')
      THEN lower(coalesce(p_role, '')) IN ('admin', 'manager', 'supervisor', 'branch_supervisor', 'accountant', 'finance_manager')
    WHEN p_permission_key = 'efris_reconciliation_manage'
      THEN lower(coalesce(p_role, '')) IN ('admin', 'manager', 'supervisor', 'branch_supervisor', 'accountant', 'finance_manager')
    ELSE false
  END;
$$;

CREATE OR REPLACE FUNCTION public.has_efris_permission(p_organization_id uuid, p_permission_key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_allowed boolean;
BEGIN
  IF public.is_platform_admin() THEN
    RETURN true;
  END IF;

  SELECT lower(coalesce(role, ''))
  INTO v_role
  FROM public.staff
  WHERE id = auth.uid()
    AND organization_id = p_organization_id
    AND coalesce(is_active, true);

  IF v_role IS NULL THEN
    RETURN false;
  END IF;

  SELECT allowed INTO v_allowed
  FROM public.staff_permission_overrides
  WHERE organization_id = p_organization_id
    AND staff_id = auth.uid()
    AND permission_key = p_permission_key;
  IF FOUND THEN
    RETURN v_allowed;
  END IF;

  SELECT allowed INTO v_allowed
  FROM public.organization_permissions
  WHERE organization_id = p_organization_id
    AND role_key = v_role
    AND permission_key = p_permission_key;
  IF FOUND THEN
    RETURN v_allowed;
  END IF;

  RETURN public.efris_default_permission_allowed(v_role, p_permission_key);
END;
$$;
REVOKE ALL ON FUNCTION public.has_efris_permission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_efris_permission(uuid, text) TO authenticated, service_role;

-- Replace legacy role-only policies with the same role/organization/override
-- resolver used by protected EFRIS server-side operations.
DROP POLICY IF EXISTS efris_configuration_manage ON public.efris_configurations;
CREATE POLICY efris_configuration_manage ON public.efris_configurations FOR ALL TO authenticated
  USING (public.has_efris_permission(organization_id, 'efris_configuration_manage'))
  WITH CHECK (public.has_efris_permission(organization_id, 'efris_configuration_manage'));

DROP POLICY IF EXISTS efris_branch_mapping_manage ON public.efris_branch_mappings;
CREATE POLICY efris_branch_mapping_manage ON public.efris_branch_mappings FOR ALL TO authenticated
  USING (public.has_efris_permission(organization_id, 'efris_configuration_manage'))
  WITH CHECK (public.has_efris_permission(organization_id, 'efris_configuration_manage'));

DROP POLICY IF EXISTS efris_tax_mapping_manage ON public.efris_tax_mappings;
CREATE POLICY efris_tax_mapping_manage ON public.efris_tax_mappings FOR ALL TO authenticated
  USING (public.has_efris_permission(organization_id, 'efris_product_mapping_manage'))
  WITH CHECK (public.has_efris_permission(organization_id, 'efris_product_mapping_manage'));

DROP POLICY IF EXISTS efris_product_mapping_manage ON public.efris_product_mappings;
CREATE POLICY efris_product_mapping_manage ON public.efris_product_mappings FOR ALL TO authenticated
  USING (public.has_efris_permission(organization_id, 'efris_product_mapping_manage'))
  WITH CHECK (public.has_efris_permission(organization_id, 'efris_product_mapping_manage'));

DROP POLICY IF EXISTS efris_fiscal_rules_manage ON public.efris_fiscalisation_rules;
CREATE POLICY efris_fiscal_rules_manage ON public.efris_fiscalisation_rules FOR ALL TO authenticated
  USING (public.has_efris_permission(organization_id, 'efris_configuration_manage'))
  WITH CHECK (public.has_efris_permission(organization_id, 'efris_configuration_manage'));

DROP POLICY IF EXISTS efris_offline_policy_manage ON public.efris_offline_recovery_policies;
CREATE POLICY efris_offline_policy_manage ON public.efris_offline_recovery_policies FOR ALL TO authenticated
  USING (public.has_efris_permission(organization_id, 'efris_configuration_manage'))
  WITH CHECK (public.has_efris_permission(organization_id, 'efris_configuration_manage'));

DROP POLICY IF EXISTS efris_reconciliation_manage ON public.efris_submission_reconciliation_cases;
CREATE POLICY efris_reconciliation_manage ON public.efris_submission_reconciliation_cases FOR ALL TO authenticated
  USING (public.has_efris_permission(organization_id, 'efris_reconciliation_manage'))
  WITH CHECK (public.has_efris_permission(organization_id, 'efris_reconciliation_manage'));

CREATE OR REPLACE FUNCTION public.enforce_efris_document_submission_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- A provider worker uses the service role; it must be able to update its own
  -- outbox records without a staff JWT. All browser-originating creation and
  -- initial queueing remains permission checked.
  IF coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' OR (OLD.status = 'draft' AND NEW.status = 'pending_submission') THEN
    IF NOT public.has_efris_permission(NEW.organization_id, 'efris_document_submit') THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Fiscal document submission permission is required.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_efris_document_submission_permission ON public.fiscal_documents;
CREATE TRIGGER trg_efris_document_submission_permission
BEFORE INSERT OR UPDATE OF status ON public.fiscal_documents
FOR EACH ROW EXECUTE FUNCTION public.enforce_efris_document_submission_permission();

CREATE OR REPLACE FUNCTION public.enforce_efris_adjustment_approval_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF OLD.approval_status = 'pending' AND NEW.approval_status IN ('approved', 'rejected')
    AND NOT public.has_efris_permission(NEW.organization_id, 'efris_adjustment_approve') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Fiscal adjustment approval permission is required.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_efris_adjustment_approval_permission ON public.fiscal_adjustments;
CREATE TRIGGER trg_efris_adjustment_approval_permission
BEFORE UPDATE OF approval_status ON public.fiscal_adjustments
FOR EACH ROW EXECUTE FUNCTION public.enforce_efris_adjustment_approval_permission();

CREATE OR REPLACE FUNCTION public.bulk_assign_efris_tax_mapping(p_product_ids uuid[], p_tax_mapping_id uuid, p_tax_inclusive boolean DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_tax public.efris_tax_mappings%ROWTYPE; v_count integer;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_product_mapping_manage') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='EFRIS product-mapping permission is required.';
  END IF;
  SELECT * INTO v_tax FROM public.efris_tax_mappings WHERE id=p_tax_mapping_id AND organization_id=v_org AND active AND effective_from<=current_date AND (effective_to IS NULL OR effective_to>=current_date);
  IF v_tax.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Choose an active effective EFRIS tax mapping.'; END IF;
  INSERT INTO public.efris_product_mappings(organization_id,product_id,tax_mapping_id,tax_category,vat_rate,tax_inclusive,registration_status,validation_message)
  SELECT v_org,p.id,v_tax.id,v_tax.tax_category_code,v_tax.vat_rate,p_tax_inclusive,'unmapped','Commodity/service and unit mappings still required.' FROM public.products p WHERE p.organization_id=v_org AND p.id=ANY(p_product_ids)
  ON CONFLICT(organization_id,product_id) DO UPDATE SET tax_mapping_id=EXCLUDED.tax_mapping_id,tax_category=EXCLUDED.tax_category,vat_rate=EXCLUDED.vat_rate,tax_inclusive=coalesce(EXCLUDED.tax_inclusive,efris_product_mappings.tax_inclusive),registration_status=CASE WHEN efris_product_mappings.commodity_code IS NOT NULL AND efris_product_mappings.unit_of_measure_code IS NOT NULL THEN 'mapped' ELSE 'unmapped' END,validation_message=CASE WHEN efris_product_mappings.commodity_code IS NOT NULL AND efris_product_mappings.unit_of_measure_code IS NOT NULL THEN NULL ELSE 'Commodity/service and unit mappings still required.' END;
  GET DIAGNOSTICS v_count=ROW_COUNT; RETURN v_count;
END $$;

CREATE OR REPLACE FUNCTION public.approve_fiscal_adjustment(p_fiscal_adjustment_id uuid,p_approved boolean,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_adjustment public.fiscal_adjustments%ROWTYPE; v_original public.fiscal_documents%ROWTYPE; v_doc uuid; v_lines jsonb; v_customer jsonb; v_enabled boolean; v_returned boolean:=false;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_adjustment_approve') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fiscal adjustment approval permission is required.'; END IF;
  SELECT * INTO v_adjustment FROM public.fiscal_adjustments WHERE id=p_fiscal_adjustment_id AND organization_id=v_org FOR UPDATE;
  IF v_adjustment.id IS NULL OR v_adjustment.approval_status<>'pending' THEN RAISE EXCEPTION 'This fiscal adjustment is not awaiting approval.'; END IF;
  IF NOT p_approved THEN
    UPDATE public.fiscal_adjustments SET approval_status='rejected',rejected_by=auth.uid(),rejected_at=now(),approval_note=nullif(trim(coalesce(p_note,'')),''),accounting_status='not_required',inventory_status='not_required',refund_status='not_required' WHERE id=v_adjustment.id;
    INSERT INTO public.fiscal_audit_logs(organization_id,actor_id,action,details) VALUES(v_org,auth.uid(),'fiscal_adjustment_rejected',jsonb_build_object('fiscal_adjustment_id',v_adjustment.id,'note',p_note));
    RETURN jsonb_build_object('decision','rejected');
  END IF;
  SELECT * INTO v_original FROM public.fiscal_documents WHERE id=v_adjustment.original_fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_original.id IS NULL OR v_original.status NOT IN ('fiscalised','partially_credited','fully_credited') THEN RAISE EXCEPTION 'The original fiscal document can no longer be adjusted.'; END IF;
  IF v_adjustment.adjustment_type='credit_note' AND v_original.status='fully_credited' THEN RAISE EXCEPTION 'The original document is already fully credited.'; END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id',product_id,'description',description,'quantity',quantity,'unit_price',unit_price,'net_amount',net_amount,'tax_amount',tax_amount,'gross_amount',gross_amount,'commodity_code',commodity_code,'goods_or_service_id',goods_or_service_id,'classification',classification,'unit_of_measure_code',unit_of_measure_code,'tax_category',tax_category,'vat_rate',vat_rate,'tax_inclusive',tax_inclusive) ORDER BY id) INTO v_lines FROM public.fiscal_adjustment_items WHERE fiscal_adjustment_id=v_adjustment.id;
  v_customer:=jsonb_build_object('name',v_original.customer_name,'tin',v_original.customer_tin,'address',v_original.customer_address,'phone',v_original.customer_phone,'email',v_original.customer_email,'buyer_type',v_original.buyer_type);
  v_doc:=public.create_fiscal_document_draft('fiscal_adjustment',v_adjustment.id::text,v_adjustment.adjustment_type,'fiscal_adjustment_approved','fiscal-adjustment:'||v_adjustment.id::text,v_lines,'[]'::jsonb,v_customer,v_original.currency,v_original.exchange_rate,v_original.hospitality_branch_id,NULL,jsonb_build_object('fiscal_adjustment_id',v_adjustment.id,'original_fiscal_document_id',v_original.id,'reason',v_adjustment.reason,'correction_kind',v_adjustment.correction_kind));
  UPDATE public.fiscal_documents SET original_fiscal_document_id=v_original.id,source_reference=coalesce(v_original.fiscal_document_number,v_original.id::text) WHERE id=v_doc AND status='draft';
  SELECT enabled INTO v_enabled FROM public.efris_configurations WHERE organization_id=v_org;
  UPDATE public.fiscal_adjustments SET approval_status='approved',approved_by=auth.uid(),approved_at=now(),approval_note=nullif(trim(coalesce(p_note,'')),''),adjustment_fiscal_document_id=v_doc,accounting_status='pending',fiscal_status=CASE WHEN coalesce(v_enabled,false) THEN 'pending_submission' ELSE 'not_submitted' END WHERE id=v_adjustment.id;
  IF coalesce(v_enabled,false) THEN PERFORM public.queue_fiscal_document(v_doc); END IF;
  IF v_adjustment.adjustment_type='credit_note' THEN
    INSERT INTO public.product_stock_movements(organization_id,product_id,movement_date,source_type,source_id,quantity_in,quantity_out,unit_cost,note)
    SELECT v_org,ai.product_id,now(),'fiscal_adjustment_return',v_adjustment.id,ai.quantity,0,coalesce(p.cost_price,0),'Fiscal credit-note return '||v_adjustment.id::text FROM public.fiscal_adjustment_items ai JOIN public.products p ON p.id=ai.product_id AND p.organization_id=v_org WHERE ai.fiscal_adjustment_id=v_adjustment.id AND ai.return_to_inventory AND coalesce(p.track_inventory,true);
    SELECT EXISTS(SELECT 1 FROM public.fiscal_adjustment_items ai JOIN public.products p ON p.id=ai.product_id AND p.organization_id=v_org WHERE ai.fiscal_adjustment_id=v_adjustment.id AND ai.return_to_inventory AND coalesce(p.track_inventory,true)) INTO v_returned;
    UPDATE public.fiscal_adjustments SET inventory_status=CASE WHEN v_returned THEN 'posted' ELSE 'not_required' END WHERE id=v_adjustment.id;
  ELSE
    UPDATE public.fiscal_adjustments SET inventory_status='not_required',refund_status='not_required' WHERE id=v_adjustment.id;
  END IF;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,v_doc,auth.uid(),'fiscal_adjustment_approved',jsonb_build_object('fiscal_adjustment_id',v_adjustment.id,'original_fiscal_document_id',v_original.id,'type',v_adjustment.adjustment_type));
  RETURN jsonb_build_object('decision',CASE WHEN coalesce(v_enabled,false) THEN 'queued' ELSE 'not_submitted' END,'fiscal_document_id',v_doc);
END $$;

CREATE OR REPLACE FUNCTION public.retry_efris_submission(p_fiscal_document_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_document public.fiscal_documents%ROWTYPE; v_queue public.fiscal_submission_queue%ROWTYPE;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_submission_retry') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Fiscal submission-retry permission is required.'; END IF;
  SELECT * INTO v_document FROM public.fiscal_documents WHERE id=p_fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_document.id IS NULL OR v_document.status<>'retry_pending' THEN RAISE EXCEPTION 'Only a retry-pending fiscal document is eligible for a manual retry.'; END IF;
  SELECT * INTO v_queue FROM public.fiscal_submission_queue WHERE fiscal_document_id=v_document.id AND organization_id=v_org FOR UPDATE;
  IF v_queue.id IS NULL OR v_queue.status NOT IN ('retry_pending','pending') THEN RAISE EXCEPTION 'This document has no retryable fiscal submission queue item.'; END IF;
  UPDATE public.fiscal_submission_queue SET status='retry_pending',available_at=now(),locked_at=NULL,locked_by=NULL WHERE id=v_queue.id;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,v_document.id,auth.uid(),'manual_submission_retry_requested',jsonb_build_object('queue_id',v_queue.id));
END $$;

CREATE OR REPLACE FUNCTION public.request_efris_document_status_query(p_fiscal_document_id uuid,p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_document public.fiscal_documents%ROWTYPE; v_action uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_reconciliation_manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EFRIS reconciliation permission is required.'; END IF;
  SELECT * INTO v_document FROM public.fiscal_documents WHERE id=p_fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_document.id IS NULL OR v_document.status='draft' THEN RAISE EXCEPTION 'Only a created fiscal document can be queried.'; END IF;
  SELECT id INTO v_action FROM public.efris_management_action_requests WHERE organization_id=v_org AND fiscal_document_id=v_document.id AND action_type='status_query' AND status IN ('requested','processing') ORDER BY requested_at DESC LIMIT 1 FOR UPDATE;
  IF v_action IS NOT NULL THEN RETURN v_action; END IF;
  BEGIN
    INSERT INTO public.efris_management_action_requests(organization_id,fiscal_document_id,action_type,request_note,requested_by) VALUES(v_org,v_document.id,'status_query',nullif(left(trim(coalesce(p_note,'')),1000),''),auth.uid()) RETURNING id INTO v_action;
  EXCEPTION WHEN unique_violation THEN
    SELECT id INTO v_action FROM public.efris_management_action_requests WHERE organization_id=v_org AND fiscal_document_id=v_document.id AND action_type='status_query' AND status IN ('requested','processing') ORDER BY requested_at DESC LIMIT 1;
  END;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,v_document.id,auth.uid(),'provider_status_query_requested',jsonb_build_object('action_request_id',v_action));
  RETURN v_action;
END $$;

CREATE OR REPLACE FUNCTION public.record_efris_exception_investigation(p_fiscal_document_id uuid,p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_reconciliation_manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EFRIS reconciliation permission is required.'; END IF;
  IF nullif(trim(coalesce(p_note,'')),'') IS NULL THEN RAISE EXCEPTION 'Enter an investigation note.'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.fiscal_documents WHERE id=p_fiscal_document_id AND organization_id=v_org AND status IN ('rejected','reconciliation_required','retry_pending')) THEN RAISE EXCEPTION 'An investigation note is allowed only for a fiscal exception in the active organization.'; END IF;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,p_fiscal_document_id,auth.uid(),'management_investigation_note',jsonb_build_object('note',left(trim(p_note),2000)));
END $$;

CREATE OR REPLACE FUNCTION public.schedule_efris_reconciliation_retry(p_reconciliation_case_id uuid,p_provider_confirmation_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_case public.efris_submission_reconciliation_cases%ROWTYPE; v_queue public.fiscal_submission_queue%ROWTYPE;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_reconciliation_manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EFRIS reconciliation permission is required.'; END IF;
  IF nullif(trim(coalesce(p_provider_confirmation_note,'')),'') IS NULL THEN RAISE EXCEPTION 'Record the provider confirmation that this document was not accepted before retrying it.'; END IF;
  SELECT * INTO v_case FROM public.efris_submission_reconciliation_cases WHERE id=p_reconciliation_case_id AND organization_id=v_org AND status='open' FOR UPDATE;
  IF v_case.id IS NULL THEN RAISE EXCEPTION 'Open reconciliation case not found.'; END IF;
  SELECT * INTO v_queue FROM public.fiscal_submission_queue WHERE fiscal_document_id=v_case.fiscal_document_id AND organization_id=v_org FOR UPDATE;
  IF v_queue.id IS NULL THEN RAISE EXCEPTION 'Fiscal submission queue item not found.'; END IF;
  UPDATE public.efris_submission_reconciliation_cases SET status='resolved',resolved_at=now(),resolved_by=auth.uid(),resolution_note=left(trim(p_provider_confirmation_note),2000) WHERE id=v_case.id;
  UPDATE public.fiscal_submission_queue SET status='retry_pending',available_at=now(),locked_at=NULL,locked_by=NULL WHERE id=v_queue.id;
  UPDATE public.fiscal_documents SET status='retry_pending',last_error_code=NULL,last_error_description=NULL WHERE id=v_case.fiscal_document_id;
  INSERT INTO public.fiscal_audit_logs(organization_id,fiscal_document_id,actor_id,action,details) VALUES(v_org,v_case.fiscal_document_id,auth.uid(),'reconciliation_retry_scheduled',jsonb_build_object('case_id',v_case.id,'provider_confirmation_note',left(trim(p_provider_confirmation_note),2000)));
  RETURN v_case.fiscal_document_id;
END $$;

ALTER TABLE public.efris_provider_secrets
  ADD COLUMN IF NOT EXISTS credential_version integer NOT NULL DEFAULT 1 CHECK (credential_version > 0),
  ADD COLUMN IF NOT EXISTS last_rotated_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_rotation_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS rotated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.efris_security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('credential_rotation', 'credential_rotation_due')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS efris_security_events_org_created_idx ON public.efris_security_events(organization_id, created_at DESC);
ALTER TABLE public.efris_security_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_security_events_read ON public.efris_security_events FOR SELECT TO authenticated
  USING (public.has_efris_permission(organization_id, 'efris_credential_manage'));
GRANT SELECT ON public.efris_security_events TO authenticated;
GRANT ALL ON public.efris_security_events TO service_role;

CREATE OR REPLACE FUNCTION public.rotate_efris_provider_secret_references(
  p_credential_secret_ref text DEFAULT NULL,
  p_certificate_secret_ref text DEFAULT NULL,
  p_certificate_expires_at timestamptz DEFAULT NULL,
  p_next_rotation_due_at timestamptz DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_version integer;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_credential_manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EFRIS credential-management permission is required.'; END IF;
  IF nullif(trim(coalesce(p_credential_secret_ref,'')),'') IS NULL AND nullif(trim(coalesce(p_certificate_secret_ref,'')),'') IS NULL THEN RAISE EXCEPTION 'Provide at least one server-side secret reference to rotate.'; END IF;
  IF length(coalesce(p_credential_secret_ref,'')) > 512 OR length(coalesce(p_certificate_secret_ref,'')) > 512 THEN RAISE EXCEPTION 'A secret-store reference cannot exceed 512 characters.'; END IF;
  IF p_next_rotation_due_at IS NOT NULL AND p_next_rotation_due_at <= now() THEN RAISE EXCEPTION 'The next credential rotation date must be in the future.'; END IF;
  INSERT INTO public.efris_provider_secrets(organization_id,credential_secret_ref,certificate_secret_ref,credential_version,last_rotated_at,next_rotation_due_at,rotated_by,updated_by,updated_at)
  VALUES(v_org,nullif(trim(coalesce(p_credential_secret_ref,'')),''),nullif(trim(coalesce(p_certificate_secret_ref,'')),''),1,now(),p_next_rotation_due_at,auth.uid(),auth.uid(),now())
  ON CONFLICT(organization_id) DO UPDATE SET
    credential_secret_ref=coalesce(EXCLUDED.credential_secret_ref,efris_provider_secrets.credential_secret_ref),
    certificate_secret_ref=coalesce(EXCLUDED.certificate_secret_ref,efris_provider_secrets.certificate_secret_ref),
    credential_version=efris_provider_secrets.credential_version+1,
    last_rotated_at=now(), next_rotation_due_at=EXCLUDED.next_rotation_due_at,
    rotated_by=auth.uid(), updated_by=auth.uid(), updated_at=now()
  RETURNING credential_version INTO v_version;
  IF p_certificate_expires_at IS NOT NULL THEN
    UPDATE public.efris_configurations SET certificate_expires_at=p_certificate_expires_at WHERE organization_id=v_org;
  END IF;
  INSERT INTO public.efris_security_events(organization_id,actor_id,event_type,details)
    VALUES(v_org,auth.uid(),'credential_rotation',jsonb_build_object('credential_version',v_version,'certificate_expiry_recorded',p_certificate_expires_at IS NOT NULL,'next_rotation_due_at',p_next_rotation_due_at));
END $$;
REVOKE ALL ON FUNCTION public.rotate_efris_provider_secret_references(text,text,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rotate_efris_provider_secret_references(text,text,timestamptz,timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_efris_credential_monitoring()
RETURNS TABLE(credential_version integer,last_rotated_at timestamptz,next_rotation_due_at timestamptz,certificate_expires_at timestamptz,health_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND coalesce(is_active,true);
  IF v_org IS NULL OR NOT public.has_efris_permission(v_org, 'efris_credential_manage') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='EFRIS credential-management permission is required.'; END IF;
  RETURN QUERY
  SELECT coalesce(s.credential_version, 0),s.last_rotated_at,s.next_rotation_due_at,c.certificate_expires_at,
    CASE WHEN c.certificate_expires_at IS NOT NULL AND c.certificate_expires_at <= now() THEN 'certificate_expired'
         WHEN s.next_rotation_due_at IS NOT NULL AND s.next_rotation_due_at <= now() THEN 'rotation_overdue'
         WHEN c.certificate_expires_at IS NOT NULL AND c.certificate_expires_at <= now()+interval '30 days' THEN 'certificate_expires_soon'
         WHEN s.next_rotation_due_at IS NOT NULL AND s.next_rotation_due_at <= now()+interval '30 days' THEN 'rotation_due_soon'
         WHEN s.organization_id IS NULL THEN 'credential_reference_not_recorded'
         ELSE 'healthy' END
  FROM public.efris_configurations c LEFT JOIN public.efris_provider_secrets s ON s.organization_id=c.organization_id
  WHERE c.organization_id=v_org;
END $$;
REVOKE ALL ON FUNCTION public.get_efris_credential_monitoring() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_efris_credential_monitoring() TO authenticated;

REVOKE ALL ON FUNCTION public.bulk_assign_efris_tax_mapping(uuid[],uuid,boolean),public.approve_fiscal_adjustment(uuid,boolean,text),public.retry_efris_submission(uuid),public.request_efris_document_status_query(uuid,text),public.record_efris_exception_investigation(uuid,text),public.schedule_efris_reconciliation_retry(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_assign_efris_tax_mapping(uuid[],uuid,boolean),public.approve_fiscal_adjustment(uuid,boolean,text),public.retry_efris_submission(uuid),public.request_efris_document_status_query(uuid,text),public.record_efris_exception_investigation(uuid,text),public.schedule_efris_reconciliation_retry(uuid,text) TO authenticated;

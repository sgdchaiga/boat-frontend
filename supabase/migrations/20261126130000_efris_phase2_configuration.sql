-- Phase 2: configuration safeguards for multi-branch EFRIS registrations.

CREATE OR REPLACE FUNCTION public.validate_efris_branch_mapping()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_branch_org uuid;
BEGIN
  IF NEW.hospitality_branch_id IS NOT NULL THEN
    SELECT organization_id INTO v_branch_org FROM public.hospitality_branches WHERE id=NEW.hospitality_branch_id;
    IF v_branch_org IS NULL OR v_branch_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='EFRIS branch mapping must reference a branch in the same organization.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_validate_efris_branch_mapping ON public.efris_branch_mappings;
CREATE TRIGGER trg_validate_efris_branch_mapping BEFORE INSERT OR UPDATE ON public.efris_branch_mappings FOR EACH ROW EXECUTE FUNCTION public.validate_efris_branch_mapping();

CREATE OR REPLACE FUNCTION public.validate_fiscal_document_branch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_branch_org uuid;
BEGIN
  IF NEW.hospitality_branch_id IS NOT NULL THEN
    SELECT organization_id INTO v_branch_org FROM public.hospitality_branches WHERE id=NEW.hospitality_branch_id;
    IF v_branch_org IS NULL OR v_branch_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='Fiscal document branch must belong to the document organization.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_validate_fiscal_document_branch ON public.fiscal_documents;
CREATE TRIGGER trg_validate_fiscal_document_branch BEFORE INSERT OR UPDATE OF organization_id,hospitality_branch_id ON public.fiscal_documents FOR EACH ROW EXECUTE FUNCTION public.validate_fiscal_document_branch();

DROP POLICY IF EXISTS efris_branch_mapping_org_access ON public.efris_branch_mappings;
CREATE POLICY efris_branch_mapping_read ON public.efris_branch_mappings FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_branch_mapping_manage ON public.efris_branch_mappings FOR ALL TO authenticated
  USING (public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_branch_mappings.organization_id AND lower(s.role) IN ('admin','super_admin','manager')))
  WITH CHECK (public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_branch_mappings.organization_id AND lower(s.role) IN ('admin','super_admin','manager')));

CREATE OR REPLACE FUNCTION public.efris_certificate_health(p_organization_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  SELECT CASE WHEN NOT public.is_platform_admin() AND NOT EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=p_organization_id) THEN NULL
  ELSE COALESCE((SELECT jsonb_build_object('expires_at',certificate_expires_at,'days_remaining',CASE WHEN certificate_expires_at IS NULL THEN NULL ELSE floor(extract(epoch FROM (certificate_expires_at-now()))/86400)::int END,'status',CASE WHEN certificate_expires_at IS NULL THEN 'not_recorded' WHEN certificate_expires_at<=now() THEN 'expired' WHEN certificate_expires_at<=now()+interval '30 days' THEN 'expiring' ELSE 'valid' END) FROM public.efris_configurations WHERE organization_id=p_organization_id),jsonb_build_object('status','not_configured')) END;
$$;
REVOKE ALL ON FUNCTION public.efris_certificate_health(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.efris_certificate_health(uuid) TO authenticated;

-- Phase 3: controlled tax, product and reference-data mapping. No URA codes or
-- rates are seeded here: those must arrive from the approved provider/URA feed.

CREATE TABLE IF NOT EXISTS public.efris_reference_data (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_code text NOT NULL,
  environment text NOT NULL CHECK(environment IN ('sandbox','production')),
  reference_type text NOT NULL CHECK(reference_type IN ('commodity','service','unit_of_measure','tax_category','excise_category')),
  code text NOT NULL,
  name text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  source_version text,
  effective_from date,
  effective_to date,
  synchronised_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider_code,environment,reference_type,code,effective_from)
);
ALTER TABLE public.efris_reference_data ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_reference_data_read ON public.efris_reference_data FOR SELECT TO authenticated USING (true);
GRANT SELECT ON public.efris_reference_data TO authenticated;
GRANT ALL ON public.efris_reference_data TO service_role;

CREATE TABLE IF NOT EXISTS public.efris_tax_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  tax_category_code text NOT NULL,
  tax_category_name text,
  vat_rate numeric(7,4) NOT NULL CHECK(vat_rate>=0 AND vat_rate<=100),
  excise_classification text,
  effective_from date NOT NULL DEFAULT current_date,
  effective_to date,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(effective_to IS NULL OR effective_to>=effective_from),
  UNIQUE(organization_id,name,effective_from)
);
CREATE INDEX IF NOT EXISTS efris_tax_mappings_lookup_idx ON public.efris_tax_mappings(organization_id,active,effective_from DESC);
ALTER TABLE public.efris_tax_mappings ENABLE ROW LEVEL SECURITY;
CREATE POLICY efris_tax_mapping_read ON public.efris_tax_mappings FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_tax_mapping_manage ON public.efris_tax_mappings FOR ALL TO authenticated
  USING(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_tax_mappings.organization_id AND lower(s.role) IN ('admin','super_admin','manager')))
  WITH CHECK(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_tax_mappings.organization_id AND lower(s.role) IN ('admin','super_admin','manager')));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.efris_tax_mappings TO authenticated;
GRANT ALL ON public.efris_tax_mappings TO service_role;

ALTER TABLE public.efris_product_mappings ADD COLUMN IF NOT EXISTS tax_mapping_id uuid REFERENCES public.efris_tax_mappings(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS efris_product_mappings_tax_idx ON public.efris_product_mappings(organization_id,tax_mapping_id);

CREATE OR REPLACE FUNCTION public.validate_efris_product_mapping()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_product_org uuid; v_tax_org uuid;
BEGIN
  SELECT organization_id INTO v_product_org FROM public.products WHERE id=NEW.product_id;
  IF v_product_org IS NULL OR v_product_org IS DISTINCT FROM NEW.organization_id THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='EFRIS product mapping must reference a product in the same organization.'; END IF;
  IF NEW.tax_mapping_id IS NOT NULL THEN
    SELECT organization_id INTO v_tax_org FROM public.efris_tax_mappings WHERE id=NEW.tax_mapping_id;
    IF v_tax_org IS NULL OR v_tax_org IS DISTINCT FROM NEW.organization_id THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='EFRIS tax mapping must belong to the same organization.'; END IF;
  END IF;
  IF NEW.registration_status='validated' AND coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Only an approved provider synchronization may mark an EFRIS product mapping validated.'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_validate_efris_product_mapping ON public.efris_product_mappings;
CREATE TRIGGER trg_validate_efris_product_mapping BEFORE INSERT OR UPDATE ON public.efris_product_mappings FOR EACH ROW EXECUTE FUNCTION public.validate_efris_product_mapping();

DROP POLICY IF EXISTS efris_product_mapping_org_access ON public.efris_product_mappings;
CREATE POLICY efris_product_mapping_read ON public.efris_product_mappings FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=(SELECT organization_id FROM public.staff WHERE id=auth.uid()));
CREATE POLICY efris_product_mapping_manage ON public.efris_product_mappings FOR ALL TO authenticated
  USING(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_product_mappings.organization_id AND lower(s.role) IN ('admin','super_admin','manager')))
  WITH CHECK(public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=efris_product_mappings.organization_id AND lower(s.role) IN ('admin','super_admin','manager')));

CREATE OR REPLACE FUNCTION public.bulk_assign_efris_tax_mapping(p_product_ids uuid[],p_tax_mapping_id uuid,p_tax_inclusive boolean DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_tax public.efris_tax_mappings%ROWTYPE; v_count integer;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid() AND COALESCE(is_active,true) AND lower(role) IN ('admin','super_admin','manager');
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Only an organization administrator can bulk-map EFRIS tax treatment.'; END IF;
  SELECT * INTO v_tax FROM public.efris_tax_mappings WHERE id=p_tax_mapping_id AND organization_id=v_org AND active AND effective_from<=current_date AND (effective_to IS NULL OR effective_to>=current_date);
  IF v_tax.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Choose an active effective EFRIS tax mapping.'; END IF;
  INSERT INTO public.efris_product_mappings(organization_id,product_id,tax_mapping_id,tax_category,vat_rate,tax_inclusive,registration_status,validation_message)
  SELECT v_org,p.id,v_tax.id,v_tax.tax_category_code,v_tax.vat_rate,p_tax_inclusive,'unmapped','Commodity/service and unit mappings still required.' FROM public.products p WHERE p.organization_id=v_org AND p.id=ANY(p_product_ids)
  ON CONFLICT(organization_id,product_id) DO UPDATE SET tax_mapping_id=EXCLUDED.tax_mapping_id,tax_category=EXCLUDED.tax_category,vat_rate=EXCLUDED.vat_rate,tax_inclusive=COALESCE(EXCLUDED.tax_inclusive,efris_product_mappings.tax_inclusive),registration_status=CASE WHEN efris_product_mappings.commodity_code IS NOT NULL AND efris_product_mappings.unit_of_measure_code IS NOT NULL THEN 'mapped' ELSE 'unmapped' END,validation_message=CASE WHEN efris_product_mappings.commodity_code IS NOT NULL AND efris_product_mappings.unit_of_measure_code IS NOT NULL THEN NULL ELSE 'Commodity/service and unit mappings still required.' END;
  GET DIAGNOSTICS v_count=ROW_COUNT; RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.bulk_assign_efris_tax_mapping(uuid[],uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_assign_efris_tax_mapping(uuid[],uuid,boolean) TO authenticated;

CREATE OR REPLACE VIEW public.efris_product_mapping_exceptions WITH (security_invoker=true) AS
  SELECT p.organization_id,p.id AS product_id,p.name AS product_name,p.active,m.id AS mapping_id,COALESCE(m.registration_status,'unmapped') AS mapping_status,m.validation_message
  FROM public.products p LEFT JOIN public.efris_product_mappings m ON m.product_id=p.id AND m.organization_id=p.organization_id
  WHERE COALESCE(p.active,true) AND (m.id IS NULL OR m.registration_status NOT IN ('mapped','validated'));
GRANT SELECT ON public.efris_product_mapping_exceptions TO authenticated;

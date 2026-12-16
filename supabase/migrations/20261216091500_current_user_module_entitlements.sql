-- Resolve the signed-in user's organization and its module entitlements in one
-- caller-scoped query. This supports navigation during partial auth hydration.
CREATE OR REPLACE FUNCTION public.current_user_module_entitlements()
RETURNS TABLE (
  organization_id uuid,
  enable_convert boolean,
  enable_business_toolkit boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT o.id, o.enable_convert, o.enable_business_toolkit
  FROM public.staff s
  INNER JOIN public.organizations o ON o.id = s.organization_id
  WHERE s.id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.current_user_module_entitlements() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_module_entitlements() TO authenticated;

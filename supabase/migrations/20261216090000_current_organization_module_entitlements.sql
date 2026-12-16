-- Return only the current caller's two controlled module entitlements.
-- This keeps navigation available if a broader organization profile read is
-- unavailable because of an unrelated RLS or auxiliary-profile failure.
CREATE OR REPLACE FUNCTION public.current_organization_module_entitlements(
  p_organization_id uuid
)
RETURNS TABLE (
  enable_convert boolean,
  enable_business_toolkit boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT o.enable_convert, o.enable_business_toolkit
  FROM public.organizations o
  INNER JOIN public.staff s
    ON s.organization_id = o.id
   AND s.id = auth.uid()
  WHERE o.id = p_organization_id;
$$;

REVOKE ALL ON FUNCTION public.current_organization_module_entitlements(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_organization_module_entitlements(uuid) TO authenticated;

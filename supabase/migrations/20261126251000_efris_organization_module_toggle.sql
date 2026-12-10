-- EFRIS is an optional, super-admin controlled module. It is deliberately
-- disabled by default so existing organizations do not see EFRIS until BOAT
-- has explicitly enabled it for them.
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS enable_efris boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.organizations.enable_efris IS
  'Platform super-admin entitlement for the BOAT EFRIS fiscalisation module. Disabled by default.';

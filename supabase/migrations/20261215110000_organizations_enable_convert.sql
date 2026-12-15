-- BOAT Convert is opt-in per organization and is controlled by platform Super Admins.
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS enable_convert boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.organizations.enable_convert IS
  'When true, organization users can access BOAT Convert. Managed by Platform Super Admin.';

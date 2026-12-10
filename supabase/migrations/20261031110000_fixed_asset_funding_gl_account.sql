-- Store the exact funding account selected from the organisation's Chart of Accounts.
-- Keep funding_source as the historical readable description for existing assets.
ALTER TABLE public.fixed_assets
  ADD COLUMN IF NOT EXISTS funding_gl_account_id uuid REFERENCES public.gl_accounts(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_fixed_assets_funding_gl_account
  ON public.fixed_assets(funding_gl_account_id)
  WHERE funding_gl_account_id IS NOT NULL;

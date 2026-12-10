-- Gateway outcomes are financial evidence. Staff may inspect their own
-- organisation's attempts, but must never be able to create, amend, or mark
-- an attempt successful through the public data API. Edge Functions use the
-- service role and remain the sole writer for gateway initiation and callbacks.

DROP POLICY IF EXISTS "mobile_money_attempts_write_same_org" ON public.mobile_money_attempts;

COMMENT ON TABLE public.mobile_money_attempts IS
  'Gateway-owned audit trail for MTN/Airtel collection attempts. Authenticated users may read same-organisation rows; only trusted service-role Edge Functions may write gateway state.';

NOTIFY pgrst, 'reload schema';

-- Controlled retained-balance carry-forward for VSLA v1.2 cycles.
-- Source-cycle history remains immutable; the destination receives a separately
-- auditable opening balance event for each member.
ALTER TABLE public.vsla_financial_events
  DROP CONSTRAINT IF EXISTS vsla_financial_events_event_type_check;
ALTER TABLE public.vsla_financial_events
  ADD CONSTRAINT vsla_financial_events_event_type_check CHECK (event_type IN (
    'savings_received','loan_disbursed','loan_repayment','fine_received',
    'social_fund_received','social_fund_paid','expense_paid','cash_adjustment',
    'shareout_accrual','shareout_payment','reversal','balance_brought_forward'
  ));

CREATE TABLE IF NOT EXISTS public.vsla_cycle_balance_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  from_cycle_id uuid NOT NULL REFERENCES public.vsla_cycles(id) ON DELETE RESTRICT,
  to_cycle_id uuid NOT NULL REFERENCES public.vsla_cycles(id) ON DELETE RESTRICT,
  member_id uuid NOT NULL REFERENCES public.vsla_members(id) ON DELETE RESTRICT,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  financial_event_id uuid NOT NULL UNIQUE REFERENCES public.vsla_financial_events(id) ON DELETE RESTRICT,
  transferred_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  transferred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (from_cycle_id, to_cycle_id, member_id)
);
ALTER TABLE public.vsla_cycle_balance_transfers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vsla_cycle_balance_transfers_read ON public.vsla_cycle_balance_transfers;
CREATE POLICY vsla_cycle_balance_transfers_read ON public.vsla_cycle_balance_transfers FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR organization_id=public.auth_staff_org_id());
REVOKE ALL ON public.vsla_cycle_balance_transfers FROM authenticated;
GRANT SELECT ON public.vsla_cycle_balance_transfers TO authenticated;

CREATE OR REPLACE FUNCTION public.vsla_v12_carry_forward_balances(
  p_from_cycle_id uuid,
  p_to_cycle_id uuid,
  p_entries jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_to_org uuid; v_entry jsonb; v_member uuid; v_amount numeric; v_available numeric; v_event uuid; v_count integer:=0; v_ref text;
BEGIN
  SELECT organization_id INTO v_org FROM public.vsla_cycles WHERE id=p_from_cycle_id;
  SELECT organization_id INTO v_to_org FROM public.vsla_cycles WHERE id=p_to_cycle_id;
  IF v_org IS NULL OR v_to_org IS NULL OR v_org<>v_to_org OR v_org<>public.auth_staff_org_id() OR p_from_cycle_id=p_to_cycle_id THEN RAISE EXCEPTION 'Choose two different cycles in your organization'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.vsla_workflow_settings WHERE organization_id=v_org AND workflow_version='v1_2') THEN RAISE EXCEPTION 'Balance carry-forward requires the controlled v1.2 ledger'; END IF;
  IF jsonb_typeof(p_entries)<>'array' OR jsonb_array_length(p_entries)=0 THEN RAISE EXCEPTION 'Provide one or more member balances'; END IF;
  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
    v_member := nullif(v_entry->>'member_id','')::uuid; v_amount := round((v_entry->>'amount')::numeric,2);
    IF v_member IS NULL OR v_amount<=0 THEN RAISE EXCEPTION 'Each balance needs a member and positive amount'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.vsla_members WHERE id=v_member AND organization_id=v_org) THEN RAISE EXCEPTION 'Member is not in this VSLA'; END IF;
    IF EXISTS(SELECT 1 FROM public.vsla_cycle_balance_transfers WHERE from_cycle_id=p_from_cycle_id AND to_cycle_id=p_to_cycle_id AND member_id=v_member) THEN RAISE EXCEPTION 'A balance has already been transferred for this member'; END IF;
    SELECT coalesce(sum(CASE WHEN event_type IN ('savings_received','balance_brought_forward') THEN amount WHEN event_type='shareout_payment' THEN -amount ELSE 0 END),0)
      - coalesce((SELECT sum(amount) FROM public.vsla_cycle_balance_transfers WHERE from_cycle_id=p_from_cycle_id AND member_id=v_member),0)
    INTO v_available FROM public.vsla_financial_events WHERE cycle_id=p_from_cycle_id AND member_id=v_member AND status='posted';
    IF v_amount>v_available THEN RAISE EXCEPTION 'Carry-forward exceeds the retained balance for member %', v_member; END IF;
    v_ref := 'CARRY-'||replace(gen_random_uuid()::text,'-','');
    INSERT INTO public.vsla_financial_events(organization_id,cycle_id,member_id,event_type,status,amount,effective_date,reference,idempotency_key,metadata,created_by,posted_at)
    VALUES(v_org,p_to_cycle_id,v_member,'balance_brought_forward','posted',v_amount,current_date,v_ref,gen_random_uuid(),jsonb_build_object('from_cycle_id',p_from_cycle_id,'source','retained_balance_carry_forward'),auth.uid(),now()) RETURNING id INTO v_event;
    INSERT INTO public.vsla_cycle_balance_transfers(organization_id,from_cycle_id,to_cycle_id,member_id,amount,financial_event_id,transferred_by)
    VALUES(v_org,p_from_cycle_id,p_to_cycle_id,v_member,v_amount,v_event,auth.uid());
    v_count:=v_count+1;
  END LOOP;
  RETURN jsonb_build_object('transfers_created',v_count,'from_cycle_id',p_from_cycle_id,'to_cycle_id',p_to_cycle_id);
END $$;
REVOKE ALL ON FUNCTION public.vsla_v12_carry_forward_balances(uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vsla_v12_carry_forward_balances(uuid,uuid,jsonb) TO authenticated;

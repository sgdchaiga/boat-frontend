-- Keep the v1.2 controlled meeting distinct from historical v1.1 meetings.
-- Older groups can legitimately have more than one unfinished historic meeting.

ALTER TABLE public.vsla_meetings
  ADD COLUMN IF NOT EXISTS workflow_version text NOT NULL DEFAULT 'v1_1';

ALTER TABLE public.vsla_meetings
  DROP CONSTRAINT IF EXISTS vsla_meetings_workflow_version_check;
ALTER TABLE public.vsla_meetings
  ADD CONSTRAINT vsla_meetings_workflow_version_check
  CHECK (workflow_version IN ('v1_1','v1_2'));

-- Retain controlled meetings already created before this marker was introduced.
-- If an old deployment allowed more than one unfinished controlled meeting, retain
-- only the latest one as active; the others remain immutable historical records.
UPDATE public.vsla_meetings m
SET workflow_version = 'v1_2'
WHERE m.status <> 'open'
  AND (
    EXISTS (SELECT 1 FROM public.vsla_financial_events e WHERE e.meeting_id = m.id)
    OR EXISTS (SELECT 1 FROM public.vsla_v12_cash_reconciliations r WHERE r.meeting_id = m.id)
    OR EXISTS (SELECT 1 FROM public.vsla_v12_loans l WHERE l.request_meeting_id = m.id)
  );

WITH controlled_open_meetings AS (
  SELECT m.id,
    row_number() OVER (PARTITION BY m.organization_id ORDER BY m.meeting_date DESC, m.created_at DESC, m.id DESC) AS sequence
  FROM public.vsla_meetings m
  WHERE m.status = 'open'
    AND (
      EXISTS (SELECT 1 FROM public.vsla_financial_events e WHERE e.meeting_id = m.id)
      OR EXISTS (SELECT 1 FROM public.vsla_v12_cash_reconciliations r WHERE r.meeting_id = m.id)
      OR EXISTS (SELECT 1 FROM public.vsla_v12_loans l WHERE l.request_meeting_id = m.id)
    )
)
UPDATE public.vsla_meetings m
SET workflow_version = 'v1_2'
FROM controlled_open_meetings c
WHERE c.id = m.id AND c.sequence = 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_vsla_one_open_v12_meeting
  ON public.vsla_meetings (organization_id)
  WHERE status = 'open' AND workflow_version = 'v1_2';

CREATE OR REPLACE FUNCTION public.vsla_v12_open_meeting(p_meeting_date date DEFAULT current_date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_id uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid();
  IF v_org IS NULL OR NOT EXISTS(SELECT 1 FROM public.vsla_workflow_settings WHERE organization_id=v_org AND workflow_version='v1_2') THEN
    RAISE EXCEPTION 'VSLA v1.2 is not enabled for this organization';
  END IF;
  IF NOT public.vsla_v12_actor_has_role(v_org,NULL,ARRAY['chairperson','treasurer','secretary']) THEN
    RAISE EXCEPTION 'Your VSLA role cannot open a meeting';
  END IF;

  SELECT id INTO v_id FROM public.vsla_meetings
  WHERE organization_id=v_org AND status='open' AND workflow_version='v1_2'
  FOR UPDATE;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  BEGIN
    INSERT INTO public.vsla_meetings(organization_id,meeting_date,status,workflow_version)
    VALUES(v_org,coalesce(p_meeting_date,current_date),'open','v1_2')
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    SELECT id INTO v_id FROM public.vsla_meetings
    WHERE organization_id=v_org AND status='open' AND workflow_version='v1_2';
    IF v_id IS NULL THEN RAISE; END IF;
    RETURN v_id;
  END;

  INSERT INTO public.vsla_audit_events(organization_id,actor_id,action,entity,entity_id,after_data)
  VALUES(v_org,auth.uid(),'meeting_opened','vsla_meetings',v_id,jsonb_build_object('meeting_date',coalesce(p_meeting_date,current_date),'workflow_version','v1_2'));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_require_controlled_open_meeting(p_meeting_id uuid)
RETURNS public.vsla_meetings LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_meeting public.vsla_meetings%ROWTYPE;
BEGIN
  SELECT * INTO v_meeting FROM public.vsla_meetings
  WHERE id=p_meeting_id AND status='open' AND workflow_version='v1_2'
  FOR UPDATE;
  IF v_meeting.id IS NULL OR v_meeting.organization_id<>public.auth_staff_org_id() THEN
    RAISE EXCEPTION 'Open v1.2 meeting not found';
  END IF;
  RETURN v_meeting;
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_reconcile_meeting_cash(
  p_meeting_id uuid, p_opening_cash numeric, p_actual_physical_cash numeric
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_meeting public.vsla_meetings%ROWTYPE; v_expected numeric; v_variance numeric; v_allowed numeric:=0; v_id uuid;
  v_savings numeric:=0; v_repayments numeric:=0; v_fines numeric:=0; v_social_in numeric:=0;
  v_loans numeric:=0; v_expenses numeric:=0; v_social_out numeric:=0;
BEGIN
  v_meeting:=public.vsla_v12_require_controlled_open_meeting(p_meeting_id);
  IF NOT EXISTS(SELECT 1 FROM public.vsla_workflow_settings WHERE organization_id=v_meeting.organization_id AND workflow_version='v1_2') THEN RAISE EXCEPTION 'VSLA v1.2 is not enabled for this organization'; END IF;
  IF NOT public.vsla_v12_actor_has_role(v_meeting.organization_id,NULL,ARRAY['chairperson','treasurer','secretary']) THEN RAISE EXCEPTION 'Your VSLA role cannot reconcile cash'; END IF;
  IF coalesce(p_opening_cash,-1)<0 OR coalesce(p_actual_physical_cash,-1)<0 THEN RAISE EXCEPTION 'Cash amounts cannot be negative'; END IF;
  SELECT coalesce(sum(amount) FILTER (WHERE event_type='savings_received'),0),
    coalesce(sum(amount) FILTER (WHERE event_type='loan_repayment'),0),
    coalesce(sum(amount) FILTER (WHERE event_type='fine_received'),0),
    coalesce(sum(amount) FILTER (WHERE event_type='social_fund_received'),0),
    coalesce(sum(amount) FILTER (WHERE event_type='loan_disbursed'),0),
    coalesce(sum(amount) FILTER (WHERE event_type='expense_paid'),0),
    coalesce(sum(amount) FILTER (WHERE event_type='social_fund_paid'),0)
  INTO v_savings,v_repayments,v_fines,v_social_in,v_loans,v_expenses,v_social_out
  FROM public.vsla_financial_events WHERE meeting_id=p_meeting_id AND status='posted';
  SELECT allowed_variance INTO v_allowed FROM public.vsla_cash_reconciliation_controls WHERE organization_id=v_meeting.organization_id;
  v_expected:=p_opening_cash+v_savings+v_repayments+v_fines+v_social_in-v_loans-v_expenses-v_social_out;
  v_variance:=p_actual_physical_cash-v_expected;
  INSERT INTO public.vsla_v12_cash_reconciliations(organization_id,meeting_id,opening_cash,savings_receipts,loan_repayments,fines_receipts,social_fund_receipts,loan_disbursements,expenses_paid,social_fund_paid,expected_closing_cash,actual_physical_cash,variance,status,counted_by)
  VALUES(v_meeting.organization_id,p_meeting_id,p_opening_cash,v_savings,v_repayments,v_fines,v_social_in,v_loans,v_expenses,v_social_out,v_expected,p_actual_physical_cash,v_variance,
    CASE WHEN abs(v_variance)<=coalesce(v_allowed,0) THEN 'reconciled' ELSE 'requires_approval' END,auth.uid())
  ON CONFLICT(meeting_id) DO UPDATE SET opening_cash=EXCLUDED.opening_cash,savings_receipts=EXCLUDED.savings_receipts,loan_repayments=EXCLUDED.loan_repayments,
    fines_receipts=EXCLUDED.fines_receipts,social_fund_receipts=EXCLUDED.social_fund_receipts,loan_disbursements=EXCLUDED.loan_disbursements,
    expenses_paid=EXCLUDED.expenses_paid,social_fund_paid=EXCLUDED.social_fund_paid,expected_closing_cash=EXCLUDED.expected_closing_cash,
    actual_physical_cash=EXCLUDED.actual_physical_cash,variance=EXCLUDED.variance,status=EXCLUDED.status,counted_by=EXCLUDED.counted_by,counted_at=now()
  RETURNING id INTO v_id;
  INSERT INTO public.vsla_audit_events(organization_id,actor_id,action,entity,entity_id,after_data)
  VALUES(v_meeting.organization_id,auth.uid(),'cash_reconciled','vsla_v12_cash_reconciliations',v_id,jsonb_build_object('meeting_id',p_meeting_id,'expected',v_expected,'actual',p_actual_physical_cash,'variance',v_variance));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_set_attendance(p_meeting_id uuid,p_member_id uuid,p_present boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_meeting public.vsla_meetings%ROWTYPE;
BEGIN
  v_meeting:=public.vsla_v12_require_controlled_open_meeting(p_meeting_id);
  IF NOT EXISTS(SELECT 1 FROM public.vsla_members WHERE id=p_member_id AND organization_id=v_meeting.organization_id AND status='active') THEN RAISE EXCEPTION 'Active member not found'; END IF;
  INSERT INTO public.vsla_meeting_attendance(organization_id,meeting_id,member_id,present) VALUES(v_meeting.organization_id,p_meeting_id,p_member_id,p_present)
  ON CONFLICT(meeting_id,member_id) DO UPDATE SET present=EXCLUDED.present;
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_close_meeting(p_meeting_id uuid,p_notes text,p_chair_name text,p_secretary_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_meeting public.vsla_meetings%ROWTYPE; v_members int; v_attendance int; v_present int;
BEGIN
  v_meeting:=public.vsla_v12_require_controlled_open_meeting(p_meeting_id);
  SELECT count(*) INTO v_members FROM public.vsla_members WHERE organization_id=v_meeting.organization_id AND status='active';
  SELECT count(*),count(*) FILTER(WHERE present) INTO v_attendance,v_present FROM public.vsla_meeting_attendance WHERE meeting_id=p_meeting_id;
  IF v_attendance<v_members OR v_present=0 THEN RAISE EXCEPTION 'Record attendance for every active member and confirm at least one attendee'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.vsla_v12_cash_reconciliations WHERE meeting_id=p_meeting_id AND status='reconciled') THEN RAISE EXCEPTION 'Reconcile cash before closing the meeting'; END IF;
  IF EXISTS(SELECT 1 FROM public.vsla_financial_approval_requests r JOIN public.vsla_financial_events e ON e.id=r.event_id WHERE e.meeting_id=p_meeting_id AND r.status='pending') THEN RAISE EXCEPTION 'Resolve pending approvals before closing the meeting'; END IF;
  IF EXISTS(SELECT 1 FROM public.vsla_v12_loans WHERE request_meeting_id=p_meeting_id AND status='approved_pending_payout') THEN RAISE EXCEPTION 'Resolve approved digital loan payouts before closing the meeting'; END IF;
  IF nullif(trim(coalesce(p_notes,'')),'') IS NULL OR nullif(trim(coalesce(p_chair_name,'')),'') IS NULL OR nullif(trim(coalesce(p_secretary_name,'')),'') IS NULL THEN RAISE EXCEPTION 'Meeting notes, chairperson, and secretary confirmations are required'; END IF;
  PERFORM public.vsla_save_structured_minutes(p_meeting_id,p_notes,jsonb_build_array(jsonb_build_object('item','v1.2 guided meeting')), '[]'::jsonb, jsonb_build_array(jsonb_build_object('name',p_chair_name,'confirmed',true),jsonb_build_object('name',p_secretary_name,'confirmed',true)),1,v_present,true);
  UPDATE public.vsla_meetings SET completed_steps=ARRAY['attendance','savings','loans','repayments','cash'],status='closed' WHERE id=p_meeting_id;
  INSERT INTO public.vsla_audit_events(organization_id,actor_id,action,entity,entity_id,after_data) VALUES(v_meeting.organization_id,auth.uid(),'meeting_closed','vsla_meetings',p_meeting_id,jsonb_build_object('attendance',v_present));
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_financial_event_meeting_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_workflow text; v_org uuid;
BEGIN
  IF NEW.meeting_id IS NULL THEN RETURN NEW; END IF;
  SELECT workflow_version,organization_id INTO v_workflow,v_org FROM public.vsla_meetings WHERE id=NEW.meeting_id;
  IF v_workflow IS DISTINCT FROM 'v1_2' OR v_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'Controlled financial events must reference a v1.2 meeting in the same organization';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_vsla_v12_financial_event_meeting_guard ON public.vsla_financial_events;
CREATE TRIGGER trg_vsla_v12_financial_event_meeting_guard
BEFORE INSERT OR UPDATE OF meeting_id,organization_id ON public.vsla_financial_events
FOR EACH ROW EXECUTE FUNCTION public.vsla_v12_financial_event_meeting_guard();

REVOKE ALL ON FUNCTION public.vsla_v12_require_controlled_open_meeting(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vsla_v12_open_meeting(date),public.vsla_v12_reconcile_meeting_cash(uuid,numeric,numeric),public.vsla_v12_set_attendance(uuid,uuid,boolean),public.vsla_v12_close_meeting(uuid,text,text,text) TO authenticated;

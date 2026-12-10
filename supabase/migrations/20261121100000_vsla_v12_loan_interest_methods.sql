-- VSLA v1.2 loan terms: each group selects one standard interest basis and
-- may apply a capped additional interest period after a loan term expires.

ALTER TABLE public.vsla_v12_group_configuration
  ADD COLUMN IF NOT EXISTS interest_calculation_method text NOT NULL DEFAULT 'flat',
  ADD COLUMN IF NOT EXISTS extra_interest_months integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extra_interest_rate_percent numeric(9,4) NOT NULL DEFAULT 0;
ALTER TABLE public.vsla_v12_group_configuration DROP CONSTRAINT IF EXISTS vsla_v12_group_configuration_interest_calculation_method_check;
ALTER TABLE public.vsla_v12_group_configuration ADD CONSTRAINT vsla_v12_group_configuration_interest_calculation_method_check CHECK (interest_calculation_method IN ('flat','declining'));
ALTER TABLE public.vsla_v12_group_configuration DROP CONSTRAINT IF EXISTS vsla_v12_group_configuration_extra_interest_months_check;
ALTER TABLE public.vsla_v12_group_configuration ADD CONSTRAINT vsla_v12_group_configuration_extra_interest_months_check CHECK (extra_interest_months BETWEEN 0 AND 120);
ALTER TABLE public.vsla_v12_group_configuration DROP CONSTRAINT IF EXISTS vsla_v12_group_configuration_extra_interest_rate_percent_check;
ALTER TABLE public.vsla_v12_group_configuration ADD CONSTRAINT vsla_v12_group_configuration_extra_interest_rate_percent_check CHECK (extra_interest_rate_percent >= 0 AND extra_interest_rate_percent <= 100);

ALTER TABLE public.vsla_v12_loans
  ADD COLUMN IF NOT EXISTS interest_calculation_method text NOT NULL DEFAULT 'flat',
  ADD COLUMN IF NOT EXISTS term_ends_on date,
  ADD COLUMN IF NOT EXISTS extra_interest_months integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extra_interest_rate_percent numeric(9,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extra_interest_applied_months integer NOT NULL DEFAULT 0;
ALTER TABLE public.vsla_v12_loans DROP CONSTRAINT IF EXISTS vsla_v12_loans_interest_calculation_method_check;
ALTER TABLE public.vsla_v12_loans ADD CONSTRAINT vsla_v12_loans_interest_calculation_method_check CHECK (interest_calculation_method IN ('flat','declining'));
ALTER TABLE public.vsla_v12_loans DROP CONSTRAINT IF EXISTS vsla_v12_loans_extra_interest_months_check;
ALTER TABLE public.vsla_v12_loans ADD CONSTRAINT vsla_v12_loans_extra_interest_months_check CHECK (extra_interest_months BETWEEN 0 AND 120 AND extra_interest_applied_months BETWEEN 0 AND extra_interest_months);
ALTER TABLE public.vsla_v12_loans DROP CONSTRAINT IF EXISTS vsla_v12_loans_extra_interest_rate_percent_check;
ALTER TABLE public.vsla_v12_loans ADD CONSTRAINT vsla_v12_loans_extra_interest_rate_percent_check CHECK (extra_interest_rate_percent >= 0 AND extra_interest_rate_percent <= 100);

CREATE OR REPLACE FUNCTION public.vsla_v12_calculate_loan_total(p_principal numeric,p_rate numeric,p_duration integer,p_method text)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE v_period_rate numeric; v_payment numeric;
BEGIN
  IF p_principal<=0 OR p_rate<0 OR p_duration<=0 OR p_method NOT IN ('flat','declining') THEN RAISE EXCEPTION 'Loan calculation inputs are invalid'; END IF;
  IF p_method='flat' OR p_rate=0 THEN RETURN round(p_principal + (p_principal*p_rate/100*p_duration),2); END IF;
  v_period_rate:=p_rate/100;
  v_payment:=p_principal*v_period_rate*power(1+v_period_rate,p_duration)/(power(1+v_period_rate,p_duration)-1);
  RETURN round(v_payment*p_duration,2);
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_stamp_loan_term()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.status='disbursed' AND OLD.status IS DISTINCT FROM 'disbursed' AND NEW.term_ends_on IS NULL THEN
    NEW.term_ends_on:=current_date + make_interval(months => NEW.duration_meetings);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vsla_v12_stamp_loan_term ON public.vsla_v12_loans;
CREATE TRIGGER trg_vsla_v12_stamp_loan_term BEFORE UPDATE OF status ON public.vsla_v12_loans FOR EACH ROW EXECUTE FUNCTION public.vsla_v12_stamp_loan_term();

CREATE OR REPLACE FUNCTION public.vsla_v12_create_loan_request(p_meeting_id uuid,p_member_id uuid,p_principal numeric,p_interest_rate numeric,p_duration integer,p_idempotency_key uuid,p_channel text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_cycle uuid; v_loan uuid; v_event uuid; v_request uuid; v_total numeric; v_ref text; v_method text:='flat'; v_extra_months integer:=0; v_extra_rate numeric:=0;
BEGIN
  SELECT organization_id,cycle_id INTO v_org,v_cycle FROM public.vsla_meetings WHERE id=p_meeting_id AND status='open' FOR UPDATE;
  IF v_org IS NULL OR v_org<>public.auth_staff_org_id() THEN RAISE EXCEPTION 'Open meeting not found'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.vsla_workflow_settings WHERE organization_id=v_org AND workflow_version='v1_2') THEN RAISE EXCEPTION 'VSLA v1.2 is not enabled for this organization'; END IF;
  IF p_channel NOT IN ('cash','mobile_money') OR p_principal<=0 OR p_interest_rate<0 OR p_duration<=0 THEN RAISE EXCEPTION 'Loan amount, interest rate, term, and channel must be valid'; END IF;
  IF p_channel='mobile_money' AND NOT EXISTS(SELECT 1 FROM public.boat_pay_provider_connections WHERE provider_code='flutterwave' AND enabled AND 'vsla'=ANY(module_codes)) THEN RAISE EXCEPTION 'Enable an approved BOAT Pay mobile-money provider before requesting a digital loan'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.vsla_members WHERE id=p_member_id AND organization_id=v_org AND status='active') THEN RAISE EXCEPTION 'Active member not found'; END IF;
  SELECT interest_calculation_method,extra_interest_months,extra_interest_rate_percent INTO v_method,v_extra_months,v_extra_rate FROM public.vsla_v12_group_configuration WHERE organization_id=v_org;
  SELECT id INTO v_event FROM public.vsla_financial_events WHERE organization_id=v_org AND idempotency_key=p_idempotency_key;
  IF v_event IS NOT NULL THEN RETURN (SELECT jsonb_build_object('event_id',v_event,'loan_id',metadata->>'loan_id') FROM public.vsla_financial_events WHERE id=v_event); END IF;
  v_total:=public.vsla_v12_calculate_loan_total(p_principal,p_interest_rate,p_duration,coalesce(v_method,'flat')); v_ref:='V12-LOAN-'||replace(p_idempotency_key::text,'-','');
  INSERT INTO public.vsla_v12_loans(organization_id,cycle_id,member_id,request_meeting_id,principal_amount,interest_rate_percent,interest_calculation_method,duration_meetings,total_due,outstanding_balance,extra_interest_months,extra_interest_rate_percent,disbursement_channel,created_by)
  VALUES(v_org,v_cycle,p_member_id,p_meeting_id,p_principal,p_interest_rate,coalesce(v_method,'flat'),p_duration,v_total,v_total,coalesce(v_extra_months,0),coalesce(v_extra_rate,0),p_channel,auth.uid()) RETURNING id INTO v_loan;
  INSERT INTO public.vsla_financial_events(organization_id,cycle_id,member_id,meeting_id,event_type,status,amount,effective_date,reference,idempotency_key,metadata,created_by)
  VALUES(v_org,v_cycle,p_member_id,p_meeting_id,'loan_disbursed','draft',p_principal,current_date,v_ref,p_idempotency_key,jsonb_build_object('loan_id',v_loan,'disbursement_channel',p_channel,'interest_calculation_method',coalesce(v_method,'flat')),auth.uid()) RETURNING id INTO v_event;
  UPDATE public.vsla_v12_loans SET disbursement_event_id=v_event,status='pending_approval' WHERE id=v_loan;
  v_request:=public.vsla_v12_submit_financial_draft(v_event);
  RETURN jsonb_build_object('loan_id',v_loan,'event_id',v_event,'approval_request_id',v_request);
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_request_loan(p_meeting_id uuid,p_member_id uuid,p_principal numeric,p_interest_rate numeric,p_duration integer,p_idempotency_key uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$ SELECT public.vsla_v12_create_loan_request(p_meeting_id,p_member_id,p_principal,p_interest_rate,p_duration,p_idempotency_key,'cash') $$;
CREATE OR REPLACE FUNCTION public.vsla_v12_request_digital_loan(p_meeting_id uuid,p_member_id uuid,p_principal numeric,p_interest_rate numeric,p_duration integer,p_idempotency_key uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$ SELECT public.vsla_v12_create_loan_request(p_meeting_id,p_member_id,p_principal,p_interest_rate,p_duration,p_idempotency_key,'mobile_money') $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_apply_overdue_loan_interest(p_loan_id uuid,p_meeting_id uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE l public.vsla_v12_loans%ROWTYPE; v_due_months integer:=0; v_new_months integer:=0; v_charge numeric:=0;
BEGIN
  SELECT * INTO l FROM public.vsla_v12_loans WHERE id=p_loan_id FOR UPDATE;
  IF l.status<>'disbursed' OR l.term_ends_on IS NULL OR l.extra_interest_months=0 OR l.extra_interest_rate_percent=0 OR current_date<=l.term_ends_on THEN RETURN 0; END IF;
  v_due_months:=least(l.extra_interest_months,greatest(0,(extract(year FROM age(current_date,l.term_ends_on))::int*12)+extract(month FROM age(current_date,l.term_ends_on))::int));
  v_new_months:=v_due_months-l.extra_interest_applied_months;
  IF v_new_months<=0 THEN RETURN 0; END IF;
  v_charge:=round((CASE WHEN l.interest_calculation_method='flat' THEN l.principal_amount ELSE l.outstanding_balance END)*l.extra_interest_rate_percent/100*v_new_months,2);
  UPDATE public.vsla_v12_loans SET outstanding_balance=outstanding_balance+v_charge,total_due=total_due+v_charge,extra_interest_applied_months=v_due_months WHERE id=l.id;
  INSERT INTO public.vsla_audit_events(organization_id,actor_id,action,entity,entity_id,before_data,after_data,reason)
  VALUES(l.organization_id,auth.uid(),'loan_overdue_interest_accrued','vsla_v12_loans',l.id,jsonb_build_object('outstanding_balance',l.outstanding_balance,'applied_months',l.extra_interest_applied_months),jsonb_build_object('charge',v_charge,'applied_months',v_due_months,'meeting_id',p_meeting_id),'Configured post-term interest');
  RETURN v_charge;
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_receive_loan_repayment(p_meeting_id uuid,p_loan_id uuid,p_amount numeric,p_idempotency_key uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE m public.vsla_meetings%ROWTYPE; l public.vsla_v12_loans%ROWTYPE; v_id uuid; v_ref text; v_balance numeric; v_overdue_interest numeric:=0;
BEGIN
  SELECT * INTO m FROM public.vsla_meetings WHERE id=p_meeting_id AND status='open' FOR UPDATE; SELECT * INTO l FROM public.vsla_v12_loans WHERE id=p_loan_id FOR UPDATE;
  IF m.id IS NULL OR l.id IS NULL OR m.organization_id<>l.organization_id OR m.organization_id<>public.auth_staff_org_id() THEN RAISE EXCEPTION 'Open meeting or loan not found'; END IF;
  IF l.status<>'disbursed' OR p_amount<=0 THEN RAISE EXCEPTION 'Repayment must be positive for a disbursed loan'; END IF;
  v_overdue_interest:=public.vsla_v12_apply_overdue_loan_interest(l.id,m.id); SELECT * INTO l FROM public.vsla_v12_loans WHERE id=l.id FOR UPDATE;
  IF p_amount>l.outstanding_balance THEN RAISE EXCEPTION 'Repayment cannot exceed the outstanding balance'; END IF;
  SELECT id INTO v_id FROM public.vsla_financial_events WHERE organization_id=m.organization_id AND idempotency_key=p_idempotency_key; IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  v_balance:=l.outstanding_balance-p_amount; v_ref:='V12-REPAY-'||replace(p_idempotency_key::text,'-','');
  INSERT INTO public.vsla_financial_events(organization_id,cycle_id,member_id,meeting_id,event_type,status,amount,effective_date,reference,idempotency_key,metadata,created_by,posted_at)
  VALUES(m.organization_id,l.cycle_id,l.member_id,m.id,'loan_repayment','posted',p_amount,current_date,v_ref,p_idempotency_key,jsonb_build_object('loan_id',l.id,'balance_after',v_balance,'overdue_interest_accrued',v_overdue_interest),auth.uid(),now()) RETURNING id INTO v_id;
  UPDATE public.vsla_v12_loans SET outstanding_balance=v_balance,status=CASE WHEN v_balance=0 THEN 'closed' ELSE status END WHERE id=l.id; RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_update_configuration(p_share_value numeric,p_max_shares integer,p_interest_rate numeric,p_loan_term integer,p_allowed_variance numeric,p_meeting_schedule text DEFAULT NULL,p_interest_method text DEFAULT 'flat',p_extra_interest_months integer DEFAULT 0,p_extra_interest_rate numeric DEFAULT 0)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid;
BEGIN
 SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid();
 IF v_org IS NULL OR NOT EXISTS(SELECT 1 FROM public.vsla_workflow_settings WHERE organization_id=v_org AND workflow_version='v1_2') THEN RAISE EXCEPTION 'VSLA v1.2 is not enabled for this organization'; END IF;
 IF NOT public.vsla_v12_actor_has_role(v_org,NULL,ARRAY['chairperson','treasurer','secretary']) THEN RAISE EXCEPTION 'Your VSLA role cannot change group configuration'; END IF;
 IF p_share_value<=0 OR p_max_shares<=0 OR p_interest_rate<0 OR p_loan_term<=0 OR p_allowed_variance<0 OR p_interest_method NOT IN ('flat','declining') OR p_extra_interest_months NOT BETWEEN 0 AND 120 OR p_extra_interest_rate<0 OR p_extra_interest_rate>100 THEN RAISE EXCEPTION 'Configuration values are invalid'; END IF;
 INSERT INTO public.vsla_settings(organization_id,share_value,max_shares_per_meeting) VALUES(v_org,p_share_value,p_max_shares) ON CONFLICT(organization_id) DO UPDATE SET share_value=EXCLUDED.share_value,max_shares_per_meeting=EXCLUDED.max_shares_per_meeting;
 INSERT INTO public.vsla_cash_reconciliation_controls(organization_id,allowed_variance,updated_by) VALUES(v_org,p_allowed_variance,auth.uid()) ON CONFLICT(organization_id) DO UPDATE SET allowed_variance=EXCLUDED.allowed_variance,updated_by=EXCLUDED.updated_by,updated_at=now();
 INSERT INTO public.vsla_v12_group_configuration(organization_id,default_interest_rate,default_loan_term_meetings,meeting_schedule,interest_calculation_method,extra_interest_months,extra_interest_rate_percent,updated_by) VALUES(v_org,p_interest_rate,p_loan_term,nullif(trim(coalesce(p_meeting_schedule,'')),''),p_interest_method,p_extra_interest_months,p_extra_interest_rate,auth.uid()) ON CONFLICT(organization_id) DO UPDATE SET default_interest_rate=EXCLUDED.default_interest_rate,default_loan_term_meetings=EXCLUDED.default_loan_term_meetings,meeting_schedule=EXCLUDED.meeting_schedule,interest_calculation_method=EXCLUDED.interest_calculation_method,extra_interest_months=EXCLUDED.extra_interest_months,extra_interest_rate_percent=EXCLUDED.extra_interest_rate_percent,updated_by=EXCLUDED.updated_by,updated_at=now();
END $$;

DROP FUNCTION IF EXISTS public.vsla_v12_update_configuration(numeric,integer,numeric,integer,numeric,text);

REVOKE ALL ON FUNCTION public.vsla_v12_calculate_loan_total(numeric,numeric,integer,text),public.vsla_v12_create_loan_request(uuid,uuid,numeric,numeric,integer,uuid,text),public.vsla_v12_apply_overdue_loan_interest(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vsla_v12_request_loan(uuid,uuid,numeric,numeric,integer,uuid),public.vsla_v12_request_digital_loan(uuid,uuid,numeric,numeric,integer,uuid),public.vsla_v12_receive_loan_repayment(uuid,uuid,numeric,uuid),public.vsla_v12_update_configuration(numeric,integer,numeric,integer,numeric,text,text,integer,numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vsla_v12_request_loan(uuid,uuid,numeric,numeric,integer,uuid),public.vsla_v12_request_digital_loan(uuid,uuid,numeric,numeric,integer,uuid),public.vsla_v12_receive_loan_repayment(uuid,uuid,numeric,uuid),public.vsla_v12_update_configuration(numeric,integer,numeric,integer,numeric,text,text,integer,numeric) TO authenticated;

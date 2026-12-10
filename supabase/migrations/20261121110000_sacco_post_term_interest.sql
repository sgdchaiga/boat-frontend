-- SACCO loan interest lifecycle: normal contractual term, capped post-term rate, then no further interest.
ALTER TABLE public.sacco_loan_products
  ADD COLUMN IF NOT EXISTS post_term_interest_months integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS post_term_interest_rate numeric NOT NULL DEFAULT 0;

ALTER TABLE public.sacco_loan_products DROP CONSTRAINT IF EXISTS sacco_loan_products_post_term_interest_months_check;
ALTER TABLE public.sacco_loan_products ADD CONSTRAINT sacco_loan_products_post_term_interest_months_check CHECK (post_term_interest_months BETWEEN 0 AND 120);
ALTER TABLE public.sacco_loan_products DROP CONSTRAINT IF EXISTS sacco_loan_products_post_term_interest_rate_check;
ALTER TABLE public.sacco_loan_products ADD CONSTRAINT sacco_loan_products_post_term_interest_rate_check CHECK (post_term_interest_rate >= 0 AND post_term_interest_rate <= 1000);

ALTER TABLE public.sacco_loans
  ADD COLUMN IF NOT EXISTS post_term_interest_months integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS post_term_interest_rate numeric NOT NULL DEFAULT 0;

ALTER TABLE public.sacco_loans DROP CONSTRAINT IF EXISTS sacco_loans_post_term_interest_months_check;
ALTER TABLE public.sacco_loans ADD CONSTRAINT sacco_loans_post_term_interest_months_check CHECK (post_term_interest_months BETWEEN 0 AND 120);
ALTER TABLE public.sacco_loans DROP CONSTRAINT IF EXISTS sacco_loans_post_term_interest_rate_check;
ALTER TABLE public.sacco_loans ADD CONSTRAINT sacco_loans_post_term_interest_rate_check CHECK (post_term_interest_rate >= 0 AND post_term_interest_rate <= 1000);

COMMENT ON COLUMN public.sacco_loan_products.post_term_interest_months IS 'Capped number of months that post-term interest may accrue after normal term expiry.';
COMMENT ON COLUMN public.sacco_loans.post_term_interest_rate IS 'Post-term annual interest rate stamped from the loan product; no interest accrues after its capped period.';

-- The end-of-day engine is the accounting source of truth. It uses the rate
-- applicable on the processing date and deliberately writes zero interest once
-- both periods have expired (the accrual row remains for a complete audit trail).
CREATE OR REPLACE FUNCTION public.accrue_sacco_loan_interest_and_penalties(p_as_at date DEFAULT current_date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_staff public.staff%ROWTYPE; v_loan record; v_interest numeric; v_penalty numeric; v_late integer; v_count integer:=0; v_penalty_count integer:=0; v_normal_end date; v_post_end date; v_rate numeric;
BEGIN
  SELECT * INTO v_staff FROM public.staff WHERE id=auth.uid();
  IF NOT FOUND OR lower(coalesce(v_staff.role,'')) NOT IN('accountant','manager','admin','super_admin') THEN RAISE EXCEPTION 'Only authorized finance staff can run loan accruals'; END IF;
  FOR v_loan IN SELECT l.*,coalesce(p.arrears_penalty_rate,0) penalty_rate,coalesce(p.penalty_grace_days,0) grace_days,coalesce(p.interest_day_count_basis,365) basis FROM public.sacco_loans l LEFT JOIN public.sacco_loan_products p ON p.name=l.loan_type AND p.organization_id=l.organization_id WHERE l.organization_id=v_staff.organization_id AND l.status IN('disbursed','defaulted') FOR UPDATE OF l LOOP
    v_normal_end := (coalesce(v_loan.disbursement_date,p_as_at) + make_interval(months => greatest(0,coalesce(v_loan.term_months,0))))::date;
    v_post_end := (v_normal_end + make_interval(months => greatest(0,coalesce(v_loan.post_term_interest_months,0))))::date;
    v_rate := CASE WHEN p_as_at < v_normal_end THEN v_loan.interest_rate WHEN p_as_at < v_post_end THEN v_loan.post_term_interest_rate ELSE 0 END;
    v_late:=greatest(0,p_as_at-coalesce(v_loan.last_payment_date,v_loan.disbursement_date,p_as_at));
    v_interest:=round(v_loan.balance*coalesce(v_rate,0)/100/v_loan.basis,2);
    v_penalty:=CASE WHEN v_late>v_loan.grace_days THEN round(v_loan.balance*v_loan.penalty_rate/100,2) ELSE 0 END;
    INSERT INTO public.sacco_loan_daily_accruals(organization_id,loan_id,accrual_date,interest_amount,penalty_amount,days_in_arrears,created_by) VALUES(v_loan.organization_id,v_loan.id,p_as_at,v_interest,v_penalty,v_late,auth.uid()) ON CONFLICT(loan_id,accrual_date) DO NOTHING;
    IF FOUND THEN v_count:=v_count+1; IF v_penalty>0 THEN v_penalty_count:=v_penalty_count+1; END IF; END IF;
  END LOOP;
  RETURN jsonb_build_object('loan_accruals_created',v_count,'penalty_accruals_created',v_penalty_count);
END $$;

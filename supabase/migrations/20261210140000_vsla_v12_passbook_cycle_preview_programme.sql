-- VSLA v1.2: explainable cycle transition previews and member-owned passbook data.
CREATE OR REPLACE FUNCTION public.vsla_v12_preview_carry_forward(p_from_cycle_id uuid,p_to_cycle_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid; v_to_org uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.vsla_cycles WHERE id=p_from_cycle_id;
  SELECT organization_id INTO v_to_org FROM public.vsla_cycles WHERE id=p_to_cycle_id;
  IF v_org IS NULL OR v_to_org IS NULL OR v_org<>v_to_org OR v_org<>public.auth_staff_org_id() OR p_from_cycle_id=p_to_cycle_id THEN RAISE EXCEPTION 'Choose two different cycles in your organization'; END IF;
  RETURN jsonb_build_object('from_cycle_id',p_from_cycle_id,'to_cycle_id',p_to_cycle_id,'members',coalesce((
    SELECT jsonb_agg(jsonb_build_object('member_id',x.id,'member_name',x.full_name,'member_number',x.member_number,'savings_received',x.savings,'opening_balance',x.opening,'shareout_paid',x.shareout,'already_transferred',x.transferred,'eligible_balance',greatest(0,x.savings+x.opening-x.shareout-x.transferred),'reason',format('Posted savings %s + opening balance %s − share-out paid %s − already carried %s',x.savings,x.opening,x.shareout,x.transferred)) ORDER BY x.full_name)
    FROM (
      SELECT m.id,m.full_name,m.member_number,
        coalesce(sum(e.amount) FILTER(WHERE e.event_type='savings_received' AND e.status='posted'),0) savings,
        coalesce(sum(e.amount) FILTER(WHERE e.event_type='balance_brought_forward' AND e.status='posted'),0) opening,
        coalesce(sum(e.amount) FILTER(WHERE e.event_type='shareout_payment' AND e.status='posted'),0) shareout,
        coalesce((SELECT sum(t.amount) FROM public.vsla_cycle_balance_transfers t WHERE t.from_cycle_id=p_from_cycle_id AND t.member_id=m.id),0) transferred
      FROM public.vsla_members m LEFT JOIN public.vsla_financial_events e ON e.member_id=m.id AND e.cycle_id=p_from_cycle_id
      WHERE m.organization_id=v_org AND m.status='active' GROUP BY m.id,m.full_name,m.member_number
    ) x
  ),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_my_passbook()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_member uuid; v_org uuid;
BEGIN
  SELECT vsla_member_id,organization_id INTO v_member,v_org FROM public.vsla_member_app_users WHERE auth_user_id=auth.uid() AND status IN('active','invited') LIMIT 1;
  IF v_member IS NULL THEN RAISE EXCEPTION 'VSLA member access is required'; END IF;
  RETURN jsonb_build_object(
    'member_id',v_member,
    'summary',jsonb_build_object('shares_value',coalesce((SELECT sum(amount) FROM public.vsla_financial_events WHERE organization_id=v_org AND member_id=v_member AND status='posted' AND event_type IN('savings_received','balance_brought_forward')),0),'social_fund_contributions',coalesce((SELECT sum(amount) FROM public.vsla_financial_events WHERE organization_id=v_org AND member_id=v_member AND status='posted' AND event_type='social_fund_received'),0)),
    'active_loans',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'principal',principal_amount,'total_due',total_due,'outstanding',outstanding_balance,'status',status,'disbursed_at',disbursed_at)) FROM public.vsla_v12_loans WHERE organization_id=v_org AND member_id=v_member AND status='disbursed'),'[]'::jsonb),
    'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'date',effective_date,'type',event_type,'amount',amount,'reference',reference,'cycle_id',cycle_id,'metadata',metadata) ORDER BY effective_date DESC,created_at DESC) FROM public.vsla_financial_events WHERE organization_id=v_org AND member_id=v_member AND status='posted' AND event_type IN('savings_received','balance_brought_forward','social_fund_received','loan_disbursed','loan_repayment','fine_received')),'[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.vsla_v12_preview_carry_forward(uuid,uuid),public.vsla_v12_my_passbook() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vsla_v12_preview_carry_forward(uuid,uuid),public.vsla_v12_my_passbook() TO authenticated;

-- Aggregate-only lender portfolio. Scores are an explainable readiness indicator,
-- not a lending decision and never expose a member or a transaction.
CREATE OR REPLACE FUNCTION public.vsla_v12_lender_portfolio()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_groups jsonb;
BEGIN
  v_groups:=coalesce(public.vsla_v12_institutional_overview()->'groups','[]'::jsonb);
  RETURN jsonb_build_object('groups',coalesce((SELECT jsonb_agg(jsonb_build_object('organization_id',g.organization_id,'group_name',g.group_name,'active_cycle',g.active_cycle,'active_members',g.active_members,'posted_savings',g.posted_savings,'outstanding_loans',g.outstanding_loans,'unresolved_payment_exceptions',g.unresolved_payment_exceptions,'credit_readiness_score',(CASE WHEN g.posted_savings>0 THEN 45 ELSE 0 END)+(CASE WHEN g.active_members>=5 THEN 25 ELSE 0 END)+(CASE WHEN g.unresolved_payment_exceptions=0 THEN 30 ELSE 0 END),'score_explanation','45 points: posted savings exist; 25 points: at least five active members; 30 points: no unresolved payment exceptions. Advisory only.')) FROM jsonb_to_recordset(v_groups) AS g(organization_id uuid,group_name text,active_cycle text,active_members integer,posted_savings numeric,outstanding_loans numeric,unresolved_payment_exceptions integer)),'[]'::jsonb),'privacy','Consent-gated aggregate portfolio only. This readiness indicator is advisory and is not a credit decision.');
END $$;
REVOKE ALL ON FUNCTION public.vsla_v12_lender_portfolio() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vsla_v12_lender_portfolio() TO authenticated;

-- VSLA v1.2: configurable constitution, member notification preferences, and
-- safe replay of attendance captured on the designated offline meeting device.
CREATE TABLE IF NOT EXISTS public.vsla_v12_group_constitutions (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  quorum_percent numeric(5,2) NOT NULL DEFAULT 66.67 CHECK(quorum_percent>0 AND quorum_percent<=100),
  loan_limit_multiple numeric(8,2) NOT NULL DEFAULT 3 CHECK(loan_limit_multiple>0),
  fine_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  social_fund_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  reminder_preferences jsonb NOT NULL DEFAULT '{"receipt":false,"meeting":false,"loan_due":false}'::jsonb,
  updated_by uuid REFERENCES public.staff(id) ON DELETE SET NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vsla_v12_group_constitutions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vsla_v12_group_constitutions_read ON public.vsla_v12_group_constitutions;
CREATE POLICY vsla_v12_group_constitutions_read ON public.vsla_v12_group_constitutions FOR SELECT TO authenticated USING(public.is_platform_admin() OR organization_id=public.auth_staff_org_id());
REVOKE ALL ON public.vsla_v12_group_constitutions FROM authenticated;
GRANT SELECT ON public.vsla_v12_group_constitutions TO authenticated;

CREATE OR REPLACE FUNCTION public.vsla_v12_save_constitution(p_quorum_percent numeric,p_loan_limit_multiple numeric,p_fine_rules jsonb,p_social_fund_rules jsonb,p_reminder_preferences jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid;
BEGIN
 SELECT organization_id INTO v_org FROM public.staff WHERE id=auth.uid();
 IF v_org IS NULL OR NOT EXISTS(SELECT 1 FROM public.vsla_workflow_settings WHERE organization_id=v_org AND workflow_version='v1_2') THEN RAISE EXCEPTION 'VSLA v1.2 is not enabled'; END IF;
 IF p_quorum_percent<=0 OR p_quorum_percent>100 OR p_loan_limit_multiple<=0 OR jsonb_typeof(coalesce(p_fine_rules,'[]'::jsonb))<>'array' OR jsonb_typeof(coalesce(p_social_fund_rules,'{}'::jsonb))<>'object' OR jsonb_typeof(coalesce(p_reminder_preferences,'{}'::jsonb))<>'object' THEN RAISE EXCEPTION 'Constitution rules are invalid'; END IF;
 INSERT INTO public.vsla_v12_group_constitutions(organization_id,quorum_percent,loan_limit_multiple,fine_rules,social_fund_rules,reminder_preferences,updated_by)
 VALUES(v_org,p_quorum_percent,p_loan_limit_multiple,coalesce(p_fine_rules,'[]'::jsonb),coalesce(p_social_fund_rules,'{}'::jsonb),coalesce(p_reminder_preferences,'{}'::jsonb),auth.uid())
 ON CONFLICT(organization_id) DO UPDATE SET quorum_percent=EXCLUDED.quorum_percent,loan_limit_multiple=EXCLUDED.loan_limit_multiple,fine_rules=EXCLUDED.fine_rules,social_fund_rules=EXCLUDED.social_fund_rules,reminder_preferences=EXCLUDED.reminder_preferences,updated_by=EXCLUDED.updated_by,updated_at=now();
END $$;

CREATE OR REPLACE FUNCTION public.vsla_v12_sync_offline_attendance(p_device_id uuid,p_meeting_id uuid,p_member_id uuid,p_present boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_org uuid;
BEGIN
 IF NOT public.vsla_v12_is_offline_device_designated(p_device_id) THEN RAISE EXCEPTION 'This device is not designated for VSLA offline sync'; END IF;
 SELECT organization_id INTO v_org FROM public.vsla_meetings WHERE id=p_meeting_id AND status='open';
 IF v_org IS NULL OR v_org<>public.auth_staff_org_id() OR NOT EXISTS(SELECT 1 FROM public.vsla_members WHERE id=p_member_id AND organization_id=v_org AND status='active') THEN RAISE EXCEPTION 'Open meeting or active member not found'; END IF;
 PERFORM public.vsla_v12_set_attendance(p_meeting_id,p_member_id,p_present);
END $$;
REVOKE ALL ON FUNCTION public.vsla_v12_save_constitution(numeric,numeric,jsonb,jsonb,jsonb),public.vsla_v12_sync_offline_attendance(uuid,uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vsla_v12_save_constitution(numeric,numeric,jsonb,jsonb,jsonb),public.vsla_v12_sync_offline_attendance(uuid,uuid,uuid,boolean) TO authenticated;

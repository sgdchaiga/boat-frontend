-- Accounts Production workflow foundation: external/imported statement projects stay separate from source books.
CREATE TABLE IF NOT EXISTS public.accounts_production_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  toolkit_project_id uuid REFERENCES public.toolkit_projects(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  reporting_framework text NOT NULL DEFAULT 'management_accounts',
  reporting_period_start date NOT NULL,
  reporting_period_end date NOT NULL,
  company_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  trial_balance_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'preparation' CHECK (status IN ('preparation','review','approved','finalised','rejected')),
  prepared_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  prepared_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  finalised_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  finalised_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reporting_period_end >= reporting_period_start),
  CHECK ((status NOT IN ('approved','finalised')) OR reviewed_by IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS public.accounts_production_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.accounts_production_projects(id) ON DELETE CASCADE,
  reference text NOT NULL,
  description text NOT NULL,
  debit numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  account_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','reviewed','approved','rejected')),
  prepared_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE TABLE IF NOT EXISTS public.accounts_production_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.accounts_production_projects(id) ON DELETE CASCADE,
  schedule_type text NOT NULL,
  title text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  statement_reference text,
  prepared_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  reviewed_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.accounts_production_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.accounts_production_projects(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('created','adjustment_added','submitted_for_review','approved','finalised','rejected','exported')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_accounts_production_projects_org ON public.accounts_production_projects (organization_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_accounts_production_adjustments_project ON public.accounts_production_adjustments (project_id, status);
CREATE INDEX IF NOT EXISTS idx_accounts_production_schedules_project ON public.accounts_production_schedules (project_id, schedule_type);
ALTER TABLE public.accounts_production_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts_production_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts_production_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts_production_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS accounts_production_projects_org ON public.accounts_production_projects;
DROP POLICY IF EXISTS accounts_production_adjustments_org ON public.accounts_production_adjustments;
DROP POLICY IF EXISTS accounts_production_schedules_org ON public.accounts_production_schedules;
DROP POLICY IF EXISTS accounts_production_events_org ON public.accounts_production_events;
DROP POLICY IF EXISTS accounts_production_events_insert_org ON public.accounts_production_events;
CREATE POLICY accounts_production_projects_org ON public.accounts_production_projects FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=accounts_production_projects.organization_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=accounts_production_projects.organization_id));
CREATE POLICY accounts_production_adjustments_org ON public.accounts_production_adjustments FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.accounts_production_projects p JOIN public.staff s ON s.organization_id=p.organization_id WHERE p.id=accounts_production_adjustments.project_id AND s.id=auth.uid())) WITH CHECK (EXISTS (SELECT 1 FROM public.accounts_production_projects p JOIN public.staff s ON s.organization_id=p.organization_id WHERE p.id=accounts_production_adjustments.project_id AND s.id=auth.uid()));
CREATE POLICY accounts_production_schedules_org ON public.accounts_production_schedules FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.accounts_production_projects p JOIN public.staff s ON s.organization_id=p.organization_id WHERE p.id=accounts_production_schedules.project_id AND s.id=auth.uid())) WITH CHECK (EXISTS (SELECT 1 FROM public.accounts_production_projects p JOIN public.staff s ON s.organization_id=p.organization_id WHERE p.id=accounts_production_schedules.project_id AND s.id=auth.uid()));
CREATE POLICY accounts_production_events_org ON public.accounts_production_events FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.accounts_production_projects p JOIN public.staff s ON s.organization_id=p.organization_id WHERE p.id=accounts_production_events.project_id AND s.id=auth.uid()));
CREATE POLICY accounts_production_events_insert_org ON public.accounts_production_events FOR INSERT TO authenticated WITH CHECK (actor_id=auth.uid() AND EXISTS (SELECT 1 FROM public.accounts_production_projects p JOIN public.staff s ON s.organization_id=p.organization_id WHERE p.id=accounts_production_events.project_id AND s.id=auth.uid()));
CREATE OR REPLACE FUNCTION public.review_accounts_production_project(p_project_id uuid, p_approve boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE org_id uuid;
BEGIN
  SELECT organization_id INTO org_id FROM public.accounts_production_projects WHERE id=p_project_id AND status IN ('preparation','review');
  IF org_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id=auth.uid() AND s.organization_id=org_id AND s.role IN ('admin','super_admin','manager','accountant')) THEN RAISE EXCEPTION 'You do not have permission to review this accounts production project'; END IF;
  UPDATE public.accounts_production_projects SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, reviewed_by=auth.uid(), reviewed_at=now(), updated_at=now() WHERE id=p_project_id AND prepared_by IS DISTINCT FROM auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Project is unavailable or cannot be self-reviewed'; END IF;
  INSERT INTO public.accounts_production_events(project_id,event_type,actor_id) VALUES(p_project_id,CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,auth.uid());
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounts_production_projects, public.accounts_production_adjustments, public.accounts_production_schedules TO authenticated;
GRANT SELECT, INSERT ON public.accounts_production_events TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_accounts_production_project(uuid,boolean) TO authenticated;

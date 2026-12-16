-- Business Toolkit Phase 1: common project/workspace identity and an immutable audit trail.
-- This deliberately does not replace accounting-practice clients, documents or reconciliation tables.

CREATE TABLE IF NOT EXISTS public.toolkit_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  created_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS public.toolkit_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.toolkit_workspaces(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  client_reference text,
  engagement_reference text,
  reporting_period_start date,
  reporting_period_end date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'completed', 'archived')),
  created_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reporting_period_end IS NULL OR reporting_period_start IS NULL OR reporting_period_end >= reporting_period_start)
);

CREATE INDEX IF NOT EXISTS idx_toolkit_workspaces_org ON public.toolkit_workspaces (organization_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_toolkit_projects_org ON public.toolkit_projects (organization_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.toolkit_project_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.toolkit_projects(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('created', 'updated', 'status_changed', 'tool_opened')),
  event_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_toolkit_project_events_project ON public.toolkit_project_events (project_id, created_at DESC);

ALTER TABLE public.toolkit_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.toolkit_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.toolkit_project_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS toolkit_workspaces_same_org ON public.toolkit_workspaces;
DROP POLICY IF EXISTS toolkit_projects_same_org ON public.toolkit_projects;
DROP POLICY IF EXISTS toolkit_project_events_same_org ON public.toolkit_project_events;
DROP POLICY IF EXISTS toolkit_project_events_insert_same_org ON public.toolkit_project_events;

CREATE POLICY toolkit_workspaces_same_org ON public.toolkit_workspaces FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_workspaces.organization_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_workspaces.organization_id));
CREATE POLICY toolkit_projects_same_org ON public.toolkit_projects FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_projects.organization_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_projects.organization_id));
CREATE POLICY toolkit_project_events_same_org ON public.toolkit_project_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_project_events.organization_id));
CREATE POLICY toolkit_project_events_insert_same_org ON public.toolkit_project_events FOR INSERT TO authenticated
  WITH CHECK (actor_id = auth.uid() AND EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_project_events.organization_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.toolkit_workspaces, public.toolkit_projects TO authenticated;
GRANT SELECT, INSERT ON public.toolkit_project_events TO authenticated;

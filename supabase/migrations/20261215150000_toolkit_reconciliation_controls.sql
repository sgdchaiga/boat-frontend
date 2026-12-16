-- Business Toolkit Phase 2: dataset-agnostic reconciliation sessions, reusable rules,
-- reviewed matches and independent approval controls. No financial adjustment is posted here.

CREATE TABLE IF NOT EXISTS public.toolkit_reconciliation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS public.toolkit_reconciliation_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES public.toolkit_workspaces(id) ON DELETE SET NULL,
  project_id uuid REFERENCES public.toolkit_projects(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'posted', 'rejected')),
  prepared_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  prepared_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  approved_at timestamptz,
  adjustment_status text NOT NULL DEFAULT 'not_requested' CHECK (adjustment_status IN ('not_requested', 'requested', 'approved_for_posting', 'posted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status <> 'approved' AND status <> 'posted') OR approved_by IS NOT NULL),
  CHECK (status <> 'posted' OR adjustment_status = 'posted')
);

CREATE TABLE IF NOT EXISTS public.toolkit_reconciliation_datasets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.toolkit_reconciliation_sessions(id) ON DELETE CASCADE,
  side text NOT NULL CHECK (side IN ('left', 'right')),
  source_name text NOT NULL,
  source_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  immutable_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, side)
);

CREATE TABLE IF NOT EXISTS public.toolkit_reconciliation_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.toolkit_reconciliation_sessions(id) ON DELETE CASCADE,
  relationship text NOT NULL CHECK (relationship IN ('one_to_one', 'one_to_many', 'many_to_one', 'many_to_many', 'manual')),
  confidence numeric(5,2) NOT NULL CHECK (confidence >= 0 AND confidence <= 100),
  explanation text NOT NULL,
  review_status text NOT NULL DEFAULT 'suggested' CHECK (review_status IN ('suggested', 'accepted', 'rejected')),
  reviewed_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.toolkit_reconciliation_match_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id uuid NOT NULL REFERENCES public.toolkit_reconciliation_matches(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.toolkit_reconciliation_sessions(id) ON DELETE CASCADE,
  side text NOT NULL CHECK (side IN ('left', 'right')),
  record_key text NOT NULL CHECK (length(trim(record_key)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, side, record_key)
);

CREATE TABLE IF NOT EXISTS public.toolkit_reconciliation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.toolkit_reconciliation_sessions(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('created', 'rule_applied', 'match_reviewed', 'submitted', 'approved', 'rejected', 'adjustment_requested', 'posted')),
  event_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_toolkit_reconciliation_rules_org ON public.toolkit_reconciliation_rules (organization_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_toolkit_reconciliation_sessions_org ON public.toolkit_reconciliation_sessions (organization_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_toolkit_reconciliation_matches_session ON public.toolkit_reconciliation_matches (session_id, review_status);
CREATE INDEX IF NOT EXISTS idx_toolkit_reconciliation_members_match ON public.toolkit_reconciliation_match_members (match_id);

ALTER TABLE public.toolkit_reconciliation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.toolkit_reconciliation_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.toolkit_reconciliation_datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.toolkit_reconciliation_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.toolkit_reconciliation_match_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.toolkit_reconciliation_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS toolkit_reconciliation_rules_same_org ON public.toolkit_reconciliation_rules;
DROP POLICY IF EXISTS toolkit_reconciliation_sessions_same_org ON public.toolkit_reconciliation_sessions;
DROP POLICY IF EXISTS toolkit_reconciliation_datasets_same_org ON public.toolkit_reconciliation_datasets;
DROP POLICY IF EXISTS toolkit_reconciliation_matches_same_org ON public.toolkit_reconciliation_matches;
DROP POLICY IF EXISTS toolkit_reconciliation_members_same_org ON public.toolkit_reconciliation_match_members;
DROP POLICY IF EXISTS toolkit_reconciliation_events_same_org ON public.toolkit_reconciliation_events;
DROP POLICY IF EXISTS toolkit_reconciliation_events_insert_same_org ON public.toolkit_reconciliation_events;

CREATE POLICY toolkit_reconciliation_rules_same_org ON public.toolkit_reconciliation_rules FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_reconciliation_rules.organization_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_reconciliation_rules.organization_id));
CREATE POLICY toolkit_reconciliation_sessions_same_org ON public.toolkit_reconciliation_sessions FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_reconciliation_sessions.organization_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_reconciliation_sessions.organization_id));
CREATE POLICY toolkit_reconciliation_datasets_same_org ON public.toolkit_reconciliation_datasets FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.toolkit_reconciliation_sessions r JOIN public.staff s ON s.organization_id = r.organization_id WHERE r.id = toolkit_reconciliation_datasets.session_id AND s.id = auth.uid())) WITH CHECK (EXISTS (SELECT 1 FROM public.toolkit_reconciliation_sessions r JOIN public.staff s ON s.organization_id = r.organization_id WHERE r.id = toolkit_reconciliation_datasets.session_id AND s.id = auth.uid()));
CREATE POLICY toolkit_reconciliation_matches_same_org ON public.toolkit_reconciliation_matches FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.toolkit_reconciliation_sessions r JOIN public.staff s ON s.organization_id = r.organization_id WHERE r.id = toolkit_reconciliation_matches.session_id AND s.id = auth.uid())) WITH CHECK (EXISTS (SELECT 1 FROM public.toolkit_reconciliation_sessions r JOIN public.staff s ON s.organization_id = r.organization_id WHERE r.id = toolkit_reconciliation_matches.session_id AND s.id = auth.uid()));
CREATE POLICY toolkit_reconciliation_members_same_org ON public.toolkit_reconciliation_match_members FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.toolkit_reconciliation_sessions r JOIN public.staff s ON s.organization_id = r.organization_id WHERE r.id = toolkit_reconciliation_match_members.session_id AND s.id = auth.uid())) WITH CHECK (EXISTS (SELECT 1 FROM public.toolkit_reconciliation_sessions r JOIN public.staff s ON s.organization_id = r.organization_id WHERE r.id = toolkit_reconciliation_match_members.session_id AND s.id = auth.uid()));
CREATE POLICY toolkit_reconciliation_events_same_org ON public.toolkit_reconciliation_events FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.toolkit_reconciliation_sessions r JOIN public.staff s ON s.organization_id = r.organization_id WHERE r.id = toolkit_reconciliation_events.session_id AND s.id = auth.uid()));
CREATE POLICY toolkit_reconciliation_events_insert_same_org ON public.toolkit_reconciliation_events FOR INSERT TO authenticated WITH CHECK (actor_id = auth.uid() AND EXISTS (SELECT 1 FROM public.toolkit_reconciliation_sessions r JOIN public.staff s ON s.organization_id = r.organization_id WHERE r.id = toolkit_reconciliation_events.session_id AND s.id = auth.uid()));

CREATE OR REPLACE FUNCTION public.approve_toolkit_reconciliation_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE session_org uuid;
BEGIN
  SELECT organization_id INTO session_org FROM public.toolkit_reconciliation_sessions WHERE id = p_session_id AND status = 'in_review';
  IF session_org IS NULL OR NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = session_org AND s.role IN ('admin', 'super_admin', 'manager', 'accountant')) THEN RAISE EXCEPTION 'You do not have permission to approve this reconciliation session'; END IF;
  UPDATE public.toolkit_reconciliation_sessions SET status = 'approved', approved_by = auth.uid(), approved_at = now(), updated_at = now() WHERE id = p_session_id AND prepared_by IS DISTINCT FROM auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'The preparer cannot approve their own reconciliation session'; END IF;
  INSERT INTO public.toolkit_reconciliation_events(session_id, event_type, actor_id) VALUES (p_session_id, 'approved', auth.uid());
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.toolkit_reconciliation_rules, public.toolkit_reconciliation_sessions, public.toolkit_reconciliation_datasets, public.toolkit_reconciliation_matches, public.toolkit_reconciliation_match_members TO authenticated;
GRANT SELECT, INSERT ON public.toolkit_reconciliation_events TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_toolkit_reconciliation_session(uuid) TO authenticated;

-- Business Toolkit Phase 7: configurable organization entitlement and metered usage.
-- Existing BOAT module flags remain authoritative until the account model consumes this flag.

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS enable_business_toolkit boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.organizations.enable_business_toolkit IS
  'Platform-controlled entitlement for the BOAT Business Toolkit workspace.';

CREATE TABLE IF NOT EXISTS public.toolkit_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  tool_key text NOT NULL CHECK (length(trim(tool_key)) BETWEEN 1 AND 100),
  event_type text NOT NULL CHECK (event_type IN ('opened', 'conversion_started', 'ocr_started', 'dataset_imported', 'reconciliation_run', 'report_exported', 'ai_request')),
  quantity numeric(18,4) NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_toolkit_usage_events_org_tool_time
  ON public.toolkit_usage_events (organization_id, tool_key, created_at DESC);

ALTER TABLE public.toolkit_usage_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS toolkit_usage_events_same_org ON public.toolkit_usage_events;
DROP POLICY IF EXISTS toolkit_usage_events_insert_same_org ON public.toolkit_usage_events;

CREATE POLICY toolkit_usage_events_same_org ON public.toolkit_usage_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_usage_events.organization_id));

CREATE POLICY toolkit_usage_events_insert_same_org ON public.toolkit_usage_events FOR INSERT TO authenticated
  WITH CHECK (
    (actor_id IS NULL OR actor_id = auth.uid())
    AND EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = toolkit_usage_events.organization_id)
  );

GRANT SELECT, INSERT ON public.toolkit_usage_events TO authenticated;

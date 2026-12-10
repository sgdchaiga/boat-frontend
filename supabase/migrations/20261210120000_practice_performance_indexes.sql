-- Keep the customer-facing Practice registers responsive as firms add clients and history.
-- These indexes match the organization/client filters and newest-first ordering used by the UI.
CREATE INDEX IF NOT EXISTS idx_practice_engagements_org_created
  ON public.practice_engagements (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_practice_documents_org_created
  ON public.practice_documents (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_practice_tasks_org_created
  ON public.practice_tasks (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_practice_invoices_org_created
  ON public.practice_invoices (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_practice_reconciliation_client_source_date
  ON public.practice_reconciliation_lines (client_id, source_file, line_date DESC);

# BOAT Business Toolkit — Gap Assessment and Delivery Plan

**Assessment date:** 15 December 2026  
**Scope:** BOAT frontend, shared libraries, Supabase migrations and desktop capabilities present in this repository.  
**Decision:** Build the Business Toolkit as a shared workspace that composes existing BOAT capabilities. Do not create competing accounting, reconciliation, EFRIS, document-storage, budgeting or financial-modelling modules.

## Executive summary

BOAT already has useful foundations for five of the six flagship tools:

| Flagship tool | Classification | Reusable foundation | Main gap |
|---|---|---|---|
| BOAT Convert | Partially implemented | `BoatConvertPage`, PDF tools/extraction panels, desktop conversion bridge, reviewed-import controls | OCR, generic conversion matrix, job queue, reusable document lineage |
| BOAT DataClean | Requires new development | `xlsx`, statement mapping/import helpers, chart import, bulk-import patterns | Dataset workspace, transformations, recipes, versioning, undo/redo |
| BOAT Reconcile | Requires enhancement | Bank/cash/mobile/wallet reconciliation, collaborative and practice matching | Dataset-agnostic engine, match relationships, confidence/explanations and rules |
| BOAT Financial Analyst | Partially implemented | Financial-model engine, budget variance, cash-flow, SACCO ratios, charts | Common ratio/lineage engine and standalone imported-data workflow |
| BOAT Accounts Production | Requires enhancement | Trial balance, income statement, balance sheet, cash flow, close workspace and exports | External TB mapping, statement project, notes/schedules, review/finalisation |
| BOAT Report Builder | Requires new development | Existing report pages and CSV/PDF/DOCX export utilities | Template/designer, narrative review, multi-source report projects |

The highest-value first release is **Phase 1: Workspace + Convert/DataClean foundations**, followed by a generalized reconciliation engine. This enables the requested standalone workflow without touching posted source records.

## Existing capability inventory

### Navigation, access and platform controls

- `src/App.tsx` already lazy-loads BOAT Convert, financial modelling, accounting, reconciliation, reporting and accounting-practice workspaces.
- `src/lib/moduleAccess.ts` supplies business-type eligibility, subscription read-only behaviour and organization feature flags. `convert`, `reconciliation`, `budget`, `reports`, `accounting`, EFRIS and other modules are already gated.
- `organizations.enable_convert` was added in `20261215110000_organizations_enable_convert.sql`; this is the correct pattern for future toolkit entitlements.
- Supabase/PostgreSQL is the cloud store and Electron/SQLite is the existing desktop direction. The toolkit must keep those deployment modes aligned.

### Documents and conversion

- `src/components/tools/BoatConvertPage.tsx` provides Word/Excel-to-PDF conversion, PDF-to-Excel/Word entry points, local conversion history and a PDF utilities panel.
- `PdfExtractionPanel`, `PdfToolsPanel`, `ConvertFinancialImportPanel`, `financialExtraction.ts`, `pdfExtraction.ts` and `statementImportMapping.ts` are reusable extraction, review and mapping foundations.
- Browser-side `pdfjs-dist`, `pdf-lib` and `xlsx` are already installed; PDF merging/splitting/compression/rearrangement and spreadsheet import/export should build on them where supported.
- `20261215130000_convert_financial_import_audit.sql` creates reviewed financial import batches, preserves source fingerprint/metadata/snapshot, requires independent approval, and posts only after approval. This is a sound financial-control pattern to retain.
- The current PDF statement parser explicitly returns review warnings instead of guessing uncertain fields. This conforms to the “never silently invent data” requirement.

### Reconciliation and accounting controls

- `BankReconciliationPage.tsx` and `bankReconciliation.ts` provide statement import, exact amount/date matching, manual matching, reconciliation runs and a one-use constraint on matched statement/ledger items.
- Migrations `20260614120000_bank_reconciliation.sql`, `20260614130000_unified_cash_float_reconciliation.sql` and `20260614140000_reconciliation_runs.sql` support bank, cash, float, vault, mobile-money and wallet contexts.
- `collaborativeReconciliation.ts`, `practiceMatching.ts`, and the accounting-practice reconciliation tables provide additional matching/review patterns.
- Accounting pages include journals, GL, trial balance, income statement, balance sheet, cash flow, budgeting, variance reporting and financial close. Journal and cashbook flows already include approvals and audit trails.
- EFRIS functionality is mature enough to be integrated as a source/output; it must not be duplicated.

### Modelling, analysis and reports

- `FinancialModellingStudio.tsx`, `financialModellingEngine.ts`, scenarios, valuation, tax, workbook, PDF, presentation and version-history modules are a strong base for BOAT Forecast.
- `BudgetingPage.tsx`, `BudgetVarianceReportPage.tsx`, `budgetActuals.ts` and `budgetVarianceReport.ts` provide budget and actual analysis.
- Sector-specific calculation assets already exist for SACCO performance ratios, manufacturing statements/costing, hotel assessments and school budgeting.
- Existing report pages and `accountingReportExport.ts`, `pdfGenerator.ts`, `docx`, `jspdf`, `jspdf-autotable` are reusable export/rendering components. They are report outputs, not yet a configurable report-builder product.

### Practice, projects and document management

- The accounting-practice workspace has clients, engagements, documents, tasks, reconciliation lines/runs, stock takes, quality, delivery controls, activity and client portals.
- `20260701110000_accounting_practice.sql` includes `practice_clients`, `practice_engagements`, `practice_documents`, `practice_tasks` and organization-scoped RLS.
- `20260328000000_source_documents_attachments.sql` provides a source-document bucket and attachments on accounting flows.
- These structures should inform the common workspace but are specific to accounting-practice tenants. The generic toolkit project model should link to them rather than repurpose them as universal records.

## Feature gap assessment

| Area | Status | Required change |
|---|---|---|
| Central Toolkit dashboard | Requires new development | Add a single workspace/dashboard, search, favourites, recents, projects, queues and quick actions; surface existing tools through adapters/routes. |
| Convert conversion matrix | Requires enhancement | Complete PDF↔Office directions, images/scans to searchable PDF, preview/correction, batch jobs and warning/result records. OCR is not presently implemented. |
| PDF utilities | Partially implemented | Consolidate into typed jobs with capability checks. Permanent redaction and password protection require explicit implementation and test coverage. |
| DataClean | Requires new development | New versioned dataset service with import, profile, transformation pipeline, preview, undo/redo, saved recipes and accounting transforms. |
| Reconcile | Requires enhancement | Generalize current two-source bank engine to normalized datasets and configurable field mapping; retain existing source-specific pages as adapters. |
| Accounts Production | Requires enhancement | Build a statement-project layer over existing statements/close and support imported trial balances, account mapping, schedules, notes, validation and approval. |
| Financial Analyst | Requires enhancement | Consolidate formulas in a deterministic ratio engine; attach inputs, formula and assumptions to every output; distinguish calculated results from generated narrative. |
| Report Builder | Requires new development | Add templates, content blocks, source bindings, editable commentary and Word/Excel/PDF generation over existing exporters. |
| Audit / Verify | Requires new development | Reuse practice engagement/task/document controls, but add generic working papers, evidence, rules, exceptions and sampling. No fraud classification automation. |
| Forecast / tax / tasks / forms / assistant | Requires enhancement or new development | Forecast extends existing modelling; tax uses effective-dated rule packs and existing EFRIS; generic tasks/forms/assistant require shared services. |
| Documents | Requires enhancement | Extend existing attachment/practice-vault patterns with generic projects, categories, versioning, permissions, retention and comparison. |

## Target shared architecture

```text
Source documents / BOAT records / imported files
                  |
                  v
  Toolkit project + immutable source/version records
                  |
  +---------------+----------------+------------------+
  |                |                |                  |
Convert/OCR   DataClean        Reconcile          Analyse/Forecast
  |                |                |                  |
  +----------------+----------------+------------------+
                  |
                  v
      Statements / Audit / Reports / Approved posting
```

The React layer should orchestrate typed services only. Put extraction, transformation, matching, calculation, rule evaluation, export, job state and audit recording behind reusable interfaces. Large operations run as processing jobs; their UI must remain responsive and resumable.

### Proposed shared entities (new only where no equivalent exists)

- `toolkit_workspaces`, `toolkit_projects`, `toolkit_project_members`
- `toolkit_sources`, `toolkit_documents`, `toolkit_document_versions`
- `toolkit_datasets`, `toolkit_dataset_versions`, `toolkit_transformations`, `toolkit_transformation_runs`, `toolkit_recipes`
- `toolkit_processing_jobs`, `toolkit_usage_events`
- `toolkit_account_mappings`
- `toolkit_reconciliation_sessions`, `toolkit_reconciliation_datasets`, `toolkit_reconciliation_matches`, `toolkit_reconciliation_rules`

Do **not** introduce duplicate equivalents of `practice_clients`, `practice_engagements`, existing documents, bank-reconciliation matches, budgets, financial models, EFRIS records or journal audit logs. Use link/adaptor fields and source references instead.

Every new table must include organization isolation, owner/actor timestamps, RLS policies, audit events and source lineage. Financial quantities use `numeric` with documented rounding; never JavaScript floating-point values as authoritative persisted calculations.

## Phased implementation plan

### Phase 0 — approved design baseline

1. Add architecture decision records for project identity, source lineage, financial precision, processing jobs and entitlements.
2. Confirm the existing migration chain against a fresh database and record any mismatches in generated `database.types.ts`.
3. Define the shared service contracts and non-destructive source-to-output lineage rules.
4. Add the January 2026 Creekside Farm statement only as anonymized test data, then implement row-by-row extraction assertions (200 transactions and supplied balances/variance).

### Phase 1 — toolkit workspace, Convert and DataClean

1. Deliver the central card dashboard and a feature-entitlement category for Business Toolkit.
2. Move convert operations into a typed processing-job interface; retain the current `boat_convert` route as an entry point.
3. Introduce immutable dataset versions and a client-side/worker transformation engine with preview, undo/redo and recipe replay.
4. Start with CSV/XLSX/PDF-extraction input, cleaning, column operations, filters, joins and account mapping. Preserve originals.

### Phase 2 — Universal Reconcile and Verify foundation

1. Wrap current bank/cash/mobile/wallet reconciliation sources as adapters to a normalized matching model.
2. Implement exact reference/amount/date and approximate-description strategies with date/amount tolerances and confidence explanations.
3. Enforce relationship cardinality and approval before any suggested adjustment is posted.
4. Add duplicate/reference/sequence/reversal checks as reviewable exceptions, not fraud assertions.

### Phase 3 — Financial Analyst and Manager calculators

1. Extract a deterministic ratio/formula engine shared with budgeting and modelling. **Delivered for the initial toolkit ratio set.**
2. Add imported-dataset/TB analysis, formula/source/assumption drill-down and sector adapters. **Formula/source drill-down and SACCO, hotel, school and manufacturing sector adapters delivered; imported-dataset binding remains next.**
3. Add calculator registry, saved scenarios and printable/exportable results. **Initial loan-repayment, break-even and markup/margin calculators delivered; saved scenarios and the remaining calculator catalogue remain next.**

### Phase 4 — Accounts Production and Report Builder

1. Add trial-balance mapping, statement projects, adjustments, schedules, validations and workflow states. **Initial import, mapping, draft statement totals and balance-equation validation delivered; versioned schedules, adjustments and workflow states remain next.**
2. Add framework templates under version control with an explicit professional-review disclaimer.
3. Build source-bound report templates, editable generated commentary and existing PDF/DOCX/XLSX exporters. **Editable templates and PDF/DOCX/XLSX/print exports delivered; source-data bindings and review workflows remain next.**

### Phase 5–7 — assurance, intelligence and commercialization

1. Audit engagement/work-paper/evidence/sampling services, reusing practice client and document controls where appropriate. **Initial generic audit finding register and sector programme selection delivered; persistent engagements, evidence attachments, sampling and sign-off workflows remain next.**
2. DocScan, Forecast extensions, tax rule packs/calendars, tasks, forms and document governance. **Review-first DocScan, Tax & Compliance, Tasks and Forms foundations delivered; controlled OCR, durable records, reminders, submissions and document governance remain next.**
3. Optional provider-abstracted AI assistant with explicit consent, data controls, cost limits and clear source/calculation/generated-content labels. **Safety/consent boundary delivered with no external provider configured; provider abstraction and controls remain next.**
4. Configurable toolkit entitlements, resource-metering and firm/corporate collaboration. **Organization-level entitlement and organization-isolated usage-event schema delivered. Account-model hydration and administrator UI are intentionally staged next, so the new default flag does not unexpectedly hide the existing Toolkit routes.**

## Mandatory controls and regression gates

- Preserve every original source and never automatically alter or post it.
- Require independent approval for financial import/reconciliation adjustments; reuse the Convert and journal approval patterns.
- Enforce organization/client access at database level with RLS, not only by UI navigation.
- Validate MIME, extension, size and content signatures before document processing; never execute embedded macros/scripts.
- Test conversion/extraction row-level accuracy, replayable transformations, match uniqueness/cardinality, calculation traceability, RLS isolation, approvals, job recovery and desktop/offline behaviour.
- Do not claim IFRS/IPSAS/statutory compliance or automatically submit tax returns without versioned rules, professional review and explicit authorization.

## Impact and implementation notes

- Existing workflows remain route-compatible; the toolkit dashboard links into them until adapters are ready.
- Existing `enable_convert` demonstrates a narrow entitlement. Add a toolkit entitlement without making established modules unavailable to current tenants.
- `pdfjs-dist` extraction is text-layer based. Scanned-PDF OCR requires a local/controlled worker strategy before promising searchable PDFs.
- Current match logic returns pairs only. It must not be reused unmodified for one-to-many/many-to-many matching because its uniqueness assumptions are intentionally one-to-one.
- The existing financial-model and budget engines should be refactored behind shared formula contracts incrementally, with regression tests before replacing any UI calculation.

## Files reviewed

- `src/App.tsx`
- `src/lib/moduleAccess.ts`, `bankReconciliation.ts`, `financialExtraction.ts`, `financialModellingEngine.ts`, `budgetActuals.ts`, `budgetVarianceReport.ts`, `accountingReportExport.ts`, `sourceDocuments.ts`
- `src/components/tools/*`, `src/components/accounting/*`, `src/components/financial-modelling/*`, `src/components/accounting-practice/*`, `src/components/reports/*`
- `supabase/migrations/20260328000000_source_documents_attachments.sql`
- `supabase/migrations/20260614120000_bank_reconciliation.sql` through `20260614140000_reconciliation_runs.sql`
- `supabase/migrations/20260701110000_accounting_practice.sql` and related practice migrations
- `supabase/migrations/20260715130000_financial_models.sql` and related financial-model migrations
- `supabase/migrations/20261215110000_organizations_enable_convert.sql`
- `supabase/migrations/20261215130000_convert_financial_import_audit.sql`

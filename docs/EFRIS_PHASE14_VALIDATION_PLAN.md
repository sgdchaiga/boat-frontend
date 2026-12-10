# EFRIS Phase 14 Testing and Compliance Validation

This plan records BOAT evidence for fiscalisation testing. It does not certify URA acceptance, provider approval, onboarding completion, or production activation.

## Automated development checks

Run `npm run test:efris` before merging EFRIS changes. The test suite uses deterministic mock responses only. It exercises accepted evidence and QR shape, duplicate idempotency, network interruption, timeout-after-possible-acceptance, invalid credentials, and expired certificates. A mock FDN, QR code, verification code, or provider reference is never a live fiscal document.

## Manual and official sandbox evidence

Use **Settings → Integrations → EFRIS Management Centre → Validation and compliance** to record append-only evidence for every scenario. Attach an approved ticket, runbook, provider transcript, or URA sandbox reference using the evidence field. Record failures and blockers as well as passes; the latest result for each scenario drives the readiness view.

The required matrix covers standard-rated, zero-rated, exempt and mixed-category sales; cash, credit and split payments; discounts and rounding; buyer TINs; hotel checkout; full and partial credit notes; debit notes; duplicate submissions; interruptions; post-acceptance timeouts; restart recovery; concurrent cashiers; branches; tenant isolation; credential and certificate failures; QR verification; and accounting/VAT reconciliation.

## Production gate

Before introducing an approved production provider adapter, obtain official sandbox evidence, finish the applicable URA onboarding, testing and approval process, and record production-activation evidence. This release intentionally blocks production enablement because no authorised provider adapter is installed. Revisit the guard only in the same change that adds the approved adapter, secure credentials, acceptance evidence, and the necessary review.

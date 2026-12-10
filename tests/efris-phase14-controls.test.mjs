import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createMockEfrisResponse, mockEfrisScenarioCodes, verifyMockEfrisQr } from "../supabase/functions/_shared/efrisMockProvider.mjs";

const root = new URL("../", import.meta.url);
const source = (path) => readFile(new URL(path, root), "utf8");
const request = { idempotencyKey: "phase14-test-sale-001", taxpayerTin: "1000000000" };

test("mock provider returns deterministic accepted fiscal evidence and a verifiable mock QR", () => {
  const first = createMockEfrisResponse({ ...request, scenario: "standard_rated_sale" });
  const second = createMockEfrisResponse({ ...request, scenario: "standard_rated_sale" });
  assert.equal(first.outcome, "accepted");
  assert.equal(first.fiscalDocumentNumber, second.fiscalDocumentNumber);
  assert.equal(first.providerReference, second.providerReference);
  assert.equal(verifyMockEfrisQr(first.qrCodePayload), true);
});

test("duplicate submissions keep the same mock provider identity for one idempotency key", () => {
  const first = createMockEfrisResponse({ ...request, scenario: "duplicate_submission" });
  const second = createMockEfrisResponse({ ...request, scenario: "duplicate_submission" });
  assert.equal(first.outcome, "accepted");
  assert.equal(first.fiscalDocumentNumber, second.fiscalDocumentNumber);
  assert.equal(first.verificationCode, second.verificationCode);
});

test("mock failures preserve the recovery distinction between retryable, uncertain and rejected", () => {
  const interrupted = createMockEfrisResponse({ ...request, scenario: "network_interruption" });
  const timeout = createMockEfrisResponse({ ...request, scenario: "timeout_after_acceptance" });
  const invalidCredential = createMockEfrisResponse({ ...request, scenario: "invalid_credentials" });
  const expiredCertificate = createMockEfrisResponse({ ...request, scenario: "certificate_expiry" });
  assert.equal(interrupted.outcome, "retryable_error");
  assert.equal(timeout.outcome, "uncertain");
  assert.equal(verifyMockEfrisQr(timeout.qrCodePayload), true);
  assert.equal(invalidCredential.outcome, "rejected");
  assert.equal(expiredCertificate.outcome, "rejected");
});

test("validation register covers the Phase 14 compliance matrix and keeps browser evidence controlled", async () => {
  const sql = await source("supabase/migrations/20261126250000_efris_phase14_testing_compliance.sql");
  for (const code of [
    "standard_rated_sale", "zero_rated_exempt_sale", "mixed_tax_invoice", "cash_credit_sale", "split_payment", "discount_rounding", "business_customer_tin", "room_charge_checkout", "full_partial_credit_note", "debit_note", "duplicate_submission", "network_interruption", "timeout_after_acceptance", "power_failure", "application_restart", "concurrent_cashiers", "multibranch_operations", "cross_tenant_security", "invalid_credentials", "certificate_expiry", "receipt_qr_verification", "accounting_vat_reconciliation", "official_sandbox_acceptance", "ura_onboarding_production_approval",
  ]) assert.match(sql, new RegExp(`'${code}'`));
  assert.match(sql, /Browser users may record only manual or official sandbox evidence/);
  assert.match(sql, /No authorised EFRIS provider adapter is installed/);
  assert.match(sql, /prevent_unsupported_efris_production_enablement/);
  assert.ok(mockEfrisScenarioCodes.includes("timeout_after_acceptance"));
});

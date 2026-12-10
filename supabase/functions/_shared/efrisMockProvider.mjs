/**
 * Deterministic development-only EFRIS responses used by the Phase 14 test
 * suite. They never make a network request and must never be used to mark a
 * document as accepted by URA or an authorised provider.
 */
const referenceSuffix = (value) => {
  let hash = 2166136261;
  for (const char of String(value)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(36).toUpperCase().padStart(8, "0").slice(-8);
};

const accepted = (input, qualifier = "") => {
  const suffix = referenceSuffix(`${input.idempotencyKey}|${qualifier}`);
  const fiscalDocumentNumber = `MOCK-FDN-${suffix}`;
  const verificationCode = `MOCK-VERIFY-${suffix}`;
  return {
    outcome: "accepted",
    providerReference: `MOCK-REF-${suffix}`,
    fiscalDocumentNumber,
    verificationCode,
    qrCodePayload: `MOCK-EFRIS|${String(input.taxpayerTin || "UNKNOWN").trim()}|${fiscalDocumentNumber}|${verificationCode}`,
    mock: true,
  };
};

export const mockEfrisScenarioCodes = Object.freeze([
  "standard_rated_sale",
  "split_payment",
  "duplicate_submission",
  "network_interruption",
  "timeout_after_acceptance",
  "invalid_credentials",
  "certificate_expiry",
  "receipt_qr_verification",
]);

export function createMockEfrisResponse(input) {
  if (!input || !String(input.idempotencyKey || "").trim()) {
    throw new Error("A mock EFRIS submission requires an idempotency key.");
  }
  const scenario = String(input.scenario || "standard_rated_sale").trim();
  if (!mockEfrisScenarioCodes.includes(scenario)) throw new Error(`Unsupported mock EFRIS scenario: ${scenario}`);
  if (scenario === "network_interruption") return { outcome: "retryable_error", code: "mock_network_interruption", message: "Mock network interruption before provider acceptance.", mock: true };
  if (scenario === "timeout_after_acceptance") return { ...accepted(input, "timeout"), outcome: "uncertain", code: "mock_timeout_after_acceptance", message: "Mock timeout after possible provider acceptance. Query status before retrying." };
  if (scenario === "invalid_credentials") return { outcome: "rejected", code: "mock_invalid_credentials", message: "Mock provider rejected the configured credential.", mock: true };
  if (scenario === "certificate_expiry") return { outcome: "rejected", code: "mock_certificate_expired", message: "Mock provider rejected an expired certificate.", mock: true };
  return accepted(input, scenario === "duplicate_submission" ? "idempotent" : scenario);
}

export function verifyMockEfrisQr(payload) {
  const [prefix, taxpayerTin, fiscalDocumentNumber, verificationCode] = String(payload || "").split("|");
  return Boolean(prefix === "MOCK-EFRIS" && taxpayerTin && /^MOCK-FDN-[A-Z0-9]{8}$/.test(fiscalDocumentNumber || "") && /^MOCK-VERIFY-[A-Z0-9]{8}$/.test(verificationCode || ""));
}

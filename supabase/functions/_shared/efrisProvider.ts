export type EfrisProviderCode = "midway" | "efris_gateway" | "middleware" | "boat_direct";

export type ProviderReadiness = {
  ready: boolean;
  code: string;
  message: string;
};

/**
 * The provider seam intentionally contains no guessed URA or third-party API
 * behaviour. A vendor-specific adapter is enabled only after its approved
 * specification, secrets, certificates, sandbox evidence and review are added.
 */
export function assessProviderReadiness(provider: EfrisProviderCode, environment: "sandbox" | "production", hasTin: boolean): ProviderReadiness {
  if (!hasTin) return { ready: false, code: "tin_required", message: "Business TIN is required before fiscalisation can be enabled." };
  if (environment === "production") return { ready: false, code: "provider_adapter_required", message: `${provider} production adapter is not installed. No live fiscal document was submitted.` };
  return { ready: false, code: "sandbox_adapter_required", message: `${provider} sandbox adapter is not installed. Configuration was checked only; no fiscal document was submitted.` };
}

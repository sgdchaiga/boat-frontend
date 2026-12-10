import { supabase } from "./supabase";

/**
 * Requests fiscalisation after a source record has been committed. A failed or
 * unconfigured fiscal request must never roll back an already completed sale;
 * the server returns a controlled review decision for the EFRIS work queue.
 */
export async function requestRetailOrClinicFiscalisation(saleId: string): Promise<void> {
  const { data, error } = await (supabase as any).rpc("fiscalise_retail_pos_sale", {
    p_retail_sale_id: saleId,
  });
  if (error) {
    console.warn("[EFRIS] retail or clinic fiscalisation request:", error.message);
    return;
  }
  const decision = String(data?.decision || "");
  if (decision && !["queued", "not_enabled", "not_reportable", "not_required"].includes(decision)) {
    console.warn("[EFRIS] retail or clinic fiscalisation needs review:", data?.reason || decision);
  }
}

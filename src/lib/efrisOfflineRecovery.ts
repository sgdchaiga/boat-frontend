import { finaliseHotelPosFiscalisation, type HotelPosFiscalisationResult } from "./hotelPosFiscalisation";

export type OfflineFiscalRecovery = { id: string; organizationId: string | null; sourceOrderId: string; supplyEvent: string; documentType: "receipt" | "invoice"; discountAmount: number; createdAt: string; syncAttempts: number; nextAttemptAt: string; status: "queued" | "syncing" | "blocked" | "failed"; lastError: string | null };
const STORAGE_KEY = "boat.efris.offline-recovery.v1";
const now = () => new Date().toISOString();
const hasStorage = () => typeof window !== "undefined" && !!window.localStorage;
const read = (): OfflineFiscalRecovery[] => { if (!hasStorage()) return []; try { const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]"); return Array.isArray(value) ? value as OfflineFiscalRecovery[] : []; } catch { return []; } };
const write = (rows: OfflineFiscalRecovery[]) => { if (!hasStorage()) return; window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rows)); window.dispatchEvent(new CustomEvent("boat:efris-offline-recovery", { detail: { count: rows.length } })); };
const backoffSeconds = (attempt: number) => Math.min(86_400, Math.max(30, 60 * 2 ** Math.min(attempt, 10)));

/** Stores only a replay instruction, never customer or item data. The server's posted source order remains authoritative. */
export function enqueueHotelPosFiscalRecovery(input: Omit<OfflineFiscalRecovery, "id" | "createdAt" | "syncAttempts" | "nextAttemptAt" | "status" | "lastError">) {
  const existing = read().find((item) => item.organizationId === input.organizationId && item.sourceOrderId === input.sourceOrderId && item.documentType === input.documentType);
  if (existing) return existing;
  const item: OfflineFiscalRecovery = { ...input, id: `${input.sourceOrderId}:${input.documentType}`, createdAt: now(), syncAttempts: 0, nextAttemptAt: now(), status: "queued", lastError: null };
  write([...read(), item]); return item;
}
export const readEfrisOfflineRecoveryQueue = read;
export const removeEfrisOfflineRecovery = (id: string) => write(read().filter((item) => item.id !== id));
export function updateEfrisOfflineRecovery(id: string, patch: Partial<OfflineFiscalRecovery>) { write(read().map((item) => item.id === id ? { ...item, ...patch } : item)); }
export async function syncEfrisOfflineRecovery(organizationId: string | null): Promise<{ processed: number; queued: number; blocked: number }> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return { processed: 0, queued: read().filter((item) => item.organizationId === organizationId).length, blocked: 0 };
  let processed = 0;
  for (const item of read().filter((entry) => entry.organizationId === organizationId && entry.status !== "blocked" && new Date(entry.nextAttemptAt).getTime() <= Date.now())) {
    updateEfrisOfflineRecovery(item.id, { status: "syncing", syncAttempts: item.syncAttempts + 1, lastError: null });
    try {
      const result: HotelPosFiscalisationResult = await finaliseHotelPosFiscalisation({ orderId: item.sourceOrderId, supplyEvent: item.supplyEvent, documentType: item.documentType, discountAmount: item.discountAmount });
      processed += 1;
      if (["queued", "not_required", "not_enabled"].includes(result.decision)) removeEfrisOfflineRecovery(item.id);
      else if (["mapping_incomplete", "requires_review"].includes(result.decision)) updateEfrisOfflineRecovery(item.id, { status: "blocked", lastError: result.reason || result.decision, nextAttemptAt: now() });
    } catch (error) {
      const attempts = item.syncAttempts + 1;
      updateEfrisOfflineRecovery(item.id, { status: "failed", syncAttempts: attempts, lastError: error instanceof Error ? error.message : String(error), nextAttemptAt: new Date(Date.now() + backoffSeconds(attempts) * 1000).toISOString() });
    }
  }
  const remaining = read().filter((item) => item.organizationId === organizationId); return { processed, queued: remaining.filter((item) => item.status !== "blocked").length, blocked: remaining.filter((item) => item.status === "blocked").length };
}

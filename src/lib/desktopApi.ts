import type { BoatApiHealth, BoatBootstrapAdmin, BoatDesktopApi, BoatDesktopSettings } from "@/types/desktop-api";

function getDesktopApi(): BoatDesktopApi | null {
  if (typeof window === "undefined") return null;
  return window.boatDesktop ?? null;
}

export const desktopApi = {
  isAvailable(): boolean {
    return getDesktopApi() !== null;
  },
  async createLocalBackup() {
    const api = getDesktopApi();
    if (!api) {
      return { ok: false as const, backupPath: "", backupFileName: "", createdAt: "" };
    }
    return api.backup.createLocal();
  },
  async readImageOcr(payload: { dataUrl: string; fileName?: string }) {
    const api = getDesktopApi();
    if (!api?.ocr) return { ok: false as const, text: "", message: "Desktop OCR bridge is unavailable." };
    return api.ocr.readImage(payload);
  },
  async selectConversionSources() { const api = getDesktopApi(); return api?.convert ? api.convert.selectSource() : []; },
  async selectConversionOutputFolder() { const api = getDesktopApi(); return api?.convert ? api.convert.selectOutputFolder() : null; },
  async getConversionDiagnostics() { const api = getDesktopApi(); return api?.convert ? api.convert.diagnostics() : { available: false, detail: "BOAT Convert is available in BOAT Desktop only." }; },
  async listConversionHistory() { const api = getDesktopApi(); return api?.convert ? api.convert.history({ limit: 50 }) : []; },
  async pruneConversionHistory(olderThanDays: number) { const api = getDesktopApi(); return api?.convert ? api.convert.pruneHistory({ olderThanDays }) : { ok: false, deleted: 0 }; },
  async clearConversionHistory() { const api = getDesktopApi(); return api?.convert ? api.convert.clearHistory() : { ok: false, deleted: 0 }; },
  async convertToPdf(sourcePath: string, outputDirectory?: string | null) { const api = getDesktopApi(); return api?.convert ? api.convert.toPdf({ sourcePath, outputDirectory }) : { ok: false, status: "failed", outputPath: null, outputFilename: null, warning: null, error: "BOAT Convert is available in BOAT Desktop only." }; },
  async health() {
    const api = getDesktopApi();
    if (!api) return { ok: false as const, sqlitePath: "" };
    return api.health();
  },
  async getSettings(): Promise<BoatDesktopSettings> {
    const api = getDesktopApi();
    if (!api?.settings) {
      return { apiBaseUrl: "", deploymentMode: "lan", businessType: "school" };
    }
    return api.settings.get();
  },
  async updateSettings(payload: Partial<BoatDesktopSettings>): Promise<BoatDesktopSettings> {
    const api = getDesktopApi();
    if (!api?.settings) {
      return { apiBaseUrl: payload.apiBaseUrl || "", deploymentMode: payload.deploymentMode || "lan", businessType: payload.businessType || "school" };
    }
    return api.settings.update(payload);
  },
  async checkApiHealth(baseUrl?: string): Promise<BoatApiHealth> {
    const api = getDesktopApi();
    if (!api?.api) {
      return { ok: false, status: 0, baseUrl: baseUrl || "", service: null, time: null, message: "Desktop API bridge is unavailable." };
    }
    return api.api.health({ baseUrl });
  },
  async peekBootstrapAdmin(): Promise<BoatBootstrapAdmin | null> {
    const api = getDesktopApi();
    if (!api?.bootstrapAdmin) return null;
    return api.bootstrapAdmin.peek();
  },
  async consumeBootstrapAdmin(): Promise<BoatBootstrapAdmin | null> {
    const api = getDesktopApi();
    if (!api?.bootstrapAdmin) return null;
    return api.bootstrapAdmin.consume();
  },
  async getDeviceId(): Promise<string | null> {
    const api = getDesktopApi();
    if (!api) return null;
    const res = await api.license.getDeviceId();
    return res?.deviceId || null;
  },
  async listPosProducts() {
    const api = getDesktopApi();
    if (!api) return [];
    return api.pos.listProducts();
  },
  async upsertPosProduct(payload: {
    id: string;
    name: string;
    sku?: string | null;
    selling_price?: number;
    qty_on_hand?: number;
    is_active?: boolean;
  }) {
    const api = getDesktopApi();
    if (!api) return { ok: false as const };
    return api.pos.upsertProduct(payload);
  },
  async listCustomers() {
    const api = getDesktopApi();
    if (!api) return [];
    return api.customers.list();
  },
  async createCustomer(payload: {
    id?: string;
    first_name: string;
    last_name: string;
    email?: string | null;
    phone?: string | null;
    id_type?: string | null;
    id_number?: string | null;
    address?: string | null;
  }) {
    const api = getDesktopApi();
    if (!api) return null;
    return api.customers.create(payload);
  },
  async updateCustomer(payload: {
    id: string;
    first_name: string;
    last_name: string;
    email?: string | null;
    phone?: string | null;
    id_type?: string | null;
    id_number?: string | null;
    address?: string | null;
  }) {
    const api = getDesktopApi();
    if (!api) return null;
    return api.customers.update(payload);
  },
  async getActiveSession(openedBy: string) {
    const api = getDesktopApi();
    if (!api) return null;
    return api.sessions.getActive({ opened_by: openedBy });
  },
  async openSession(openedBy: string, openingFloat: number) {
    const api = getDesktopApi();
    if (!api) return null;
    return api.sessions.open({ opened_by: openedBy, opening_float: openingFloat });
  },
  async closeSession(payload: {
    id: string;
    closedBy: string;
    closingCashCounted: number;
    expectedCash: number;
    varianceAmount: number;
  }) {
    const api = getDesktopApi();
    if (!api) return { ok: false as const };
    return api.sessions.close({
      id: payload.id,
      closed_by: payload.closedBy,
      closing_cash_counted: payload.closingCashCounted,
      expected_cash: payload.expectedCash,
      variance_amount: payload.varianceAmount,
    });
  },
  async createRetailSale(payload: Record<string, unknown>) {
    const api = getDesktopApi();
    if (!api) return null;
    return api.retail.createSale(payload);
  },
  async listRetailCustomers() {
    const api = getDesktopApi();
    if (!api) return [];
    return api.retailCustomers.list();
  },
  async createRetailCustomer(payload: {
    id?: string;
    name: string;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    notes?: string | null;
  }) {
    const api = getDesktopApi();
    if (!api) return null;
    return api.retailCustomers.create(payload);
  },
  async updateRetailCustomer(payload: {
    id: string;
    name: string;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    notes?: string | null;
  }) {
    const api = getDesktopApi();
    if (!api) return null;
    return api.retailCustomers.update(payload);
  },
  async deleteRetailCustomer(id: string) {
    const api = getDesktopApi();
    if (!api) return { ok: false as const };
    return api.retailCustomers.remove({ id });
  },
  async listSyncQueue() {
    const api = getDesktopApi();
    if (!api) return [];
    return api.syncQueue.list();
  },
  async listPendingSyncQueue() {
    const api = getDesktopApi();
    if (!api) return [];
    return api.syncQueue.listPending();
  },
  async setSyncQueueStatus(payload: { id: string; status: string; lastError?: string | null }) {
    const api = getDesktopApi();
    if (!api) return { ok: false as const };
    return api.syncQueue.setStatus({
      id: payload.id,
      status: payload.status,
      last_error: payload.lastError ?? null,
    });
  },
  async localSelect(payload: {
    table: string;
    filters?: Array<{ column: string; operator: string; value: unknown }>;
    orderBy?: { column: string; ascending?: boolean };
    limit?: number;
    offset?: number;
  }) {
    const api = getDesktopApi();
    if (!api) return { rows: [], count: 0 };
    return api.localStore.select(payload);
  },
  async localUpsert(payload: { table: string; rows: Record<string, unknown>[] }) {
    const api = getDesktopApi();
    if (!api) return [];
    return api.localStore.upsert(payload);
  },
  async localUpdate(payload: {
    table: string;
    filters?: Array<{ column: string; operator: string; value: unknown }>;
    patch: Record<string, unknown>;
  }) {
    const api = getDesktopApi();
    if (!api) return [];
    return api.localStore.update(payload);
  },
  async localDelete(payload: {
    table: string;
    filters?: Array<{ column: string; operator: string; value: unknown }>;
  }) {
    const api = getDesktopApi();
    if (!api) return [];
    return api.localStore.delete(payload);
  },
  async localRpc(payload: { functionName: string; args?: Record<string, unknown> }) {
    const api = getDesktopApi();
    if (!api) throw new Error("Local desktop API is unavailable.");
    return api.localStore.rpc(payload);
  },
};

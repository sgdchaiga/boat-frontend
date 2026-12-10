import { useEffect, useState } from "react";
import { AlertTriangle, RefreshCw, ShieldAlert, WifiOff } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/lib/supabase";
import { readEfrisOfflineRecoveryQueue, syncEfrisOfflineRecovery, type OfflineFiscalRecovery } from "@/lib/efrisOfflineRecovery";

type Policy = { authorised_offline_issuance: boolean; submission_deadline_hours: string; approved_method_reference: string };
type AgeingRow = { queue_id: string; fiscal_document_id: string; status: string; attempts: number; created_at: string; available_at: string; age_hours: number; authorised_offline_issuance: boolean | null; submission_deadline_hours: number | null; overdue: boolean };
type ReconciliationCase = { id: string; fiscal_document_id: string; status: string; reason: string | null; opened_at: string; provider_reference: string | null };
const emptyPolicy: Policy = { authorised_offline_issuance: false, submission_deadline_hours: "", approved_method_reference: "" };

const dateTime = (value: string | null) => value ? new Date(value).toLocaleString() : "—";

export function EfrisOfflineRecoveryPage() {
  const { user } = useAuth();
  const orgId = user?.organization_id ?? null;
  const [localItems, setLocalItems] = useState<OfflineFiscalRecovery[]>([]);
  const [ageing, setAgeing] = useState<AgeingRow[]>([]);
  const [cases, setCases] = useState<ReconciliationCase[]>([]);
  const [policy, setPolicy] = useState<Policy>(emptyPolicy);
  const [message, setMessage] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const refresh = async () => {
    setLocalItems(readEfrisOfflineRecoveryQueue().filter((item) => item.organizationId === orgId));
    if (!orgId) return;
    const db = supabase as any;
    const [policyResult, ageingResult, caseResult] = await Promise.all([
      db.from("efris_offline_recovery_policies").select("authorised_offline_issuance,submission_deadline_hours,approved_method_reference").eq("organization_id", orgId).maybeSingle(),
      db.from("efris_submission_ageing").select("queue_id,fiscal_document_id,status,attempts,created_at,available_at,age_hours,authorised_offline_issuance,submission_deadline_hours,overdue").eq("organization_id", orgId).order("created_at", { ascending: true }),
      db.from("efris_submission_reconciliation_cases").select("id,fiscal_document_id,status,reason,opened_at,provider_reference").eq("organization_id", orgId).eq("status", "open").order("opened_at", { ascending: true }),
    ]);
    if (policyResult.data) setPolicy({ authorised_offline_issuance: Boolean(policyResult.data.authorised_offline_issuance), submission_deadline_hours: policyResult.data.submission_deadline_hours == null ? "" : String(policyResult.data.submission_deadline_hours), approved_method_reference: policyResult.data.approved_method_reference ?? "" });
    else setPolicy(emptyPolicy);
    setAgeing((ageingResult.data || []) as AgeingRow[]);
    setCases((caseResult.data || []) as ReconciliationCase[]);
  };

  useEffect(() => { void refresh(); }, [orgId]);
  useEffect(() => {
    const updateLocal = () => setLocalItems(readEfrisOfflineRecoveryQueue().filter((item) => item.organizationId === orgId));
    const onOnline = () => { void syncEfrisOfflineRecovery(orgId).then(updateLocal).catch(() => updateLocal()); };
    window.addEventListener("boat:efris-offline-recovery", updateLocal);
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(onOnline, 60_000);
    return () => { window.removeEventListener("boat:efris-offline-recovery", updateLocal); window.removeEventListener("online", onOnline); window.clearInterval(timer); };
  }, [orgId]);

  const syncNow = async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return setMessage("This device is offline. The recovery queue will retry when connectivity returns.");
    setSyncing(true); setMessage("");
    try { const result = await syncEfrisOfflineRecovery(orgId); setMessage(`Recovery checked: ${result.processed} processed, ${result.queued} waiting, ${result.blocked} need attention.`); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setSyncing(false); }
  };

  const savePolicy = async () => {
    if (!orgId) return;
    const deadline = policy.submission_deadline_hours.trim() === "" ? null : Number(policy.submission_deadline_hours);
    if (policy.authorised_offline_issuance && (!Number.isInteger(deadline) || (deadline as number) < 1 || (deadline as number) > 720 || !policy.approved_method_reference.trim())) {
      return setMessage("An approved-method reference and a deadline from 1 to 720 hours are required before recording an authorised offline-issuance policy.");
    }
    setSavingPolicy(true);
    const { error } = await (supabase as any).from("efris_offline_recovery_policies").upsert({ organization_id: orgId, authorised_offline_issuance: policy.authorised_offline_issuance, submission_deadline_hours: policy.authorised_offline_issuance ? deadline : null, approved_method_reference: policy.approved_method_reference.trim() || null, updated_by: user?.id ?? null }, { onConflict: "organization_id" });
    setSavingPolicy(false); setMessage(error?.message ?? "Offline policy saved. It does not enable BOAT to issue an EFRIS offline receipt."); if (!error) await refresh();
  };

  return <div className="max-w-6xl mx-auto p-6 md:p-8 space-y-6">
    <div><h1 className="text-2xl font-bold">EFRIS offline recovery</h1><p className="mt-2 text-sm text-slate-600">Recover created hotel-POS fiscal drafts after a device or network interruption, then monitor the server outbox.</p></div>
    <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex gap-3 text-sm text-amber-950"><ShieldAlert className="w-5 h-5 shrink-0"/><p><strong>Important:</strong> a BOAT local recovery item is not an authorised EFRIS offline receipt and never creates a fiscal number, verification code, or QR code. Enable the policy below only after written provider/URA approval for the organisation’s specific offline method.</p></section>
    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Local device recovery queue</h2><p className="text-sm text-slate-600">Contains order references only; order contents are reloaded from BOAT when replayed.</p></div><button type="button" className="app-btn-primary inline-flex gap-2" disabled={syncing} onClick={() => void syncNow()}><RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`}/>{syncing ? "Syncing…" : "Sync now"}</button></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50 text-left"><tr><th className="p-3">Created</th><th>Order</th><th>Document</th><th>Status</th><th>Next attempt</th><th>Detail</th></tr></thead><tbody>{localItems.map((item) => <tr className="border-t" key={item.id}><td className="p-3">{dateTime(item.createdAt)}</td><td className="font-mono text-xs">{item.sourceOrderId.slice(0, 8)}</td><td>{item.documentType}</td><td className={item.status === "blocked" ? "text-amber-800" : item.status === "failed" ? "text-red-700" : "text-slate-700"}>{item.status}</td><td>{dateTime(item.nextAttemptAt)}</td><td className="max-w-sm text-xs text-slate-600">{item.lastError || `Attempts: ${item.syncAttempts}`}</td></tr>)}{localItems.length === 0 && <tr><td className="p-4 text-slate-500" colSpan={6}>No local EFRIS recovery work is waiting on this device.</td></tr>}</tbody></table></div></section>
    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"><div><h2 className="font-semibold">Authorised offline-issuance policy</h2><p className="text-sm text-slate-600">This records the provider/URA-approved deadline used for ageing alerts. It is not an issuance switch.</p></div><div className="grid md:grid-cols-3 gap-3"><label className="md:col-span-3 flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={policy.authorised_offline_issuance} onChange={(event) => setPolicy((current) => ({ ...current, authorised_offline_issuance: event.target.checked }))}/>An authorised EFRIS offline method has been approved for this organisation</label><label className="text-sm font-medium flex flex-col gap-1"><span>Submission deadline (hours)</span><input className="field" type="number" min="1" max="720" disabled={!policy.authorised_offline_issuance} value={policy.submission_deadline_hours} onChange={(event) => setPolicy((current) => ({ ...current, submission_deadline_hours: event.target.value }))}/></label><label className="md:col-span-2 text-sm font-medium flex flex-col gap-1"><span>Approved method reference</span><input className="field" disabled={!policy.authorised_offline_issuance} value={policy.approved_method_reference} onChange={(event) => setPolicy((current) => ({ ...current, approved_method_reference: event.target.value }))} placeholder="Provider/URA approval reference"/></label></div><button type="button" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" disabled={savingPolicy} onClick={() => void savePolicy()}>{savingPolicy ? "Saving…" : "Save policy"}</button></section>
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden"><div className="p-5 border-b"><h2 className="font-semibold">Server submission ageing</h2><p className="text-sm text-slate-600">Alerts apply only when an approved offline deadline has been recorded above.</p></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50 text-left"><tr><th className="p-3">Queued</th><th>Status</th><th>Attempts</th><th>Age</th><th>Next worker attempt</th><th>Alert</th></tr></thead><tbody>{ageing.map((item) => <tr key={item.queue_id} className="border-t"><td className="p-3">{dateTime(item.created_at)}</td><td>{item.status.replaceAll("_", " ")}</td><td>{item.attempts}</td><td>{item.age_hours}h</td><td>{dateTime(item.available_at)}</td><td className={item.overdue ? "font-medium text-red-700" : "text-slate-500"}>{item.overdue ? "Deadline exceeded" : item.authorised_offline_issuance ? "Within recorded deadline" : "No approved deadline recorded"}</td></tr>)}{ageing.length === 0 && <tr><td className="p-4 text-slate-500" colSpan={6}>No pending EFRIS server submissions.</td></tr>}</tbody></table></div></section>
    <section className="rounded-xl border border-red-200 bg-red-50 p-5"><div className="flex gap-3"><AlertTriangle className="w-5 h-5 shrink-0 text-red-700"/><div><h2 className="font-semibold text-red-950">Uncertain provider responses — reconciliation required</h2><p className="mt-1 text-sm text-red-900">BOAT stops automatic resubmission here. Confirm the provider outcome before any corrective action; a blind retry may duplicate a fiscal record.</p></div></div><div className="mt-4 space-y-2">{cases.map((item) => <div className="rounded-lg bg-white/80 border border-red-100 p-3 text-sm" key={item.id}><span className="font-mono text-xs">{item.fiscal_document_id}</span><span className="mx-2 text-slate-500">opened {dateTime(item.opened_at)}</span><p className="mt-1">{item.reason || "Provider response was uncertain."}</p></div>)}{cases.length === 0 && <p className="text-sm text-slate-600">No open reconciliation cases.</p>}</div></section>
    {message && <p className="text-sm text-slate-700 flex gap-2"><WifiOff className="w-4 h-4 shrink-0"/>{message}</p>}
  </div>;
}

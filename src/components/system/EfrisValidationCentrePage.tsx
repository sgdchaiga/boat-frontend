import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, ExternalLink, RefreshCw, Save, ShieldAlert, TestTube2 } from "lucide-react";
import { useAppContext } from "@/contexts/AppContext";
import { useAuth } from "@/contexts/AuthContext";
import { canApprove } from "@/lib/permissions";
import { supabase } from "@/lib/supabase";

type Scenario = { code: string; category: string; title: string; testing_guidance: string; required_for_sandbox: boolean; required_for_production: boolean; sort_order: number };
type ValidationResult = { id: string; scenario_code: string; environment: "sandbox" | "production"; test_method: "automated_mock" | "manual" | "official_sandbox"; outcome: "passed" | "failed" | "blocked"; notes: string | null; evidence_reference: string | null; provider_response_reference: string | null; executed_at: string };
type Preflight = { code: string; label: string; passed: boolean; detail: string };
type Readiness = { preflight_ready: boolean; provider_adapter_ready: boolean; provider_adapter_message: string; production_activation_eligible: boolean; production_activation_message: string; required_scenario_count: number; passed_scenario_count: number; outstanding_scenarios: Array<{ code: string; title: string; latest_outcome: string }>; preflight_checks: Preflight[] };

const label = (value: string | null | undefined) => String(value || "not run").replaceAll("_", " ");
const dateTime = (value: string | null | undefined) => value ? new Date(value).toLocaleString() : "—";
const badge = (outcome: string | null | undefined) => {
  const normalized = String(outcome || "not_run");
  const tone = normalized === "passed" ? "bg-emerald-100 text-emerald-800" : normalized === "failed" ? "bg-red-100 text-red-800" : normalized === "blocked" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700";
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{label(normalized)}</span>;
};

export function EfrisValidationCentrePage() {
  const { user } = useAuth();
  const { setCurrentPage } = useAppContext();
  const orgId = user?.organization_id;
  const canRecord = Boolean(user?.isSuperAdmin) || canApprove("efris_reconciliation_manage", user?.role);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [results, setResults] = useState<ValidationResult[]>([]);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [scenarioCode, setScenarioCode] = useState("");
  const [environment, setEnvironment] = useState<"sandbox" | "production">("sandbox");
  const [testMethod, setTestMethod] = useState<"manual" | "official_sandbox">("manual");
  const [outcome, setOutcome] = useState<"passed" | "failed" | "blocked">("passed");
  const [notes, setNotes] = useState("");
  const [evidenceReference, setEvidenceReference] = useState("");
  const [providerReference, setProviderReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = async () => {
    if (!orgId) return;
    const db = supabase as any;
    const [scenarioResult, historyResult, readinessResult] = await Promise.all([
      db.from("efris_validation_scenarios").select("code,category,title,testing_guidance,required_for_sandbox,required_for_production,sort_order").order("sort_order"),
      db.from("efris_validation_results").select("id,scenario_code,environment,test_method,outcome,notes,evidence_reference,provider_response_reference,executed_at").eq("organization_id", orgId).order("executed_at", { ascending: false }).limit(500),
      db.rpc("get_efris_validation_readiness"),
    ]);
    setScenarios((scenarioResult.data || []) as Scenario[]);
    setResults((historyResult.data || []) as ValidationResult[]);
    setReadiness((readinessResult.data || null) as Readiness | null);
    const error = scenarioResult.error || historyResult.error || readinessResult.error;
    if (error) setMessage(error.message || "Unable to load EFRIS validation data.");
  };

  useEffect(() => { void refresh(); }, [orgId]);
  useEffect(() => { if (!scenarioCode && scenarios.length) setScenarioCode(scenarios[0].code); }, [scenarioCode, scenarios]);

  const latestByScenario = useMemo(() => {
    const byScenario = new Map<string, ValidationResult>();
    for (const result of results) if (!byScenario.has(result.scenario_code)) byScenario.set(result.scenario_code, result);
    return byScenario;
  }, [results]);
  const selectedScenario = scenarios.find((scenario) => scenario.code === scenarioCode) || null;
  const evidenceRows = results.filter((result) => result.scenario_code === scenarioCode).slice(0, 8);

  const save = async () => {
    if (!canRecord || !scenarioCode) return;
    if (!notes.trim() && !evidenceReference.trim()) { setMessage("Record a test note or evidence reference before saving the result."); return; }
    if (testMethod === "official_sandbox" && !evidenceReference.trim()) { setMessage("Official sandbox evidence needs an approved provider or URA reference."); return; }
    setBusy(true);
    const { error } = await (supabase as any).rpc("record_efris_validation_result", {
      p_scenario_code: scenarioCode,
      p_environment: environment,
      p_test_method: testMethod,
      p_outcome: outcome,
      p_notes: notes.trim() || null,
      p_evidence_reference: evidenceReference.trim() || null,
      p_provider_response_reference: providerReference.trim() || null,
    });
    setBusy(false);
    setMessage(error?.message || "Validation evidence recorded in the append-only EFRIS audit trail.");
    if (!error) { setNotes(""); setEvidenceReference(""); setProviderReference(""); await refresh(); }
  };

  return <div className="max-w-7xl mx-auto p-6 md:p-8 space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold">EFRIS validation and compliance</h1><p className="mt-2 text-sm text-slate-600">Controlled test evidence for BOAT development, manual testing, and official sandbox acceptance.</p></div><div className="flex flex-wrap gap-2"><button type="button" className="border rounded-lg px-3 py-2 text-sm inline-flex gap-2" onClick={() => setCurrentPage("efris_management")}><ExternalLink className="w-4 h-4"/>Management centre</button><button type="button" className="border rounded-lg px-3 py-2 text-sm inline-flex gap-2" onClick={() => void refresh()}><RefreshCw className="w-4 h-4"/>Refresh</button></div></div>

    <section className="rounded-xl border border-red-200 bg-red-50 p-4 flex gap-3 text-sm text-red-950"><ShieldAlert className="w-5 h-5 shrink-0"/><p>Test evidence and mock responses do not certify EFRIS or URA compliance. Production remains blocked until an authorised provider adapter, official sandbox acceptance, onboarding, approval, and production activation are complete.</p></section>

    <section className="grid gap-4 lg:grid-cols-3"><StatusCard title="BOAT preflight" value={readiness?.preflight_ready ? "Ready" : "Attention required"} ok={Boolean(readiness?.preflight_ready)} detail="Configuration, controlled mappings, rules and credential-reference checks."/><StatusCard title="Validation coverage" value={`${readiness?.passed_scenario_count ?? 0} / ${readiness?.required_scenario_count ?? 0} passed`} ok={Boolean(readiness?.required_scenario_count && readiness.passed_scenario_count === readiness.required_scenario_count)} detail="Latest result for every required production scenario."/><StatusCard title="Provider adapter" value={readiness?.provider_adapter_ready ? "Installed" : "Not installed"} ok={Boolean(readiness?.provider_adapter_ready)} detail={readiness?.provider_adapter_message || "Provider readiness has not been assessed."}/></section>

    <section className="rounded-xl border border-slate-200 bg-white p-5"><div className="flex gap-2"><ClipboardCheck className="w-5 h-5 text-brand-700 shrink-0"/><div><h2 className="font-semibold">Preflight checks</h2><p className="text-sm text-slate-600">These are BOAT configuration checks, not a live connectivity or URA acceptance test.</p></div></div><div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">{(readiness?.preflight_checks || []).map((check) => <div key={check.code} className={`rounded-lg border p-3 text-sm ${check.passed ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}><p className="font-medium flex items-center gap-2">{check.passed ? <CheckCircle2 className="w-4 h-4 text-emerald-700"/> : <AlertTriangle className="w-4 h-4 text-amber-700"/>}{check.label}</p><p className="mt-1 text-xs text-slate-600">{check.detail}</p></div>)}{!readiness && <p className="text-sm text-slate-500">No readiness data is available for this role or organisation.</p>}</div></section>

    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden"><div className="p-5 border-b"><h2 className="font-semibold">Required validation matrix</h2><p className="text-sm text-slate-600">The latest recorded outcome controls coverage. Preserve failed and blocked results so the review trail remains complete.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[780px] text-sm text-left"><thead className="bg-slate-50"><tr><th className="p-3">Scenario</th><th>Coverage</th><th>Guidance</th><th>Latest result</th><th>Evidence time</th></tr></thead><tbody>{scenarios.map((scenario) => { const latest = latestByScenario.get(scenario.code); return <tr className="border-t align-top" key={scenario.code}><td className="p-3"><p className="font-medium">{scenario.title}</p><p className="text-xs text-slate-500">{scenario.category}</p></td><td>{scenario.required_for_production ? "Production required" : scenario.required_for_sandbox ? "Sandbox required" : "Reference"}</td><td className="max-w-xl py-3 text-slate-600">{scenario.testing_guidance}</td><td>{badge(latest?.outcome)}</td><td>{dateTime(latest?.executed_at)}</td></tr>; })}{scenarios.length === 0 && <tr><td colSpan={5} className="p-5 text-center text-slate-500">No validation scenarios are available.</td></tr>}</tbody></table></div></section>

    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"><div className="flex gap-2"><TestTube2 className="w-5 h-5 text-brand-700 shrink-0"/><div><h2 className="font-semibold">Record manual or official sandbox evidence</h2><p className="text-sm text-slate-600">Use an evidence reference for a test case, provider transcript, URA sandbox response, incident ticket, or approved sign-off. This record cannot make a mock response live.</p></div></div>{!canRecord && <p className="text-sm text-amber-800">Your role can view validation coverage but cannot record evidence. EFRIS reconciliation permission is required.</p>}<div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"><label className="text-sm font-medium">Scenario<select disabled={!canRecord} value={scenarioCode} onChange={(event) => setScenarioCode(event.target.value)} className="field mt-1 w-full">{scenarios.map((scenario) => <option key={scenario.code} value={scenario.code}>{scenario.title}</option>)}</select></label><label className="text-sm font-medium">Environment<select disabled={!canRecord} value={environment} onChange={(event) => setEnvironment(event.target.value as "sandbox" | "production")} className="field mt-1 w-full"><option value="sandbox">Sandbox</option><option value="production">Production</option></select></label><label className="text-sm font-medium">Method<select disabled={!canRecord} value={testMethod} onChange={(event) => setTestMethod(event.target.value as "manual" | "official_sandbox")} className="field mt-1 w-full"><option value="manual">Manual BOAT test</option><option value="official_sandbox">Official sandbox evidence</option></select></label><label className="text-sm font-medium">Outcome<select disabled={!canRecord} value={outcome} onChange={(event) => setOutcome(event.target.value as "passed" | "failed" | "blocked")} className="field mt-1 w-full"><option value="passed">Passed</option><option value="failed">Failed</option><option value="blocked">Blocked</option></select></label></div>{selectedScenario && <p className="text-sm text-slate-600">{selectedScenario.testing_guidance}</p>}<div className="grid gap-3 md:grid-cols-2"><label className="text-sm font-medium">Test notes<textarea disabled={!canRecord} value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={4000} className="field mt-1 min-h-24 w-full" placeholder="What was tested, expected result, actual result, and any follow-up."/></label><div className="space-y-3"><label className="block text-sm font-medium">Evidence reference<input disabled={!canRecord} value={evidenceReference} onChange={(event) => setEvidenceReference(event.target.value)} maxLength={1024} className="field mt-1 w-full" placeholder="Ticket, approved test record, or URI"/></label><label className="block text-sm font-medium">Provider or URA response reference<input disabled={!canRecord} value={providerReference} onChange={(event) => setProviderReference(event.target.value)} maxLength={512} className="field mt-1 w-full" placeholder="Optional sandbox reference; never enter credentials"/></label></div></div><button type="button" disabled={!canRecord || busy || !scenarioCode} className="app-btn-primary inline-flex gap-2 disabled:opacity-50" onClick={() => void save()}><Save className="w-4 h-4"/>{busy ? "Recording…" : "Record validation evidence"}</button></section>

    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden"><div className="p-5 border-b"><h2 className="font-semibold">Recent evidence for selected scenario</h2><p className="text-sm text-slate-600">Results are append-only. The latest recorded result drives readiness, while prior evidence remains available for audit.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm text-left"><thead className="bg-slate-50"><tr><th className="p-3">Outcome</th><th>Environment</th><th>Method</th><th>Notes</th><th>Evidence</th><th>Recorded</th></tr></thead><tbody>{evidenceRows.map((result) => <tr className="border-t align-top" key={result.id}><td className="p-3">{badge(result.outcome)}</td><td>{label(result.environment)}</td><td>{label(result.test_method)}</td><td className="max-w-md whitespace-pre-wrap py-3">{result.notes || "—"}</td><td className="max-w-xs break-all py-3">{result.evidence_reference || result.provider_response_reference || "—"}</td><td>{dateTime(result.executed_at)}</td></tr>)}{evidenceRows.length === 0 && <tr><td colSpan={6} className="p-5 text-center text-slate-500">No evidence has been recorded for this scenario.</td></tr>}</tbody></table></div></section>
    {message && <p className="text-sm text-slate-700">{message}</p>}
  </div>;
}

function StatusCard({ title, value, ok, detail }: { title: string; value: string; ok: boolean; detail: string }) {
  return <section className={`rounded-xl border p-5 ${ok ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}><p className="text-sm text-slate-600">{title}</p><p className="mt-2 text-lg font-semibold">{value}</p><p className="mt-2 text-xs text-slate-600">{detail}</p></section>;
}

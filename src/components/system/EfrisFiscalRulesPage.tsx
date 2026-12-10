import { useEffect, useState } from "react";
import { Pencil, Plus, Save, X } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/lib/supabase";

type Rule = { id: string; source_module: string; supply_event: string; document_type: string; fiscalisation_required: boolean; effective_from: string; effective_to: string | null; notes: string | null };
type RuleForm = { event: string; documentType: string; required: boolean; from: string; notes: string };
const initial = (): RuleForm => ({ event: "", documentType: "receipt", required: true, from: new Date().toISOString().slice(0, 10), notes: "" });

export function EfrisFiscalRulesPage() {
  const { user } = useAuth();
  const orgId = user?.organization_id;
  const [rules, setRules] = useState<Rule[]>([]);
  const [form, setForm] = useState<RuleForm>(initial);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const refresh = async () => {
    if (!orgId) return;
    const { data, error } = await supabase.from("efris_fiscalisation_rules").select("id,source_module,supply_event,document_type,fiscalisation_required,effective_from,effective_to,notes").eq("organization_id", orgId).order("effective_from", { ascending: false });
    setRules((data || []) as Rule[]);
    if (error) setMessage(error.message || "Unable to load fiscalisation rules.");
  };
  useEffect(() => { void refresh(); }, [orgId]);

  const cancelEdit = () => { setEditingId(null); setForm(initial()); setMessage(""); };
  const edit = (rule: Rule) => {
    setEditingId(rule.id);
    setForm({ event: rule.supply_event, documentType: rule.document_type, required: rule.fiscalisation_required, from: rule.effective_from, notes: rule.notes || "" });
    setMessage(`Editing ${rule.supply_event}.`);
  };
  const save = async () => {
    if (!orgId || !form.event.trim()) { setMessage("Enter an approved legal supply-event key."); return; }
    const payload = { source_module: "hotel_pos", supply_event: form.event.trim(), document_type: form.documentType, fiscalisation_required: form.required, effective_from: form.from, notes: form.notes.trim() || null };
    const request = editingId
      ? supabase.from("efris_fiscalisation_rules").update(payload).eq("id", editingId).eq("organization_id", orgId)
      : supabase.from("efris_fiscalisation_rules").insert({ organization_id: orgId, ...payload, created_by: user?.id ?? null });
    const { error } = await request;
    setMessage(error?.message ?? (editingId ? "Fiscalisation rule updated." : "Fiscalisation rule saved."));
    if (!error) { setEditingId(null); setForm(initial()); await refresh(); }
  };

  return <div className="max-w-5xl mx-auto p-6 md:p-8 space-y-6">
    <div><h1 className="text-2xl font-bold">Hotel POS fiscalisation rules</h1><p className="mt-2 text-sm text-slate-600">Enter only supply-event decisions approved by the business’s tax adviser or provider/URA guidance. BOAT will not infer a legal trigger from payment state.</p></div>
    <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Available hotel POS event keys: <code>hotel_pos_cash_sale_finalised</code>, <code>hotel_pos_credit_sale_finalised</code>, <code>hotel_pos_room_charge_finalised</code>, and <code>hotel_pos_settlement_recorded</code>. Configure only those that are legally applicable.</section>
    <section className="rounded-xl border border-slate-200 bg-white p-5"><div className="flex flex-wrap justify-between gap-3"><div><h2 className="font-semibold">{editingId ? "Edit fiscalisation rule" : "Add fiscalisation rule"}</h2>{editingId && <p className="text-sm text-amber-800 mt-1">For a rule already used by accepted fiscal documents, create a new effective-dated rule instead of rewriting the historic legal decision.</p>}</div>{editingId && <button type="button" className="border rounded-lg px-3 py-2 text-sm inline-flex items-center gap-2" onClick={cancelEdit}><X className="w-4 h-4"/>Cancel edit</button>}</div><div className="grid md:grid-cols-4 gap-3 mt-4"><Field label="Supply-event key" value={form.event} onChange={(event) => setForm((v) => ({ ...v, event }))}/><label className="text-sm font-medium flex flex-col gap-1"><span>Document type</span><select className="field" value={form.documentType} onChange={(e) => setForm((v) => ({ ...v, documentType: e.target.value }))}><option value="receipt">Receipt</option><option value="invoice">Invoice</option></select></label><Field label="Effective from" type="date" value={form.from} onChange={(from) => setForm((v) => ({ ...v, from }))}/><label className="self-end flex gap-2 text-sm"><input type="checkbox" checked={form.required} onChange={(e) => setForm((v) => ({ ...v, required: e.target.checked }))}/>Fiscalisation required</label></div><Field label="Approval note" value={form.notes} onChange={(notes) => setForm((v) => ({ ...v, notes }))}/><button type="button" className="app-btn-primary mt-4 inline-flex gap-2" onClick={() => void save()}>{editingId ? <><Save className="w-4 h-4"/>Save changes</> : <><Plus className="w-4 h-4"/>Add rule</>}</button>{message && <p className="text-sm mt-3">{message}</p>}</section>
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden"><table className="w-full text-sm"><thead className="bg-slate-50 text-left"><tr><th className="p-3">Supply event</th><th>Document</th><th>Decision</th><th>Effective</th><th>Note</th><th className="p-3">Action</th></tr></thead><tbody>{rules.map((rule) => <tr key={rule.id} className="border-t"><td className="p-3 font-mono text-xs">{rule.supply_event}</td><td>{rule.document_type}</td><td>{rule.fiscalisation_required ? "Required" : "Not required"}</td><td>{rule.effective_from}</td><td>{rule.notes || "-"}</td><td className="p-3"><button type="button" className="text-brand-700 inline-flex items-center gap-1" onClick={() => edit(rule)}><Pencil className="w-3.5 h-3.5"/>Edit</button></td></tr>)}{rules.length === 0 && <tr><td colSpan={6} className="p-5 text-slate-500">No approved hotel POS fiscalisation rules configured.</td></tr>}</tbody></table></section>
  </div>;
}

function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (value: string) => void; type?: string }) {
  return <label className="text-sm font-medium flex flex-col gap-1"><span>{label}</span><input className="field" type={type} value={value} onChange={(e) => onChange(e.target.value)}/></label>;
}

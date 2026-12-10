import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../contexts/AuthContext";
import { effectiveStockMovementInOut } from "../../lib/stockMovementEffective";
import { businessDayRangeForDateString, toBusinessDateString } from "../../lib/timezone";

type Row = Record<string, any>;
const qty = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 3 });

export function ManufacturingMaterialsReport({ fromDate, toDate, view = "balance" }: { fromDate: string; toDate: string; view?: "balance" | "production" | "movements" }) {
  const { user } = useAuth();
  const orgId = user?.organization_id;
  const [data, setData] = useState<{ org: string; products: Row[]; movements: Row[]; entries: Row[]; rawMaterialLedgerLines: Row[] } | null>(null);
  const [error, setError] = useState("");
  const [material, setMaterial] = useState("");
  const [finished, setFinished] = useState("");
  const [location, setLocation] = useState("");
  useEffect(() => {
    let cancelled = false;
    setData(null); setError("");
    setMaterial(""); setFinished(""); setLocation("");
    if (!orgId) { setError("Select an organisation to view this report."); return; }
    if (!fromDate || !toDate || fromDate > toDate) { setError("Choose a valid date range."); return; }
    async function read(table: string, columns: string) {
      const rows: Row[] = [];
      for (let offset = 0; ; offset += 1000) {
        let query = supabase.from(table).select(columns).eq("organization_id", orgId!).order("id").range(offset, offset + 999);
        if (table === "product_stock_movements") query = query.lt("movement_date", businessDayRangeForDateString(toDate)!.to.toISOString());
        if (table === "manufacturing_production_entries") query = query.gte("production_date", fromDate).lte("production_date", toDate);
        const result = await query;
        if (result.error) throw new Error(result.error.message);
        rows.push(...(result.data || []));
        if ((result.data || []).length < 1000) return rows;
      }
    }
    async function readRawMaterialLedger() {
      const { data: settings, error: settingsError } = await supabase
        .from("journal_gl_settings")
        .select("manufacturing_raw_materials_gl_account_id")
        .eq("organization_id", orgId!)
        .maybeSingle();
      if (settingsError) throw new Error(settingsError.message);
      const accountId = (settings as { manufacturing_raw_materials_gl_account_id?: string | null } | null)?.manufacturing_raw_materials_gl_account_id;
      if (!accountId) return [] as Row[];
      const rows: Row[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data: page, error: ledgerError } = await supabase
          .from("journal_entry_lines")
          .select("id,debit,credit,line_description,journal_entries!inner(id,entry_date,description,reference_type,organization_id,is_posted,is_deleted)")
          .eq("gl_account_id", accountId)
          .eq("journal_entries.organization_id", orgId!)
          .eq("journal_entries.is_posted", true)
          .eq("journal_entries.is_deleted", false)
          .lte("journal_entries.entry_date", toDate)
          .order("id")
          .range(offset, offset + 999);
        if (ledgerError) throw new Error(ledgerError.message);
        rows.push(...(page || []));
        if ((page || []).length < 1000) return rows;
      }
    }
    void Promise.all([
      read("products", "id,name,unit_of_measure,cost_price,manufacturing_item_type"),
      read("product_stock_movements", "id,product_id,movement_date,quantity_in,quantity_out,unit_cost,source_type,source_id,location,note"),
      read("manufacturing_production_entries", "id,product_id,product_name,production_date,produced_qty,scrap_qty,manual_serial_number"),
      readRawMaterialLedger(),
    ]).then(([products, movements, entries, rawMaterialLedgerLines]) => { if (!cancelled) setData({ org: orgId!, products, movements, entries, rawMaterialLedgerLines }); })
      .catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [orgId, fromDate, toDate]);
  const current = data?.org === orgId ? data : null;
  const materials = (current?.products || []).filter(p => ["raw_material", "consumable"].includes(p.manufacturing_item_type));
  const balances = useMemo(() => materials.filter(p => !material || p.id === material).map(p => {
    let opening = 0, purchased = 0, used = 0, other = 0, receivedQuantity = 0, receivedValue = 0;
    for (const m of current?.movements || []) {
      if (m.product_id !== p.id || (location && (m.location || "default") !== location)) continue;
      const { inQty, outQty } = effectiveStockMovementInOut(m);
      const net = inQty - outQty;
      const unitCost = Number(m.unit_cost ?? p.cost_price ?? 0) || 0;
      receivedQuantity += inQty;
      receivedValue += inQty * unitCost;
      if (toBusinessDateString(m.movement_date) < fromDate) opening += net;
      else if (m.source_type === "manufacturing_consumption") used -= net;
      else if (["bill", "grn", "purchase", "vendor_bill", "vendor_payment"].includes(String(m.source_type).toLowerCase())) purchased += net;
      else other += net;
    }
    const closing = opening + purchased - used + other;
    const weightedCost = receivedQuantity > 0 ? receivedValue / receivedQuantity : Number(p.cost_price || 0);
    return [p.name, p.unit_of_measure || "—", qty(opening), qty(purchased), qty(used), qty(other), qty(closing), weightedCost.toLocaleString(undefined, { maximumFractionDigits: 2 }), (closing * weightedCost).toLocaleString(undefined, { maximumFractionDigits: 2 })];
  }), [current, material, location, fromDate]);
  const detail: string[][] = [];
  for (const entry of current?.entries || []) {
    if (finished && entry.product_id !== finished) continue;
    const issues = current!.movements.filter(m => m.source_type === "manufacturing_consumption" && m.source_id === entry.id && (!material || m.product_id === material) && (!location || (m.location || "default") === location));
    const output = current!.products.find(p => p.id === entry.product_id);
    for (const m of issues) {
      const p = current!.products.find(p => p.id === m.product_id);
      const { inQty, outQty } = effectiveStockMovementInOut(m);
      detail.push([entry.production_date, entry.manual_serial_number || entry.id, entry.product_name, qty(Number(entry.produced_qty || 0)), output?.unit_of_measure || "—", qty(Number(entry.scrap_qty || 0)), p?.name || m.product_id, p?.unit_of_measure || "—", qty(outQty - inQty), qty(Number(m.unit_cost || 0)), qty((outQty - inQty) * Number(m.unit_cost || 0)), m.location || "default"]);
    }
    if (!issues.length && !material && !location) detail.push([entry.production_date, entry.manual_serial_number || entry.id, entry.product_name, qty(Number(entry.produced_qty || 0)), output?.unit_of_measure || "—", qty(Number(entry.scrap_qty || 0)), "No recorded material issue", "—", "—", "—", "—", "—"]);
  }
  const movementRows = useMemo(() => {
    const productById = new Map((current?.products || []).map((product) => [product.id, product]));
    const valuation = new Map<string, { quantity: number; receivedQuantity: number; receivedValue: number }>();
    for (const movement of current?.movements || []) {
      const { inQty, outQty } = effectiveStockMovementInOut(movement);
      const state = valuation.get(movement.product_id) || { quantity: 0, receivedQuantity: 0, receivedValue: 0 };
      const unitCost = Number(movement.unit_cost ?? productById.get(movement.product_id)?.cost_price ?? 0) || 0;
      state.quantity += inQty - outQty;
      state.receivedQuantity += inQty;
      state.receivedValue += inQty * unitCost;
      valuation.set(movement.product_id, state);
    }
    return (current?.movements || [])
      .filter((movement) => {
        const product = productById.get(movement.product_id);
        return product && ["raw_material", "consumable"].includes(product.manufacturing_item_type) && toBusinessDateString(movement.movement_date) >= fromDate && toBusinessDateString(movement.movement_date) <= toDate && (!material || movement.product_id === material) && (!location || (movement.location || "default") === location);
      })
      .sort((a, b) => String(b.movement_date).localeCompare(String(a.movement_date)))
      .map((movement) => {
        const product = productById.get(movement.product_id)!;
        const { inQty, outQty } = effectiveStockMovementInOut(movement);
        const state = valuation.get(movement.product_id)!;
        const weightedAverage = state.receivedQuantity > 0 ? state.receivedValue / state.receivedQuantity : Number(product.cost_price || 0);
        const movementCost = Number(movement.unit_cost ?? product.cost_price ?? 0) || 0;
        return [
          toBusinessDateString(movement.movement_date),
          product.name,
          String(movement.source_type || "manual").replaceAll("_", " "),
          qty(inQty),
          qty(outQty),
          movementCost.toLocaleString(undefined, { maximumFractionDigits: 2 }),
          ((inQty - outQty) * movementCost).toLocaleString(undefined, { maximumFractionDigits: 2 }),
          weightedAverage.toLocaleString(undefined, { maximumFractionDigits: 2 }),
          movement.location || "default",
          movement.note || "—",
        ];
      });
  }, [current, fromDate, toDate, material, location]);
  const movementValuation = useMemo(() => {
    const productById = new Map((current?.products || []).map((product) => [product.id, product]));
    const valuation = new Map<string, { quantity: number; receivedQuantity: number; receivedValue: number }>();
    for (const movement of current?.movements || []) {
      const product = productById.get(movement.product_id);
      if (!product || !["raw_material", "consumable"].includes(product.manufacturing_item_type) || (material && movement.product_id !== material) || (location && (movement.location || "default") !== location)) continue;
      const { inQty, outQty } = effectiveStockMovementInOut(movement);
      const state = valuation.get(movement.product_id) || { quantity: 0, receivedQuantity: 0, receivedValue: 0 };
      const unitCost = Number(movement.unit_cost ?? product.cost_price ?? 0) || 0;
      state.quantity += inQty - outQty;
      state.receivedQuantity += inQty;
      state.receivedValue += inQty * unitCost;
      valuation.set(movement.product_id, state);
    }
    let quantity = 0, value = 0;
    valuation.forEach((state) => {
      quantity += state.quantity;
      value += state.quantity * (state.receivedQuantity > 0 ? state.receivedValue / state.receivedQuantity : 0);
    });
    return { quantity, value };
  }, [current, material, location]);
  const reconciliation = useMemo(() => {
    const glBalance = (current?.rawMaterialLedgerLines || []).reduce((sum, line) => sum + Number(line.debit || 0) - Number(line.credit || 0), 0);
    const adjustments = (current?.rawMaterialLedgerLines || [])
      .filter((line) => {
        const header = line.journal_entries as Row | null;
        return ["manual", "stock_adjustment"].includes(String(header?.reference_type || "").toLowerCase());
      })
      .sort((a, b) => String((b.journal_entries as Row | null)?.entry_date || "").localeCompare(String((a.journal_entries as Row | null)?.entry_date || "")))
      .map((line) => {
        const header = line.journal_entries as Row | null;
        const impact = Number(line.debit || 0) - Number(line.credit || 0);
        return [String(header?.entry_date || ""), String(header?.id || ""), String(header?.reference_type || "").replaceAll("_", " "), String(header?.description || line.line_description || "—"), impact.toLocaleString(undefined, { maximumFractionDigits: 2 })];
      });
    return { glBalance, difference: movementValuation.value - glBalance, adjustments };
  }, [current, movementValuation.value]);
  const select = (label: string, value: string, change: (value: string) => void, options: Row[]) => <label className="text-sm">{label}<select className="block mt-1 border rounded-lg p-2" value={value} onChange={e => change(e.target.value)}><option value="">All</option>{options.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>;
  if (error) return <p role="alert" className="p-4 bg-red-50 text-red-700">{error}</p>;
  if (!current) return <p className="p-4">Loading material and production reports…</p>;
  return <section className="space-y-4">
    <div className="flex flex-wrap gap-4">{select("Raw material / consumable", material, setMaterial, materials)}{view === "production" && select("Finished item", finished, setFinished, current.products.filter(p => current.entries.some(e => e.product_id === p.id)))}{select("Stock location", location, setLocation, [...new Set(current.movements.map(m => m.location || "default"))].map(id => ({ id, name: id })))}</div>
    {view === "balance" && <>
    <ReportTable title="Raw material balance" headers={["Raw material", "Unit", "Opening balance", "Purchased / received", "Used for production", "Other net movements", "Closing balance", "Weighted avg. unit cost", "Closing stock value"]} rows={balances} />
    <p className="text-xs text-slate-500">Closing balance at the end of {toDate} = opening balance + purchases − production usage + other net movements. Closing stock value uses the same weighted-average receipt cost as Stock Summary. Opening balance includes all recorded movements before {fromDate}. Purchases reflect stock receipts. Other movements include adjustments, transfers and non-production issues. Quantities are in each item's stock unit.</p>
    </>}
    {view === "production" && <>
    <ReportTable title="Finished items and raw materials used" headers={["Date", "Batch / serial", "Finished item", "Amount produced", "Output unit", "Scrap quantity", "Raw material", "Material unit", "Raw material used", "Issue unit cost", "Material cost", "Location"]} rows={detail} />
    <p className="text-xs text-slate-500">One row per recorded material issue. Output and scrap quantities repeat for each material in a batch; do not sum these columns across material rows.</p>
    </>}
    {view === "movements" && <>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-lg border bg-slate-50 p-3"><p className="text-xs text-slate-500">Actual quantity on hand at {toDate}</p><p className="mt-1 font-semibold tabular-nums">{qty(movementValuation.quantity)}</p></div>
      <div className="rounded-lg border bg-slate-50 p-3"><p className="text-xs text-slate-500">Stock Summary weighted-average value at {toDate}</p><p className="mt-1 font-semibold tabular-nums">{movementValuation.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p></div>
      <div className="rounded-lg border bg-slate-50 p-3"><p className="text-xs text-slate-500">Raw Materials GL balance at {toDate}</p><p className="mt-1 font-semibold tabular-nums">{reconciliation.glBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p></div>
      <div className={`rounded-lg border p-3 ${Math.abs(reconciliation.difference) < 0.01 ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}><p className="text-xs text-slate-500">Unreconciled difference</p><p className="mt-1 font-semibold tabular-nums">{reconciliation.difference.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p></div>
    </div>
    <ReportTable title="Raw material movements" headers={["Date", "Raw material", "Source", "In", "Out", "Movement unit cost", "Movement value", "Stock Summary weighted cost", "Location", "Note"]} rows={movementRows} />
    <ReportTable title="Raw Materials GL adjustment entries" headers={["Date", "Journal", "Source", "Description", "GL impact"]} rows={reconciliation.adjustments} />
    <p className="text-xs text-slate-500">This is the actual stock-movement ledger used by Stock Summary. The difference is Stock Summary weighted-average value less the mapped Raw Materials GL balance. Manual and stock-adjustment journals are shown separately because they commonly explain a stock/GL mismatch.</p>
    </>}
  </section>;
}

function ReportTable({ title, headers, rows }: { title: string; headers: string[]; rows: string[][] }) {
  const download = () => {
    const csv = [headers, ...rows].map(row => row.map(value => `"${(/^[=+@-]/.test(value) ? "'" : "") + value.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `${title}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return <div className="border rounded-lg bg-white overflow-hidden"><div className="p-4 flex justify-between"><h2 className="font-semibold">{title}</h2><button onClick={download} className="text-sm text-emerald-700">Export CSV</button></div><div className="overflow-x-auto"><table className="min-w-full text-sm"><thead className="bg-slate-50"><tr>{headers.map(h => <th key={h} className="p-3 text-left whitespace-nowrap">{h}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i} className="border-t">{row.map((v, j) => <td key={j} className="p-3 whitespace-nowrap tabular-nums">{v}</td>)}</tr>)}{!rows.length && <tr><td colSpan={headers.length} className="p-6 text-center text-slate-500">No records for the selected filters.</td></tr>}</tbody></table></div></div>;
}

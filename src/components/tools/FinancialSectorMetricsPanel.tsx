import { useMemo, useState } from "react";

type Sector = "sacco" | "hotel" | "school" | "manufacturing";
type Metric = { label: string; numerator: string; denominator: string; suffix: string; formula: string };
const METRICS: Record<Sector, Metric[]> = {
  sacco: [
    { label: "Portfolio at risk", numerator: "Portfolio at risk", denominator: "Gross loan portfolio", suffix: "%", formula: "Portfolio at risk ÷ Gross loan portfolio × 100" },
    { label: "Operational self-sufficiency", numerator: "Operating revenue", denominator: "Operating expense", suffix: "%", formula: "Operating revenue ÷ Operating expense × 100" },
    { label: "Cost-to-income ratio", numerator: "Operating expense", denominator: "Operating income", suffix: "%", formula: "Operating expense ÷ Operating income × 100" },
  ],
  hotel: [
    { label: "Occupancy rate", numerator: "Occupied room nights", denominator: "Available room nights", suffix: "%", formula: "Occupied room nights ÷ Available room nights × 100" },
    { label: "Average daily rate", numerator: "Room revenue", denominator: "Occupied room nights", suffix: "", formula: "Room revenue ÷ Occupied room nights" },
    { label: "Revenue per available room", numerator: "Room revenue", denominator: "Available room nights", suffix: "", formula: "Room revenue ÷ Available room nights" },
  ],
  school: [
    { label: "Fees collection efficiency", numerator: "Fees collected", denominator: "Fees billed", suffix: "%", formula: "Fees collected ÷ Fees billed × 100" },
    { label: "Revenue per student", numerator: "Revenue", denominator: "Students", suffix: "", formula: "Revenue ÷ Students" },
    { label: "Staff cost ratio", numerator: "Staff costs", denominator: "Revenue", suffix: "%", formula: "Staff costs ÷ Revenue × 100" },
  ],
  manufacturing: [
    { label: "Capacity utilisation", numerator: "Actual output", denominator: "Practical capacity", suffix: "%", formula: "Actual output ÷ Practical capacity × 100" },
    { label: "Material yield", numerator: "Good output", denominator: "Material input", suffix: "%", formula: "Good output ÷ Material input × 100" },
    { label: "Production cost per unit", numerator: "Production cost", denominator: "Units produced", suffix: "", formula: "Production cost ÷ Units produced" },
  ],
};
const LABELS: Record<Sector, string> = { sacco: "SACCO & lending", hotel: "Hotels", school: "Schools", manufacturing: "Manufacturing" };

export function FinancialSectorMetricsPanel() {
  const [sector, setSector] = useState<Sector>("sacco"); const [values, setValues] = useState<Record<string, number>>({});
  const fields = useMemo(() => [...new Set(METRICS[sector].flatMap((metric) => [metric.numerator, metric.denominator]))], [sector]);
  const setValue = (field: string, value: string) => setValues((current) => ({ ...current, [field]: Number(value) || 0 }));
  return <section className="mt-5 rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">Sector metrics</h2><p className="mt-1 text-sm text-slate-500">Calculated only from the figures entered below.</p></div><select value={sector} onChange={(event) => setSector(event.target.value as Sector)} className="rounded border border-slate-300 p-2 text-sm">{(Object.keys(LABELS) as Sector[]).map((key) => <option key={key} value={key}>{LABELS[key]}</option>)}</select></div><div className="mt-4 grid gap-3 md:grid-cols-3">{fields.map((field) => <label key={field} className="text-xs font-medium text-slate-600">{field}<input type="number" min="0" step="0.01" value={values[field] || ""} onChange={(event) => setValue(field, event.target.value)} className="mt-1 w-full rounded border border-slate-300 p-2 text-sm text-slate-900" /></label>)}</div><div className="mt-4 grid gap-3 md:grid-cols-3">{METRICS[sector].map((metric) => { const denominator = values[metric.denominator] || 0; const raw = denominator ? (values[metric.numerator] || 0) / denominator : null; const displayed = raw === null ? "Not available" : metric.suffix === "%" ? `${(raw * 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%` : raw.toLocaleString(undefined, { maximumFractionDigits: 2 }); return <div key={metric.label} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{metric.label}</p><p className="mt-1 text-xl font-bold text-slate-900">{displayed}</p><p className="mt-1 text-xs text-slate-500">{metric.formula}</p></div>; })}</div></section>;
}

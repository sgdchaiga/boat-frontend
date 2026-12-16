import { useMemo, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  Calculator,
  CheckCircle2,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { ToolkitProjectsPanel } from "./ToolkitProjectsPanel";

type Tool = {
  id: string;
  title: string;
  description: string;
  category: "Document tools" | "Accounting tools" | "Analysis & assurance" | "Management tools";
  page?: string;
  status: "Available" | "In development";
  icon: typeof FileText;
};

const TOOLS: Tool[] = [
  { id: "convert", title: "BOAT Convert", description: "Convert, extract and review financial documents.", category: "Document tools", page: "boat_convert", status: "Available", icon: FileOutput },
  { id: "docscan", title: "BOAT DocScan", description: "Capture, classify and review business documents.", category: "Document tools", page: "boat_docscan", status: "Available", icon: FileText },
  { id: "dataclean", title: "BOAT DataClean", description: "Clean, transform and map imported datasets.", category: "Accounting tools", page: "boat_dataclean", status: "Available", icon: FileSpreadsheet },
  { id: "reconcile", title: "BOAT Reconcile", description: "Match bank, cash, mobile money and ledger records.", category: "Accounting tools", page: "boat_reconcile", status: "Available", icon: CheckCircle2 },
  { id: "analyst", title: "Financial Analyst", description: "Explore ratios, trends and budget performance.", category: "Analysis & assurance", page: "boat_financial_analyst", status: "Available", icon: BarChart3 },
  { id: "accounts", title: "Accounts Production", description: "Prepare and validate core financial statements.", category: "Accounting tools", page: "boat_financial_statements", status: "Available", icon: FileText },
  { id: "reports", title: "Report Builder", description: "Create professional, source-linked reports.", category: "Management tools", page: "boat_report_builder", status: "Available", icon: FileOutput },
  { id: "forecast", title: "BOAT Forecast", description: "Build scenarios and financial models.", category: "Analysis & assurance", page: "financial_modelling_studio", status: "Available", icon: Sparkles },
  { id: "verify", title: "BOAT Verify", description: "Review transactions with transparent assurance rules.", category: "Analysis & assurance", page: "boat_verify", status: "Available", icon: ShieldCheck },
  { id: "audit", title: "BOAT Audit", description: "Plan engagements and track evidence-led findings.", category: "Analysis & assurance", page: "boat_audit", status: "Available", icon: ShieldCheck },
  { id: "manager", title: "BOAT Manager", description: "Use practical business and finance calculators.", category: "Management tools", page: "boat_manager", status: "Available", icon: Calculator },
  { id: "compliance", title: "Tax & Compliance", description: "Maintain reviewed rules and compliance reminders.", category: "Management tools", page: "boat_compliance", status: "Available", icon: ShieldCheck },
  { id: "tasks", title: "BOAT Tasks", description: "Plan, assign and track recurring professional work.", category: "Management tools", page: "boat_tasks", status: "Available", icon: FileText },
  { id: "forms", title: "BOAT Forms", description: "Design business forms before connecting workflows.", category: "Management tools", page: "boat_forms", status: "Available", icon: FileText },
  { id: "assistant", title: "BOAT Assistant", description: "Use safe, consent-led interpretation assistance.", category: "Management tools", page: "boat_assistant", status: "Available", icon: Sparkles },
];

const RECENT_KEY = "boat.toolkit.recent.v1";
const FAVOURITES_KEY = "boat.toolkit.favourites.v1";

function readStringList(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

export function BusinessToolkitDashboard({ onNavigate }: { onNavigate: (page: string) => void }) {
  const [query, setQuery] = useState("");
  const [favourites, setFavourites] = useState(() => readStringList(FAVOURITES_KEY));
  const [recent, setRecent] = useState(() => readStringList(RECENT_KEY));
  const visibleTools = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return normalized ? TOOLS.filter((tool) => `${tool.title} ${tool.description} ${tool.category}`.toLowerCase().includes(normalized)) : TOOLS;
  }, [query]);

  const useTool = (tool: Tool) => {
    const nextRecent = [tool.id, ...recent.filter((id) => id !== tool.id)].slice(0, 6);
    setRecent(nextRecent);
    localStorage.setItem(RECENT_KEY, JSON.stringify(nextRecent));
    if (tool.page) onNavigate(tool.page);
  };
  const useToolById = (id: string) => {
    const tool = TOOLS.find((item) => item.id === id);
    if (tool) useTool(tool);
  };
  const toggleFavourite = (id: string) => {
    const next = favourites.includes(id) ? favourites.filter((item) => item !== id) : [...favourites, id];
    setFavourites(next);
    localStorage.setItem(FAVOURITES_KEY, JSON.stringify(next));
  };
  const recentTools = recent.map((id) => TOOLS.find((tool) => tool.id === id)).filter((tool): tool is Tool => Boolean(tool));

  return <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
    <header className="rounded-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 p-6 text-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-medium text-indigo-200">BOAT Business Toolkit</p><h1 className="mt-1 text-3xl font-bold">Professional work, in one workspace.</h1><p className="mt-2 max-w-2xl text-sm text-slate-300">Start with BOAT data or bring your client’s documents and spreadsheets. Sources remain reviewable before anything reaches the books.</p></div><div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-100"><ShieldCheck className="mr-1 inline h-4 w-4" />Source-preserving workflow</div></div>
      <label className="mt-5 flex max-w-xl items-center gap-2 rounded-xl bg-white px-3 py-2 text-slate-700 shadow-sm"><Search className="h-5 w-5 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} className="w-full bg-transparent text-sm outline-none" placeholder="Search tools, for example reconciliation or PDF" /></label>
    </header>

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <QuickAction label="Convert a document" description="Extract a bank statement or turn Office files into PDF." icon={FileOutput} onClick={() => useToolById("convert")} />
      <QuickAction label="Reconcile transactions" description="Compare a statement against BOAT’s ledger." icon={CheckCircle2} onClick={() => useToolById("reconcile")} />
      <QuickAction label="Close the period" description="Review statements and close checks." icon={FileText} onClick={() => useToolById("accounts")} />
      <QuickAction label="Open a model" description="Run forecasts and scenarios." icon={Sparkles} onClick={() => useToolById("forecast")} />
    </section>

    <ToolkitProjectsPanel />

    {recentTools.length > 0 && <section><h2 className="mb-3 text-lg font-bold text-slate-900">Recently used</h2><div className="flex flex-wrap gap-2">{recentTools.map((tool) => <button key={tool.id} type="button" onClick={() => useTool(tool)} className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 hover:border-indigo-300 hover:text-indigo-700">{tool.title}</button>)}</div></section>}

    {(["Document tools", "Accounting tools", "Analysis & assurance", "Management tools"] as const).map((category) => {
      const tools = visibleTools.filter((tool) => tool.category === category);
      if (!tools.length) return null;
      return <section key={category}><h2 className="mb-3 text-lg font-bold text-slate-900">{category}</h2><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{tools.map((tool) => <ToolCard key={tool.id} tool={tool} favourite={favourites.includes(tool.id)} onFavourite={() => toggleFavourite(tool.id)} onUse={() => useTool(tool)} />)}</div></section>;
    })}
    {!visibleTools.length && <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">No toolkit tools match “{query}”.</p>}
    <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600"><div className="flex gap-3"><FolderKanban className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" /><div><strong className="text-slate-900">Projects and shared processing are being introduced next.</strong><p className="mt-1">This first workspace links the existing, production-ready tools while BOAT adds versioned datasets, project lineage and background processing.</p></div></div></section>
  </div>;
}

function QuickAction({ label, description, icon: Icon, onClick }: { label: string; description: string; icon: typeof FileText; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="group rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-indigo-300 hover:shadow"><Icon className="h-5 w-5 text-indigo-600" /><p className="mt-3 font-semibold text-slate-900">{label}</p><p className="mt-1 text-xs text-slate-500">{description}</p></button>;
}

function ToolCard({ tool, favourite, onFavourite, onUse }: { tool: Tool; favourite: boolean; onFavourite: () => void; onUse: () => void }) {
  const Icon = tool.icon;
  return <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div className="rounded-lg bg-indigo-50 p-2 text-indigo-700"><Icon className="h-5 w-5" /></div><button type="button" onClick={onFavourite} className={`text-sm ${favourite ? "text-amber-600" : "text-slate-400 hover:text-amber-600"}`} aria-label={`Toggle ${tool.title} favourite`}>{favourite ? "★" : "☆"}</button></div><div className="mt-4 flex items-center gap-2"><h3 className="font-bold text-slate-900">{tool.title}</h3><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${tool.status === "Available" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{tool.status}</span></div><p className="mt-2 min-h-10 text-sm text-slate-600">{tool.description}</p><button type="button" onClick={onUse} disabled={!tool.page} className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 enabled:hover:text-indigo-900 disabled:cursor-not-allowed disabled:text-slate-400">{tool.page ? "Open tool" : "Coming soon"}<ArrowRight className="h-4 w-4" /></button></article>;
}

import type { FC } from "react";
import { BarChart3, BookOpenCheck, Building2, FileSpreadsheet, Landmark, Scale, ShieldCheck, WalletCards } from "lucide-react";
import { PageNotes } from "@/components/common/PageNotes";

type NavigateFn = (page: string, state?: Record<string, unknown>) => void;

interface SaccoFinancialSummariesPageProps {
  navigate?: NavigateFn;
}

/** SACCO reporting workspace. Ledger statements remain the source of truth; the
 * workspace brings the supporting portfolio and period-close evidence together. */
const SaccoFinancialSummariesPage: FC<SaccoFinancialSummariesPageProps> = ({ navigate }) => {
  const statements: { title: string; subtitle: string; page: string; icon: typeof Scale }[] = [
    { title: "Trial balance", subtitle: "Review every posted GL account and confirm debits equal credits.", page: "accounting_trial", icon: Scale },
    { title: "Income statement", subtitle: "Interest, fee income, operating costs and the period surplus or deficit.", page: "accounting_income", icon: BarChart3 },
    { title: "Statement of financial position", subtitle: "Assets, member savings liabilities, fixed deposits and equity as at a selected date.", page: "accounting_balance", icon: Landmark },
    { title: "Cash flow", subtitle: "Operating, investing and financing movements from posted journals.", page: "accounting_cashflow", icon: WalletCards },
  ];
  const controls: { title: string; subtitle: string; page: string; icon: typeof Scale }[] = [
    { title: "General ledger & journals", subtitle: "Drill into the entries supporting every line in a statement.", page: "accounting_gl", icon: BookOpenCheck },
    { title: "Financial close", subtitle: "Lock a completed period before issuing board or regulator reports.", page: "financial_close_workspace", icon: ShieldCheck },
    { title: "Annual accounts", subtitle: "Board-ready statement pack with PDF and Excel export from posted BOAT balances.", page: "sacco_annual_accounts", icon: FileSpreadsheet },
  ];

  return (
    <div className="space-y-6 max-w-6xl px-4 sm:px-0">
      <div className="rounded-2xl bg-slate-950 p-5 text-white shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
        <FileSpreadsheet className="text-emerald-600" size={26} aria-hidden />
        <h1 className="text-2xl font-bold">Financial statements</h1>
        </div>
        <p className="mt-2 max-w-3xl text-sm text-slate-300">A SACCO reporting workspace for posted GL statements, closed-period evidence, portfolio risk and annual accounts. Choose the same as-at date in each statement when preparing a pack.</p>
        <PageNotes ariaLabel="Financial summaries help">
          <p className="text-sm text-slate-700">Only posted journals flow into the statutory statements. Savings and loan imports must be posted to their mapped GL accounts before they appear here.</p>
        </PageNotes>
      </div>

      <section><div className="mb-3"><h2 className="font-bold text-slate-900">Core financial statements</h2><p className="text-sm text-slate-600">Use these for management, audit and regulator reporting.</p></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {statements.map((x) => {
          const Icon = x.icon;
          return (
          <button
            key={x.page}
            type="button"
            onClick={() => navigate?.(x.page)}
            className="text-left rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-emerald-300 hover:bg-emerald-50/40 transition flex gap-3"
          >
            <div className="rounded-lg bg-emerald-600/10 p-2 h-fit shrink-0">
              <Icon className="text-emerald-700 w-5 h-5" />
            </div>
            <div>
              <p className="font-semibold text-slate-900">{x.title}</p>
              <p className="text-sm text-slate-600 mt-0.5">{x.subtitle}</p>
            </div>
          </button>
        );})}
      </div></section>

      <section className="grid gap-5 lg:grid-cols-2"><div className="rounded-xl border border-slate-200 bg-white p-5"><div className="flex items-center gap-2"><Building2 className="h-5 w-5 text-emerald-700"/><h2 className="font-bold text-slate-900">SACCO portfolio evidence</h2></div><p className="mt-1 text-sm text-slate-600">Reconcile statements to member and credit risk records before close.</p><div className="mt-4 grid gap-2 sm:grid-cols-2"><button onClick={() => navigate?.("sacco_loan_reports", { loanReportTab: "summary" })} className="app-btn-secondary justify-start">Loan portfolio & ageing</button><button onClick={() => navigate?.("sacco_savings_reports")} className="app-btn-secondary justify-start">Savings balances & movements</button><button onClick={() => navigate?.("sacco_loan_provisioning")} className="app-btn-secondary justify-start">Monthly provisions</button><button onClick={() => navigate?.("sacco_performance_dashboard")} className="app-btn-secondary justify-start">Prudential ratios</button></div></div><div className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-bold text-amber-950">Period-close checklist</h2><ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-amber-950"><li>Reconcile cashbook, bank, savings, loans and fixed deposits.</li><li>Post approved accruals, provisions and opening-balance journals.</li><li>Review Trial Balance, then close the period.</li><li>Issue statements, ratios and annual accounts from the closed period.</li></ol></div></section>

      <section><div className="mb-3"><h2 className="font-bold text-slate-900">Close, audit and board pack</h2><p className="text-sm text-slate-600">Controls that make the statements traceable.</p></div><div className="grid gap-3 sm:grid-cols-3">{controls.map((x) => { const Icon=x.icon; return <button key={x.page} type="button" onClick={() => navigate?.(x.page)} className="flex gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-emerald-300"><Icon className="h-5 w-5 shrink-0 text-slate-700"/><span><span className="block font-semibold text-slate-900">{x.title}</span><span className="mt-1 block text-sm text-slate-600">{x.subtitle}</span></span></button>; })}</div></section>
    </div>
  );
};

export default SaccoFinancialSummariesPage;

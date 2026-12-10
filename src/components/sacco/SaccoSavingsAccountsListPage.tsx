import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownAZ, ArrowUpAZ, Check, ChevronDown, ChevronRight, ClipboardList, Loader2, Pencil, RefreshCw, Search, X } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/lib/supabase";
import { SACCOPRO_PAGE } from "@/lib/saccoproPages";
import { PageNotes } from "@/components/common/PageNotes";
import {
  fetchSavingsAccountsList,
  type SaccoSavingsAccountListRow,
} from "@/lib/saccoSavingsAccountsList";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = supabase as any;

function fmtUgx(n: number): string {
  return `UGX ${Math.round(Number(n) || 0).toLocaleString("en-UG")}`;
}

function fmtText(v: string | null | undefined): string {
  const s = v?.trim();
  return s ? s : "—";
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  return String(v).slice(0, 10);
}

function fmtDateTime(v: string | null | undefined): string {
  if (!v) return "—";
  try {
    return new Date(v).toLocaleString();
  } catch {
    return String(v);
  }
}

const fieldLabel = "text-[10px] font-semibold uppercase tracking-wide text-slate-500";
const fieldVal = "text-sm text-slate-900 break-words";

type SaccoSavingsAccountsListPageProps = {
  onNavigate?: (page: string, state?: Record<string, unknown>) => void;
};

type SortKey = "account" | "product" | "member" | "balance" | "status" | "opened";
type StatusFilter = "all" | "active" | "inactive";
type OpeningDateImportRow = { accountNumber: string; openingDate: string; error?: string };

const compareText = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").localeCompare(b ?? "", undefined, { numeric: true, sensitivity: "base" });

const parseCsvLine = (line: string) => {
  const cells: string[] = [];
  let value = ""; let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') { if (quoted && line[i + 1] === '"') { value += '"'; i += 1; } else quoted = !quoted; }
    else if (char === "," && !quoted) { cells.push(value.trim()); value = ""; }
    else value += char;
  }
  cells.push(value.trim());
  return cells;
};

const normalizeOpeningDate = (value: unknown): string | null => {
  const raw = String(value ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T00:00:00Z`);
    return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw ? null : raw;
  }
  const match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (!match) return null;
  const [, day, month, yearInput] = match;
  const year = yearInput.length === 2 ? `20${yearInput}` : yearInput;
  const candidate = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const parsed = new Date(`${candidate}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== candidate ? null : candidate;
};

export function SaccoSavingsAccountsListPage({ onNavigate }: SaccoSavingsAccountsListPageProps) {
  const { user } = useAuth();
  const orgId = user?.organization_id ?? null;

  const [rows, setRows] = useState<SaccoSavingsAccountListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [productFilter, setProductFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [balanceFilter, setBalanceFilter] = useState<"all" | "positive" | "zero">("all");
  const [sortKey, setSortKey] = useState<SortKey>("account");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [accountNumberDraft, setAccountNumberDraft] = useState("");
  const [openingDateDraft, setOpeningDateDraft] = useState("");
  const [savingAcctNo, setSavingAcctNo] = useState(false);
  const [openingDateImport, setOpeningDateImport] = useState<OpeningDateImportRow[]>([]);
  const [applyingOpeningDates, setApplyingOpeningDates] = useState(false);
  const [openingDateProgress, setOpeningDateProgress] = useState<{ completed: number; total: number } | null>(null);

  const load = useCallback(async () => {
    if (!orgId) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchSavingsAccountsList(orgId);
      setRows(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load savings accounts");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (editingAccountId && expandedId !== editingAccountId) {
      setEditingAccountId(null);
      setAccountNumberDraft("");
      setOpeningDateDraft("");
    }
  }, [expandedId, editingAccountId]);

  const startEditAccountNumber = (r: SaccoSavingsAccountListRow) => {
    setEditingAccountId(r.id);
    setAccountNumberDraft(r.account_number);
    setOpeningDateDraft((r.date_account_opened ?? r.created_at).slice(0, 10));
  };

  const cancelEditAccountNumber = () => {
    setEditingAccountId(null);
    setAccountNumberDraft("");
    setOpeningDateDraft("");
  };

  const saveAccountNumber = async () => {
    if (!orgId || !editingAccountId) return;
    const next = accountNumberDraft.trim();
    if (!next) {
      alert("Account number is required.");
      return;
    }
    if (!openingDateDraft) {
      alert("Enter the date the account was originally opened.");
      return;
    }
    setSavingAcctNo(true);
    try {
      const { error } = await sb
        .from("sacco_member_savings_accounts")
        .update({ account_number: next, date_account_opened: openingDateDraft })
        .eq("id", editingAccountId)
        .eq("organization_id", orgId);
      if (error) throw error;
      cancelEditAccountNumber();
      await load();
    } catch (e) {
      alert(
        e instanceof Error
          ? e.message
          : "Could not update the account details. The account number must be unique within your organization."
      );
    } finally {
      setSavingAcctNo(false);
    }
  };

  const productCodes = useMemo(
    () => Array.from(new Set(rows.map((r) => r.savings_product_code).filter(Boolean))).sort(compareText),
    [rows]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = rows.filter((r) => {
      if (productFilter !== "all" && r.savings_product_code !== productFilter) return false;
      if (statusFilter !== "all" && r.is_active !== (statusFilter === "active")) return false;
      if (balanceFilter === "positive" && Number(r.balance) <= 0) return false;
      if (balanceFilter === "zero" && Number(r.balance) !== 0) return false;
      if (!q) return true;
      const mem = r.sacco_members;
      const hay = [
        r.account_number,
        r.savings_product_code,
        r.sub_account,
        mem?.member_number,
        mem?.full_name,
        r.client_no,
        r.client_full_name,
        r.telephone,
        r.email,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    return [...matched].sort((a, b) => {
      const aMember = a.sacco_members?.full_name ?? a.client_full_name;
      const bMember = b.sacco_members?.full_name ?? b.client_full_name;
      const result = sortKey === "balance"
        ? Number(a.balance) - Number(b.balance)
        : sortKey === "status"
          ? Number(a.is_active) - Number(b.is_active)
          : sortKey === "member"
            ? compareText(aMember, bMember)
            : sortKey === "opened"
              ? compareText(a.date_account_opened ?? a.created_at, b.date_account_opened ?? b.created_at)
              : sortKey === "product"
                ? compareText(a.savings_product_code, b.savings_product_code)
                : compareText(a.account_number, b.account_number);
      return sortDirection === "asc" ? result : -result;
    });
  }, [rows, query, productFilter, statusFilter, balanceFilter, sortKey, sortDirection]);

  const selectSort = (key: SortKey) => {
    if (key === sortKey) setSortDirection((value) => (value === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDirection(key === "balance" ? "desc" : "asc");
    }
  };

  const loadOpeningDateFile = async (file: File | undefined) => {
    if (!file) return;
    setOpeningDateProgress(null);
    let importRows: Record<string, unknown>[] = [];
    try {
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        const XLSX = await import("xlsx");
        const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
        const firstSheet = workbook.SheetNames[0];
        if (!firstSheet) throw new Error("The workbook has no worksheet.");
        importRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet], { defval: "", raw: false });
      } else {
        const lines = (await file.text()).split(/\r?\n/).filter((line) => line.trim());
        if (lines.length < 2) throw new Error("The file needs a header and at least one account row.");
        const headers = parseCsvLine(lines[0]).map((header) => header.trim().toLowerCase().replace(/\s+/g, "_"));
        importRows = lines.slice(1).map((line) => Object.fromEntries(headers.map((header, index) => [header, parseCsvLine(line)[index] ?? ""])));
      }
    } catch (cause) { setOpeningDateImport([{ accountNumber: "", openingDate: "", error: cause instanceof Error ? cause.message : "Could not read the file." }]); return; }
    if (importRows.length === 0) { setOpeningDateImport([{ accountNumber: "", openingDate: "", error: "The first worksheet has no account rows." }]); return; }
    const headers = Object.keys(importRows[0]).map((header) => header.trim().toLowerCase().replace(/\s+/g, "_"));
    const accountIndex = headers.findIndex((header) => ["account_number", "account", "account_no"].includes(header));
    const dateIndex = headers.findIndex((header) => ["date_account_opened", "opening_date", "date_opened"].includes(header));
    if (accountIndex < 0 || dateIndex < 0) { setOpeningDateImport([{ accountNumber: "", openingDate: "", error: "Use headers account_number and date_account_opened." }]); return; }
    const knownAccounts = new Set(rows.map((row) => row.account_number.trim()));
    const seen = new Set<string>();
    setOpeningDateImport(importRows.map((row) => {
      const values = Object.entries(row).reduce<Record<string, unknown>>((out, [key, value]) => ({ ...out, [key.trim().toLowerCase().replace(/\s+/g, "_")]: value }), {});
      const accountNumber = String(values[headers[accountIndex]] ?? "").trim(); const openingDate = normalizeOpeningDate(values[headers[dateIndex]]) ?? "";
      const error = !accountNumber || !openingDate ? "Account number and a valid opening date are required." : seen.has(accountNumber) ? "Duplicate account number in this file." : !knownAccounts.has(accountNumber) ? "Account number was not found in this organization." : undefined;
      seen.add(accountNumber); return { accountNumber, openingDate, error };
    }));
  };

  const applyOpeningDateImport = async () => {
    const validRows = openingDateImport.filter((row) => !row.error);
    if (!orgId || validRows.length === 0) return;
    if (!window.confirm(`Update the opening date for ${validRows.length} validated savings account(s)? Rows with validation issues will not be changed. Balances and account numbers will not change.`)) return;
    setApplyingOpeningDates(true);
    setOpeningDateProgress({ completed: 0, total: validRows.length });
    try {
      for (let index = 0; index < validRows.length; index += 1) {
        const imported = validRows[index];
        const { error: updateError } = await sb.from("sacco_member_savings_accounts").update({ date_account_opened: imported.openingDate }).eq("organization_id", orgId).eq("account_number", imported.accountNumber);
        if (updateError) throw updateError;
        setOpeningDateProgress({ completed: index + 1, total: validRows.length });
      }
      setOpeningDateImport([]);
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not update the account opening dates.");
    } finally {
      setApplyingOpeningDates(false);
    }
  };

  const validOpeningDateRows = openingDateImport.filter((row) => !row.error);
  const invalidOpeningDateRows = openingDateImport.filter((row) => row.error);

  const sortButton = (key: SortKey, label: string, alignRight = false) => (
    <button type="button" onClick={() => selectSort(key)} className={`inline-flex items-center gap-1 hover:text-emerald-800 ${alignRight ? "ml-auto" : ""}`}>
      {label}
      {sortKey === key ? (sortDirection === "asc" ? <ArrowUpAZ className="h-3.5 w-3.5" /> : <ArrowDownAZ className="h-3.5 w-3.5" />) : null}
    </button>
  );

  if (!orgId) {
    return (
      <div className="p-6 max-w-6xl mx-auto text-slate-600 text-sm">Link your account to an organization to view savings accounts.</div>
    );
  }

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-6 pb-16">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <ClipboardList className="w-8 h-8 shrink-0 text-emerald-700" />
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Savings accounts</h1>
            <PageNotes ariaLabel="Savings accounts help">
              <p className="text-sm text-slate-700">
                All savings product accounts opened for members — balances, product codes, opening snapshot (KYC), and audit. You can correct an account
                number under row details if it was entered wrong (must stay unique per organization).
              </p>
            </PageNotes>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate?.(SACCOPRO_PAGE.savingsAccountOpen, {})}
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900 hover:bg-emerald-100"
          >
            Open new account
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Refresh
          </button>
        </div>
      </header>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      ) : null}

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:flex-wrap sm:items-end">
        <label className="relative block min-w-[15rem] flex-1">
          <span className="mb-1 block text-xs font-medium text-slate-600">Search</span>
          <Search className="absolute left-3 bottom-2.5 h-4 w-4 text-slate-400" />
          <input type="search" placeholder="Account #, member, product, phone…" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Product</span>
          <select value={productFilter} onChange={(e) => setProductFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900">
            <option value="all">All products</option>
            {productCodes.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Status</span>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Balance</span>
          <select value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value as "all" | "positive" | "zero")} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"><option value="all">All balances</option><option value="positive">With balance</option><option value="zero">Zero balance</option></select>
        </label>
      </div>

       <section className="rounded-xl border border-violet-200 bg-violet-50/50 p-4">
         <h2 className="text-sm font-bold text-violet-950">Bulk historical opening dates</h2>
         <p className="mt-1 text-xs text-violet-900">Upload an Excel or CSV file where every account has its own historical date. Required columns: <code>account_number,date_account_opened</code>. Dates may be entered as YYYY-MM-DD or DD/MM/YYYY. This changes dates only; balances, member links and account numbers are preserved.</p>
         <div className="mt-3 flex flex-wrap items-center gap-3"><input type="file" accept=".csv,text/csv,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={(event) => void loadOpeningDateFile(event.target.files?.[0])} disabled={applyingOpeningDates} className="text-sm" /><button type="button" onClick={() => void applyOpeningDateImport()} disabled={validOpeningDateRows.length === 0 || applyingOpeningDates} className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-3 py-2 text-sm font-medium text-white hover:bg-violet-800 disabled:opacity-50">{applyingOpeningDates ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Apply {validOpeningDateRows.length || ""} validated date{validOpeningDateRows.length === 1 ? "" : "s"}</button>{openingDateImport.length > 0 ? <button type="button" onClick={() => { setOpeningDateImport([]); setOpeningDateProgress(null); }} disabled={applyingOpeningDates} className="text-sm text-slate-600 hover:underline disabled:opacity-50">Clear</button> : null}</div>
         {openingDateProgress ? <div className="mt-3" role="status" aria-live="polite"><div className="mb-1 flex justify-between text-xs font-medium text-violet-950"><span>{applyingOpeningDates ? "Updating historical opening dates…" : "Update complete"}</span><span>{openingDateProgress.completed.toLocaleString()} / {openingDateProgress.total.toLocaleString()} ({Math.round((openingDateProgress.completed / openingDateProgress.total) * 100)}%)</span></div><div className="h-2 overflow-hidden rounded-full bg-violet-100" role="progressbar" aria-valuemin={0} aria-valuemax={openingDateProgress.total} aria-valuenow={openingDateProgress.completed}><div className="h-full rounded-full bg-violet-600 transition-all" style={{ width: `${(openingDateProgress.completed / openingDateProgress.total) * 100}%` }} /></div></div> : null}
         {openingDateImport.length > 0 ? <><p className={`mt-2 text-xs ${invalidOpeningDateRows.length ? "text-amber-800" : "text-emerald-800"}`}>{validOpeningDateRows.length} row(s) ready to update{invalidOpeningDateRows.length ? `; ${invalidOpeningDateRows.length} row(s) need correction and will be skipped.` : "."}</p><div className="mt-3 max-h-44 overflow-auto rounded-lg border border-violet-100 bg-white text-xs"><table className="w-full"><thead className="sticky top-0 bg-slate-50 text-left text-slate-600"><tr><th className="p-2">Account</th><th className="p-2">Opening date</th><th className="p-2">Validation</th></tr></thead><tbody>{openingDateImport.slice(0, 100).map((row, index) => <tr key={`${row.accountNumber}-${index}`} className="border-t border-slate-100"><td className="p-2 font-mono">{row.accountNumber || "—"}</td><td className="p-2">{row.openingDate || "—"}</td><td className={`p-2 ${row.error ? "text-rose-700" : "text-emerald-700"}`}>{row.error || "Ready"}</td></tr>)}</tbody></table>{openingDateImport.length > 100 ? <p className="p-2 text-slate-500">Previewing the first 100 rows.</p> : null}</div></> : null}
       </section>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                <th className="p-3 w-10" aria-hidden />
                <th className="p-3">{sortButton("account", "Account number")}</th>
                <th className="p-3">{sortButton("product", "Product")}</th>
                <th className="p-3">{sortButton("member", "Member (current)")}</th>
                <th className="p-3 text-right">{sortButton("balance", "Balance", true)}</th>
                <th className="p-3">{sortButton("status", "Status")}</th>
                <th className="p-3">{sortButton("opened", "Opened")}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-12 text-center text-slate-500">
                    <Loader2 className="w-6 h-6 animate-spin inline-block" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-12 text-center text-slate-500">
                    {rows.length === 0 ? "No savings accounts yet — open one from Members or use “Open new account”." : "No matches for your search."}
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const mem = r.sacco_members;
                  const open = expandedId === r.id;
                  return (
                    <Fragment key={r.id}>
                      <tr className={`border-b border-slate-100 hover:bg-slate-50/80 ${open ? "bg-emerald-50/40" : ""}`}>
                        <td className="p-2">
                          <button
                            type="button"
                            onClick={() => setExpandedId(open ? null : r.id)}
                            className="p-1 rounded text-slate-600 hover:bg-slate-200/80"
                            aria-expanded={open}
                            title={open ? "Hide details" : "Show all account details"}
                          >
                            {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          </button>
                        </td>
                        <td className="p-3 font-mono text-xs font-medium text-slate-900">{r.account_number}</td>
                        <td className="p-3">
                          <span className="font-mono text-xs">{r.savings_product_code}</span>
                          {r.sub_account ? (
                            <span className="block text-[10px] text-slate-500">Sub: {r.sub_account}</span>
                          ) : null}
                        </td>
                        <td className="p-3">
                          {mem ? (
                            <>
                              <span className="font-medium text-slate-900">{mem.full_name}</span>
                              <span className="block text-xs text-slate-500 font-mono">{mem.member_number}</span>
                            </>
                          ) : (
                            <span className="text-slate-500 text-xs">Member {r.sacco_member_id.slice(0, 8)}…</span>
                          )}
                        </td>
                        <td className="p-3 text-right tabular-nums font-medium text-slate-900">{fmtUgx(r.balance)}</td>
                        <td className="p-3">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                              r.is_active ? "bg-emerald-100 text-emerald-900" : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {r.is_active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="p-3 text-xs text-slate-600 whitespace-nowrap">{fmtDate(r.date_account_opened ?? r.created_at)}</td>
                      </tr>
                      {open ? (
                        <tr className="border-b border-slate-100 bg-slate-50/90">
                          <td colSpan={7} className="p-4 md:p-6">
                            <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
                              <section className="space-y-2">
                                <h3 className="text-xs font-bold text-emerald-800 uppercase tracking-wide">Identifiers</h3>
                                <dl className="grid grid-cols-[minmax(0,7rem)_1fr] gap-x-3 gap-y-2">
                                  <dt className={fieldLabel}>Row ID</dt>
                                  <dd className={`${fieldVal} font-mono text-xs`}>{r.id}</dd>
                                  <dt className={fieldLabel}>Member ID</dt>
                                  <dd className={`${fieldVal} font-mono text-xs`}>{r.sacco_member_id}</dd>
                                  <dt className={fieldLabel}>Account number</dt>
                                  <dd className={`${fieldVal} font-mono`}>
                                    {editingAccountId === r.id ? (
                                      <div className="flex flex-wrap items-center gap-2 mt-0.5">
                                        <input
                                          className="min-w-[12rem] flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-mono text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500"
                                          value={accountNumberDraft}
                                          onChange={(e) => setAccountNumberDraft(e.target.value)}
                                          disabled={savingAcctNo}
                                          autoFocus
                                        />
                                        <button
                                          type="button"
                                          onClick={() => void saveAccountNumber()}
                                          disabled={savingAcctNo}
                                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                                        >
                                          {savingAcctNo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                                          Save
                                        </button>
                                        <button
                                          type="button"
                                          onClick={cancelEditAccountNumber}
                                          disabled={savingAcctNo}
                                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <span className="inline-flex flex-wrap items-center gap-2">
                                        {r.account_number}
                                        <button
                                          type="button"
                                          onClick={() => startEditAccountNumber(r)}
                                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                                          title="Edit account number"
                                        >
                                          <Pencil className="w-3 h-3" />
                                          Edit
                                        </button>
                                      </span>
                                    )}
                                  </dd>
                                  <dt className={fieldLabel}>Product code</dt>
                                  <dd className={`${fieldVal} font-mono`}>{r.savings_product_code}</dd>
                                  <dt className={fieldLabel}>Sub-account</dt>
                                  <dd className={fieldVal}>{fmtText(r.sub_account)}</dd>
                                </dl>
                              </section>
                              <section className="space-y-2">
                                <h3 className="text-xs font-bold text-emerald-800 uppercase tracking-wide">Balances &amp; status</h3>
                                <dl className="grid grid-cols-[minmax(0,7rem)_1fr] gap-x-3 gap-y-2">
                                  <dt className={fieldLabel}>Balance</dt>
                                  <dd className={`${fieldVal} tabular-nums`}>{fmtUgx(r.balance)}</dd>
                                  <dt className={fieldLabel}>Active</dt>
                                  <dd className={fieldVal}>{r.is_active ? "Yes" : "No"}</dd>
                                  <dt className={fieldLabel}>Date opened</dt>
                                  <dd className={fieldVal}>{editingAccountId === r.id ? <input type="date" value={openingDateDraft} onChange={(e) => setOpeningDateDraft(e.target.value)} disabled={savingAcctNo} className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500" /> : <span className="inline-flex flex-wrap items-center gap-2">{fmtDate(r.date_account_opened)}<button type="button" onClick={() => startEditAccountNumber(r)} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50" title="Edit account opening date"><Pencil className="w-3 h-3" /> Edit</button></span>}</dd>
                                  <dt className={fieldLabel}>Created</dt>
                                  <dd className={fieldVal}>{fmtDateTime(r.created_at)}</dd>
                                  <dt className={fieldLabel}>Updated</dt>
                                  <dd className={fieldVal}>{fmtDateTime(r.updated_at)}</dd>
                                </dl>
                              </section>
                              <section className="space-y-2">
                                <h3 className="text-xs font-bold text-emerald-800 uppercase tracking-wide">Opening snapshot (KYC)</h3>
                                <dl className="grid grid-cols-[minmax(0,7rem)_1fr] gap-x-3 gap-y-2">
                                  <dt className={fieldLabel}>Client no.</dt>
                                  <dd className={fieldVal}>{fmtText(r.client_no)}</dd>
                                  <dt className={fieldLabel}>Name (at opening)</dt>
                                  <dd className={fieldVal}>{fmtText(r.client_full_name)}</dd>
                                  <dt className={fieldLabel}>Gender</dt>
                                  <dd className={fieldVal}>{fmtText(r.gender)}</dd>
                                  <dt className={fieldLabel}>Date of birth</dt>
                                  <dd className={fieldVal}>{fmtDate(r.date_of_birth)}</dd>
                                  <dt className={fieldLabel}>Marital status</dt>
                                  <dd className={fieldVal}>{fmtText(r.marital_status)}</dd>
                                  <dt className={fieldLabel}>Address</dt>
                                  <dd className={fieldVal}>{fmtText(r.address)}</dd>
                                  <dt className={fieldLabel}>Telephone</dt>
                                  <dd className={fieldVal}>{fmtText(r.telephone)}</dd>
                                  <dt className={fieldLabel}>Email</dt>
                                  <dd className={fieldVal}>{fmtText(r.email)}</dd>
                                  <dt className={fieldLabel}>Occupation</dt>
                                  <dd className={fieldVal}>{fmtText(r.occupation)}</dd>
                                  <dt className={fieldLabel}>Next of kin</dt>
                                  <dd className={fieldVal}>{fmtText(r.next_of_kin)}</dd>
                                  <dt className={fieldLabel}>NOK phone</dt>
                                  <dd className={fieldVal}>{fmtText(r.nok_phone)}</dd>
                                </dl>
                              </section>
                              <section className="space-y-2 lg:col-span-2 xl:col-span-3">
                                <h3 className="text-xs font-bold text-emerald-800 uppercase tracking-wide">Audit</h3>
                                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2">
                                  <div>
                                    <dt className={fieldLabel}>Posted by</dt>
                                    <dd className={fieldVal}>{fmtText(r.posted_by_name)}</dd>
                                    <dd className="text-xs text-slate-500 font-mono">{r.posted_by_staff_id ?? "—"}</dd>
                                  </div>
                                  <div>
                                    <dt className={fieldLabel}>Last edited by</dt>
                                    <dd className={fieldVal}>{fmtText(r.edited_by_name)}</dd>
                                    <dd className="text-xs text-slate-500 font-mono">{r.edited_by_staff_id ?? "—"}</dd>
                                  </div>
                                </dl>
                              </section>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-xs text-slate-500">
        {filtered.length} of {rows.length} account{rows.length === 1 ? "" : "s"} shown
        {query.trim() || productFilter !== "all" || statusFilter !== "all" || balanceFilter !== "all" ? " (filtered)" : ""}.
      </p>
    </div>
  );
}

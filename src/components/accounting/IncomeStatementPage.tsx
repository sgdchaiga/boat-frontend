import { loadManufacturingStatement, type ManufacturingStatement } from "../../lib/manufacturingStatement";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { computeRangeInTimezone, toBusinessDateString, type DateRangeKey } from "../../lib/timezone";
import { downloadXlsx, exportAccountingPdf, formatCurrency, isNonZeroGlAmount } from "../../lib/accountingReportExport";
import { AccountingExportButtons } from "./AccountingExportButtons";
import { PageNotes } from "../common/PageNotes";
import { useAuth } from "../../contexts/AuthContext";
import type { BusinessType } from "../../contexts/AuthContext";
import { filterByOrganizationId, filterJournalLinesByOrganizationId } from "../../lib/supabaseOrgFilter";
import { normalizeGlAccountRows } from "../../lib/glAccountNormalize";
import { filterGlAccountsForBusinessType } from "../../lib/glAccountBusinessScope";
import { syncRoomChargeJournal } from "../../lib/journal";
import {
  type AccountTotal,
  type IncomeStatementMode,
  type SaccoStatementNumbers,
  buildSaccoStatement,
  classifyManufacturingExpenseRow,
  classifyRetailExpenseRow,
  getIncomeStatementMode,
} from "../../lib/incomeStatementLayout";
import { LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend } from "recharts";
import { Eye, EyeOff, Info } from "lucide-react";
import {
  fetchHotelOperationalRevenue,
  type BarSalesReconciliation,
  type OperationalRevenueDetail,
} from "../../lib/hotelOperationalRevenue";
import { parseBillAllocationsJson } from "../../lib/billStatus";

type TrendPoint = { period: string; revenue: number; expenses: number };
const JOURNAL_LINE_PAGE_SIZE = 1000;
type ExpenseSlice = { name: string; value: number };
type DrillLine = {
  id: string;
  entry_date: string;
  description: string;
  transaction_id: string | null;
  reference_type: string | null;
  debit: number;
  credit: number;
  line_description: string | null;
};
type TotalsSnapshot = {
  manufacturing: ManufacturingStatement | null;
  manufacturingLedgerCogs: number;
  mode: IncomeStatementMode;
  revenueRows: AccountTotal[];
  expenseRows: AccountTotal[];
  cogsRows: AccountTotal[];
  opexRows: AccountTotal[];
  totalRevenue: number;
  totalCogs: number;
  totalOpex: number;
  totalExpenses: number;
  sacco: SaccoStatementNumbers | null;
  branches: string[];
  trend: TrendPoint[];
  expenseBreakdown: ExpenseSlice[];
  barReconciliation: BarSalesReconciliation | null;
  operationalRevenueRows: AccountTotal[];
  operationalRevenueDetails: OperationalRevenueDetail[];
};

const CASH_BASIS_REFERENCE_TYPES = ["payment", "vendor_payment", "expense", "school_payment"] as const;
const CROSS_INDUSTRY_REVENUE_CODES_BY_MODE: Record<IncomeStatementMode, Set<string>> = {
  manufacturing: new Set(["4110", "4120", "4130", "4140", "4150"]),
  school: new Set(["4110", "4120", "4140", "4150", "4160", "4161", "4162"]),
  sacco: new Set(["4110", "4120", "4130", "4150", "4160", "4161", "4162"]),
  retail: new Set([]),
};

function shouldIncludeZeroBalanceAccountForStatement(
  account: { account_code?: string | null; account_name?: string | null },
  mode: IncomeStatementMode,
  businessType: BusinessType | null | undefined
): boolean {
  const code = String(account.account_code || "").trim();
  const name = String(account.account_name || "").toLowerCase();
  const crossIndustryCodes = CROSS_INDUSTRY_REVENUE_CODES_BY_MODE[mode];
  if (crossIndustryCodes.has(code)) return false;
  if (mode === "retail") {
    if (businessType === "hotel" || businessType === "mixed") return !/school fees|clinic service|interest & fee|product sales|manufacturing service|scrap sales/.test(name);
    if (businessType === "clinic") return !/rooms revenue|food & beverage|school fees|interest & fee|product sales|manufacturing service|scrap sales/.test(name);
    if (businessType === "restaurant") return !/rooms revenue|school fees|interest & fee|clinic service|product sales|manufacturing service|scrap sales/.test(name);
    return !/rooms revenue|food & beverage|school fees|interest & fee|clinic service|manufacturing service|scrap sales/.test(name);
  }
  return true;
}

export function IncomeStatementPage() {
  const { user } = useAuth();
  const orgId = user?.organization_id ?? undefined;
  const superAdmin = !!user?.isSuperAdmin;
  const initialFrom = new URLSearchParams(window.location.search).get("from") || "";
  const initialTo = new URLSearchParams(window.location.search).get("to") || "";
  const [dateRange, setDateRange] = useState<DateRangeKey>(initialFrom && initialTo ? "custom" : "this_month");
  const [customFrom, setCustomFrom] = useState(initialFrom);
  const [customTo, setCustomTo] = useState(initialTo);
  const [debouncedCustomFrom, setDebouncedCustomFrom] = useState(initialFrom);
  const [debouncedCustomTo, setDebouncedCustomTo] = useState(initialTo);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [statementMode, setStatementMode] = useState<IncomeStatementMode>("retail");
  const [manufacturing, setManufacturing] = useState<ManufacturingStatement | null>(null);
  const [previousManufacturing, setPreviousManufacturing] = useState<ManufacturingStatement | null>(null);
  const [manufacturingLedgerCogs, setManufacturingLedgerCogs] = useState(0);
  const [revenue, setRevenue] = useState<AccountTotal[]>([]);
  const [expenses, setExpenses] = useState<AccountTotal[]>([]);
  const [cogsRows, setCogsRows] = useState<AccountTotal[]>([]);
  const [opexRows, setOpexRows] = useState<AccountTotal[]>([]);
  const [saccoSummary, setSaccoSummary] = useState<SaccoStatementNumbers | null>(null);
  const [totalRevenue, setTotalRevenue] = useState(0);
  const [totalCogs, setTotalCogs] = useState(0);
  const [totalOpex, setTotalOpex] = useState(0);
  const [totalExpenses, setTotalExpenses] = useState(0);
  const [compareRange, setCompareRange] = useState<"none" | "previous_period" | "same_period_last_year">("none");
  const [basis, setBasis] = useState<"accrual" | "cash">("accrual");
  const [showBasisHelp, setShowBasisHelp] = useState(false);
  const [previousTotalRevenue, setPreviousTotalRevenue] = useState(0);
  const [previousTotalExpenses, setPreviousTotalExpenses] = useState(0);
  const [previousTotalCogs, setPreviousTotalCogs] = useState(0);
  const [previousTotalOpex, setPreviousTotalOpex] = useState(0);
  const [previousRevenueRows, setPreviousRevenueRows] = useState<AccountTotal[]>([]);
  const [previousExpenseRows, setPreviousExpenseRows] = useState<AccountTotal[]>([]);
  const [previousCogsRows, setPreviousCogsRows] = useState<AccountTotal[]>([]);
  const [previousOpexRows, setPreviousOpexRows] = useState<AccountTotal[]>([]);
  const [previousSacco, setPreviousSacco] = useState<SaccoStatementNumbers | null>(null);
  const [previousLabel, setPreviousLabel] = useState("Previous");
  const [companyName, setCompanyName] = useState("Business");
  const [trendData, setTrendData] = useState<TrendPoint[]>([]);
  const [expenseBreakdown, setExpenseBreakdown] = useState<ExpenseSlice[]>([]);
  const [barReconciliation, setBarReconciliation] = useState<BarSalesReconciliation | null>(null);
  const [operationalRevenueRows, setOperationalRevenueRows] = useState<AccountTotal[]>([]);
  const [operationalRevenueDetails, setOperationalRevenueDetails] = useState<OperationalRevenueDetail[]>([]);
  const [showPosFigures, setShowPosFigures] = useState(false);
  const [roomBillingJournalIssueIds, setRoomBillingJournalIssueIds] = useState<string[]>([]);
  const [roomBillingRepairing, setRoomBillingRepairing] = useState(false);
  const [roomBillingRepairMessage, setRoomBillingRepairMessage] = useState<string | null>(null);
  const [drillAccount, setDrillAccount] = useState<{ id: string; code: string; name: string; type: "income" | "expense"; source?: "gl" | "pos" | "supplier_payments" } | null>(null);
  const [drillRows, setDrillRows] = useState<DrillLine[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillError, setDrillError] = useState<string | null>(null);
  /** When false, account rows with a net zero amount for the period are hidden (totals unchanged). */
  const [showZeroBalanceAccounts, setShowZeroBalanceAccounts] = useState(false);
  /** SACCO structured P&L only: when true, computed summary lines with a zero amount are hidden. */
  const [hideSaccoZeroSummaryLines, setHideSaccoZeroSummaryLines] = useState(false);
  const totalsCacheRef = useRef<Map<string, TotalsSnapshot>>(new Map());
  const requestSeqRef = useRef(0);

  const revenueDisplayed = useMemo(
    () => (showZeroBalanceAccounts ? revenue : revenue.filter((r) => isNonZeroGlAmount(r.total))),
    [revenue, showZeroBalanceAccounts]
  );
  const expensesDisplayed = useMemo(
    () => (showZeroBalanceAccounts ? expenses : expenses.filter((e) => isNonZeroGlAmount(e.total))),
    [expenses, showZeroBalanceAccounts]
  );
  const cogsDisplayed = useMemo(
    () => (showZeroBalanceAccounts ? cogsRows : cogsRows.filter((r) => isNonZeroGlAmount(r.total))),
    [cogsRows, showZeroBalanceAccounts]
  );
  const opexDisplayed = useMemo(
    () => (showZeroBalanceAccounts ? opexRows : opexRows.filter((r) => isNonZeroGlAmount(r.total))),
    [opexRows, showZeroBalanceAccounts]
  );
  const operationalRevenueTotal = useMemo(
    () => operationalRevenueRows.reduce((sum, row) => sum + row.total, 0),
    [operationalRevenueRows]
  );

  type SaccoSummaryLine = [label: string, amount: number, bold?: boolean];
  const saccoSummaryIncomeLines = useMemo((): SaccoSummaryLine[] => {
    if (!saccoSummary) return [];
    return [
      ["Interest income", saccoSummary.interestIncome],
      ["Interest expense", saccoSummary.interestExpense],
      ["Less: Loan loss provision", saccoSummary.loanLossProvision],
      ["Net interest income", saccoSummary.netInterestIncome, true],
      ["Fee and commission income", saccoSummary.feeCommissionIncome],
      ["Fee and commission expenses", saccoSummary.feeCommissionExpense],
      ["Other income", saccoSummary.otherIncome],
      ["Total income", saccoSummary.totalIncome, true],
    ];
  }, [saccoSummary]);

  const saccoSummaryExpenditureLines = useMemo((): SaccoSummaryLine[] => {
    if (!saccoSummary) return [];
    return [
      ["Personnel expenses", saccoSummary.personnel],
      ["Administration expenses", saccoSummary.administration],
      ["Finance expenses", saccoSummary.finance],
      ["Total expenses", saccoSummary.totalExpenditure, true],
      ["Profit before income tax", saccoSummary.profitBeforeTax, true],
      ["Income tax expense", saccoSummary.incomeTax],
      ["Profit for the year", saccoSummary.profitForYear, true],
    ];
  }, [saccoSummary]);

  const saccoIncomeLinesDisplayed = useMemo(() => {
    if (!hideSaccoZeroSummaryLines) return saccoSummaryIncomeLines;
    return saccoSummaryIncomeLines.filter((r) => isNonZeroGlAmount(r[1]));
  }, [saccoSummaryIncomeLines, hideSaccoZeroSummaryLines]);

  const saccoExpenditureLinesDisplayed = useMemo(() => {
    if (!hideSaccoZeroSummaryLines) return saccoSummaryExpenditureLines;
    return saccoSummaryExpenditureLines.filter((r) => isNonZeroGlAmount(r[1]));
  }, [saccoSummaryExpenditureLines, hideSaccoZeroSummaryLines]);

  useEffect(() => {
    fetchData();
  }, [dateRange, debouncedCustomFrom, debouncedCustomTo, compareRange, basis, user?.business_type, showPosFigures]);

  useEffect(() => {
    if (dateRange !== "custom") {
      setDebouncedCustomFrom(customFrom);
      setDebouncedCustomTo(customTo);
      return;
    }
    const t = window.setTimeout(() => {
      setDebouncedCustomFrom(customFrom);
      setDebouncedCustomTo(customTo);
    }, 350);
    return () => window.clearTimeout(t);
  }, [dateRange, customFrom, customTo]);

  useEffect(() => {
    if (!orgId) {
      setCompanyName("Business");
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data } = await supabase.from("organizations").select("name").eq("id", orgId).maybeSingle();
      if (cancelled) return;
      const name = (data as { name?: string } | null)?.name?.trim();
      setCompanyName(name || "Business");
    })();
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  const resetData = () => {
    setRevenue([]);
    setExpenses([]);
    setCogsRows([]);
    setOpexRows([]);
    setSaccoSummary(null);
    setTotalRevenue(0);
    setTotalCogs(0);
    setTotalOpex(0);
    setTotalExpenses(0);
    setBarReconciliation(null);
    setOperationalRevenueRows([]);
    setOperationalRevenueDetails([]);
    setRoomBillingJournalIssueIds([]);
  };

  const findRoomBillingJournalIssues = async (fromDate: string, toDateInclusive: string, businessType: BusinessType | null | undefined) => {
    if (basis === "cash" || (businessType !== "hotel" && businessType !== "mixed")) return [];
    const toExclusive = new Date(`${toDateInclusive}T00:00:00`);
    toExclusive.setDate(toExclusive.getDate() + 1);
    const billingByNight = await filterByOrganizationId(
      supabase
        .from("billing")
        .select("id,stay_night_date,charged_at")
        .eq("charge_type", "room")
        .gte("stay_night_date", fromDate)
        .lte("stay_night_date", toDateInclusive),
      orgId,
      superAdmin
    );
    const billingByChargedAt = await filterByOrganizationId(
      supabase
        .from("billing")
        .select("id,stay_night_date,charged_at")
        .eq("charge_type", "room")
        .gte("charged_at", `${fromDate}T00:00:00`)
        .lt("charged_at", toExclusive.toISOString()),
      orgId,
      superAdmin
    );
    if (billingByNight.error && billingByChargedAt.error) return [];
    const billingRows = new Map<string, { id: string; stay_night_date?: string | null; charged_at?: string | null }>();
    ((billingByNight.data || []) as Array<{ id: string; stay_night_date?: string | null; charged_at?: string | null }>).forEach((row) => billingRows.set(row.id, row));
    ((billingByChargedAt.data || []) as Array<{ id: string; stay_night_date?: string | null; charged_at?: string | null }>).forEach((row) => billingRows.set(row.id, row));
    const billingIds = Array.from(billingRows.keys());
    if (billingIds.length === 0) return [];
    const journalsRes = await filterByOrganizationId(
      supabase
        .from("journal_entries")
        .select("reference_id,entry_date")
        .eq("reference_type", "room_charge")
        .eq("is_deleted", false)
        .in("reference_id", billingIds),
      orgId,
      superAdmin
    );
    if (journalsRes.error) return [];
    const journalByBillingId = new Map<string, string>();
    ((journalsRes.data || []) as Array<{ reference_id: string | null; entry_date: string | null }>).forEach((journal) => {
      if (journal.reference_id) journalByBillingId.set(journal.reference_id, String(journal.entry_date || ""));
    });
    return billingIds.filter((billingId) => {
      const expectedDate =
        billingRows.get(billingId)?.stay_night_date ||
        toBusinessDateString(billingRows.get(billingId)?.charged_at || "");
      const entryDate = journalByBillingId.get(billingId);
      return !entryDate || (expectedDate && entryDate !== expectedDate);
    });
  };

  const fetchData = async () => {
    const requestSeq = ++requestSeqRef.current;
    setLoading(true);
    setFetchError(null);
    const effectiveCustomFrom = dateRange === "custom" ? debouncedCustomFrom : customFrom;
    const effectiveCustomTo = dateRange === "custom" ? debouncedCustomTo : customTo;
    const { from, to } = computeRangeInTimezone(dateRange, effectiveCustomFrom, effectiveCustomTo);
    /** Journal `entry_date` is a business calendar date; use Kampala YYYY-MM-DD, not UTC `.slice(0,10)` from ISO (off-by-one vs EAT). */
    const fromStr = toBusinessDateString(from);
    const toStrInclusive = toBusinessDateString(new Date(to.getTime() - 1));

    if (!orgId && !superAdmin) {
      setFetchError("Missing organization on your staff profile. Contact admin to link your account.");
      resetData();
      setLoading(false);
      return;
    }

    const fetchTotalsForRange = async (fromDate: string, toDateInclusive: string, businessType: BusinessType | null | undefined) => {
      const mode = getIncomeStatementMode(businessType);
      const cacheKey = [
        orgId || "platform",
        superAdmin ? "super" : "tenant",
        fromDate,
        toDateInclusive,
        mode,
        basis,
        showPosFigures ? "with-pos" : "ledger-only",
      ].join("|");
      const cached = totalsCacheRef.current.get(cacheKey);
      if (cached) return cached;

      let accountsQuery = supabase.from("gl_accounts").select("*").order("account_code");
      if (orgId) accountsQuery = accountsQuery.eq("organization_id", orgId);

      const [allLines, accRes] = await Promise.all([
        (async () => {
          const rows: Array<{
            debit: number;
            credit: number;
            gl_accounts: { id: string; account_code: string; account_name: string; account_type: string; category?: string | null } | null;
            journal_entries?: { entry_date: string; reference_type?: string | null; reference_id?: string | null } | null;
          }> = [];
          const journalIds: string[] = [];
          for (let pageFrom = 0; ; pageFrom += JOURNAL_LINE_PAGE_SIZE) {
            let headersQuery = supabase
              .from("journal_entries")
              .select("id")
              .gte("entry_date", fromDate)
              .lte("entry_date", toDateInclusive)
              .eq("is_posted", true)
              .eq("is_deleted", false)
              .order("entry_date", { ascending: true })
              .order("id", { ascending: true })
              .range(pageFrom, pageFrom + JOURNAL_LINE_PAGE_SIZE - 1);
            if (orgId) headersQuery = headersQuery.eq("organization_id", orgId);
            if (basis === "cash") headersQuery = headersQuery.in("reference_type", [...CASH_BASIS_REFERENCE_TYPES]);
            const { data, error } = await headersQuery;
            if (error) throw new Error(error.message);
            journalIds.push(...((data || []) as Array<{ id: string }>).map((entry) => entry.id));
            if ((data || []).length < JOURNAL_LINE_PAGE_SIZE) break;
          }
          const journalBatchSize = 200;
          for (let batchFrom = 0; batchFrom < journalIds.length; batchFrom += journalBatchSize) {
            const batchIds = journalIds.slice(batchFrom, batchFrom + journalBatchSize);
            for (let pageFrom = 0; ; pageFrom += JOURNAL_LINE_PAGE_SIZE) {
              const { data, error } = await supabase
                .from("journal_entry_lines")
                .select(
                  "debit, credit, gl_accounts!inner(id, account_code, account_name, account_type, category), journal_entries!inner(entry_date,reference_type,reference_id)"
                )
                .in("journal_entry_id", batchIds)
                .order("id", { ascending: true })
                .range(pageFrom, pageFrom + JOURNAL_LINE_PAGE_SIZE - 1);
              if (error) throw new Error(error.message);
              rows.push(...((data || []) as typeof rows));
              if ((data || []).length < JOURNAL_LINE_PAGE_SIZE) break;
            }
          }
          return rows;
        })(),
        accountsQuery,
      ]);

      if (accRes.error) throw new Error(accRes.error.message);

      let effectiveLines = allLines as Array<{
        debit: number;
        credit: number;
        gl_accounts: { id: string; account_code: string; account_name: string; account_type: string; category?: string | null } | null;
        journal_entries?: { entry_date: string; reference_type?: string | null; reference_id?: string | null } | null;
      }>;
      if (basis === "cash") {
        const paidToExclusive = new Date(`${toDateInclusive}T00:00:00Z`);
        paidToExclusive.setUTCDate(paidToExclusive.getUTCDate() + 1);
        let paymentsQuery = supabase
          .from("payments")
          .select("transaction_id,amount,payment_status,paid_at")
          .eq("payment_status", "completed")
          .in("payment_source", ["pos_hotel", "pos_retail"])
          .gte("paid_at", `${fromDate}T00:00:00Z`)
          .lt("paid_at", paidToExclusive.toISOString());
        if (orgId) paymentsQuery = paymentsQuery.eq("organization_id", orgId);
        const paymentsRes = await paymentsQuery;
        if (paymentsRes.error) throw new Error(paymentsRes.error.message);
        const paidByOrder = new Map<string, number>();
        const paidDateByOrder = new Map<string, string>();
        ((paymentsRes.data || []) as Array<{ transaction_id: string | null; amount: number | null; paid_at: string | null }>).forEach((payment) => {
          const id = String(payment.transaction_id || "").split("[")[0].trim();
          if (!id) return;
          paidByOrder.set(id, (paidByOrder.get(id) || 0) + Number(payment.amount || 0));
          if (!paidDateByOrder.has(id)) paidDateByOrder.set(id, String(payment.paid_at || fromDate).slice(0, 10));
        });
        const posReferenceIds = Array.from(paidByOrder.keys());
        if (posReferenceIds.length > 0) {
          const posLinesQuery = supabase
              .from("journal_entry_lines")
              .select(
                "debit, credit, gl_accounts!inner(id, account_code, account_name, account_type, category), journal_entries!inner(entry_date,reference_type,reference_id)"
              )
              .eq("journal_entries.reference_type", "pos")
              .eq("journal_entries.is_posted", true)
              .eq("journal_entries.is_deleted", false)
              .in("journal_entries.reference_id", posReferenceIds);
          const posLinesRes = superAdmin
            ? await filterJournalLinesByOrganizationId(posLinesQuery, orgId, true)
            : await posLinesQuery;
          if (posLinesRes.error) throw new Error(posLinesRes.error.message);
          const posLines = (posLinesRes.data || []) as typeof effectiveLines;
          const salesByOrder = new Map<string, number>();
          posLines.forEach((line) => {
            const id = line.journal_entries?.reference_type === "pos" ? String(line.journal_entries.reference_id || "") : "";
            if (!id || line.gl_accounts?.account_type !== "income") return;
            salesByOrder.set(id, (salesByOrder.get(id) || 0) + Number(line.credit || 0) - Number(line.debit || 0));
          });
          const cashPosLines = posLines.map((line) => {
            const id = line.journal_entries?.reference_type === "pos" ? String(line.journal_entries.reference_id || "") : "";
            if (!id) return line;
            const sold = Math.abs(salesByOrder.get(id) || 0);
            const factor = sold > 0 ? Math.min(1, Math.max(0, (paidByOrder.get(id) || 0) / sold)) : 0;
            return {
              ...line,
              debit: Number(line.debit || 0) * factor,
              credit: Number(line.credit || 0) * factor,
              journal_entries: { ...line.journal_entries!, entry_date: paidDateByOrder.get(id) || fromDate },
            };
          });
          effectiveLines = [...effectiveLines, ...cashPosLines];
        }

        if (businessType === "hotel" || businessType === "mixed") {
          let guestPaymentsQuery = supabase
            .from("payments")
            .select("id,amount,paid_at,stay_id,payment_source")
            .eq("payment_status", "completed")
            .not("stay_id", "is", null)
            .gte("paid_at", `${fromDate}T00:00:00Z`)
            .lt("paid_at", paidToExclusive.toISOString());
          if (orgId) guestPaymentsQuery = guestPaymentsQuery.eq("organization_id", orgId);
          const [guestPaymentsResult, roomRevenueSettingResult] = await Promise.all([
            guestPaymentsQuery,
            orgId
              ? supabase.from("journal_gl_settings").select("revenue_gl_account_id").eq("organization_id", orgId).maybeSingle()
              : Promise.resolve({ data: null, error: null }),
          ]);
          if (guestPaymentsResult.error) throw new Error(guestPaymentsResult.error.message);
          if (roomRevenueSettingResult.error) throw new Error(roomRevenueSettingResult.error.message);
          const roomRevenueAccountId = (roomRevenueSettingResult.data as { revenue_gl_account_id?: string | null } | null)?.revenue_gl_account_id;
          if (roomRevenueAccountId) {
            const roomRevenueAccountResult = await supabase
              .from("gl_accounts")
              .select("id,account_code,account_name,account_type,category")
              .eq("id", roomRevenueAccountId)
              .maybeSingle();
            if (roomRevenueAccountResult.error) throw new Error(roomRevenueAccountResult.error.message);
            const roomRevenueAccount = roomRevenueAccountResult.data as {
              id: string;
              account_code: string;
              account_name: string;
              account_type: string;
              category?: string | null;
            } | null;
            if (roomRevenueAccount) {
              const guestPaymentLines = ((guestPaymentsResult.data || []) as Array<{
                amount: number | null;
                paid_at: string | null;
                payment_source: string | null;
              }>)
                // POS receipts are already attributed above. Debtor/legacy stay
                // payments cover both normal guest billing and Cash Room Register.
                .filter((payment) => !["pos_hotel", "pos_retail", "pos_clinic"].includes(String(payment.payment_source || "").toLowerCase()))
                .map((payment) => ({
                  debit: 0,
                  credit: Number(payment.amount || 0),
                  gl_accounts: roomRevenueAccount,
                  journal_entries: {
                    entry_date: String(payment.paid_at || fromDate).slice(0, 10),
                    reference_type: "guest_room_payment",
                    reference_id: null,
                  },
                }));
              effectiveLines = [...effectiveLines, ...guestPaymentLines];
            }
          }
        }

        // A vendor-payment journal settles Accounts Payable and does not repeat the
        // bill's expense/COGS debit. Attribute payments back to the original bill
        // debit lines so cash-basis purchases agree with the posting comparison.
        let vendorPaymentsQuery = supabase
          .from("vendor_payments")
          .select("id,bill_id,bill_allocations,amount,payment_date,status")
          .gte("payment_date", fromDate)
          .lt("payment_date", paidToExclusive.toISOString().slice(0, 10));
        if (orgId) vendorPaymentsQuery = vendorPaymentsQuery.eq("organization_id", orgId);
        let vendorPaymentsResult = await vendorPaymentsQuery;
        // Support historical deployments before the optional JSON allocation
        // column was introduced; these payments are still valid cash outflows.
        if (vendorPaymentsResult.error && String(vendorPaymentsResult.error.message || "").toLowerCase().includes("bill_allocations")) {
          let legacyVendorPaymentsQuery = supabase
            .from("vendor_payments")
            .select("id,bill_id,amount,payment_date,status")
            .gte("payment_date", fromDate)
            .lt("payment_date", paidToExclusive.toISOString().slice(0, 10));
          if (orgId) legacyVendorPaymentsQuery = legacyVendorPaymentsQuery.eq("organization_id", orgId);
          vendorPaymentsResult = await legacyVendorPaymentsQuery as typeof vendorPaymentsResult;
        }
        if (vendorPaymentsResult.error) throw new Error(vendorPaymentsResult.error.message);
        const vendorPayments = ((vendorPaymentsResult.data || []) as Array<{
          id: string;
          bill_id: string | null;
          bill_allocations: unknown;
          amount: number | null;
          payment_date: string | null;
          status?: string | null;
        }>).filter((payment) => payment.status !== "reversed");
        const vendorPaymentIds = vendorPayments.map((payment) => payment.id);
        const allocationTableRows: Array<{ vendor_payment_id: string; bill_id: string; amount: number }> = [];
        for (let start = 0; start < vendorPaymentIds.length; start += 200) {
          const ids = vendorPaymentIds.slice(start, start + 200);
          if (!ids.length) continue;
          const result = await supabase
            .from("vendor_payment_bill_allocations")
            .select("vendor_payment_id,bill_id,amount")
            .in("vendor_payment_id", ids);
          if (!result.error) allocationTableRows.push(...((result.data || []) as typeof allocationTableRows));
        }
        const tableAllocations = new Map<string, Array<{ bill_id: string; amount: number }>>();
        allocationTableRows.forEach((row) =>
          tableAllocations.set(row.vendor_payment_id, [
            ...(tableAllocations.get(row.vendor_payment_id) || []),
            { bill_id: row.bill_id, amount: Number(row.amount || 0) },
          ])
        );
        const paidBillAllocations = vendorPayments.flatMap((payment) => {
          const json = parseBillAllocationsJson(payment.bill_allocations);
          const table = tableAllocations.get(payment.id) || [];
          return json.length
            ? json
            : table.length
              ? table
              : payment.bill_id
                ? [{ bill_id: payment.bill_id, amount: Number(payment.amount || 0) }]
                : [];
        });
        const paidBillIds = [...new Set(paidBillAllocations.map((allocation) => allocation.bill_id))];
        const paidBillLines: typeof effectiveLines = [];
        for (let start = 0; start < paidBillIds.length; start += 150) {
          const ids = paidBillIds.slice(start, start + 150);
          if (!ids.length) continue;
          const query = filterJournalLinesByOrganizationId(
            supabase
              .from("journal_entry_lines")
              .select("debit,credit,gl_accounts!inner(id,account_code,account_name,account_type,category),journal_entries!inner(entry_date,reference_type,reference_id,organization_id,is_posted,is_deleted)")
              .eq("journal_entries.reference_type", "bill")
              .eq("journal_entries.is_posted", true)
              .eq("journal_entries.is_deleted", false)
              .in("journal_entries.reference_id", ids),
            orgId,
            superAdmin
          );
          const result = await query;
          if (result.error) throw new Error(result.error.message);
          paidBillLines.push(...((result.data || []) as typeof effectiveLines));
        }
        const debitLinesByBill = new Map<string, typeof effectiveLines>();
        paidBillLines.forEach((line) => {
          const billId = line.journal_entries?.reference_id;
          if (!billId || Number(line.debit || 0) - Number(line.credit || 0) <= 0) return;
          debitLinesByBill.set(billId, [...(debitLinesByBill.get(billId) || []), line]);
        });
        const attributedPurchaseLines: typeof effectiveLines = [];
        paidBillAllocations.forEach((allocation) => {
          const sourceLines = debitLinesByBill.get(allocation.bill_id) || [];
          const totalDebit = sourceLines.reduce((sum, line) => sum + Number(line.debit || 0) - Number(line.credit || 0), 0);
          if (totalDebit <= 0) return;
          sourceLines.forEach((line) => attributedPurchaseLines.push({
            ...line,
            debit: Number(allocation.amount || 0) * (Number(line.debit || 0) - Number(line.credit || 0)) / totalDebit,
            credit: 0,
          }));
        });
        // Payments entered without a linked supplier bill still represent cash
        // expenditure in a cash-basis report. Their journal settles payable (and
        // therefore has no P&L line), so surface them as a clearly-labelled
        // temporary expense until a bill is linked and supplies the detailed GL
        // allocation. Linked payments continue to use their bill debit lines.
        const paymentsWithAllocations = new Set(vendorPayments.filter((payment) => {
          const json = parseBillAllocationsJson(payment.bill_allocations);
          return json.length > 0 || (tableAllocations.get(payment.id) || []).length > 0 || !!payment.bill_id;
        }).map((payment) => payment.id));
        const unallocatedSupplierPaymentLines = vendorPayments
          .filter((payment) => !paymentsWithAllocations.has(payment.id) && Number(payment.amount || 0) > 0)
          .map((payment) => ({
            debit: Number(payment.amount || 0),
            credit: 0,
            gl_accounts: {
              id: "cash-basis-unallocated-supplier-payments",
              account_code: "—",
              account_name: "Unallocated supplier payments",
              account_type: "expense",
              category: "Cash basis",
            },
            journal_entries: {
              entry_date: String(payment.payment_date || fromDate).slice(0, 10),
              reference_type: "vendor_payment",
              reference_id: payment.id,
            },
          }));
        effectiveLines = [...effectiveLines, ...attributedPurchaseLines, ...unallocatedSupplierPaymentLines];
      }

      type AccRow = {
        id: string;
        account_code: string;
        account_name: string;
        account_type: string;
        category?: string | null;
      };
      const classifyAccountType = (account: {
        account_code?: string | null;
        account_name?: string | null;
        account_type?: string | null;
        category?: string | null;
      }): "income" | "expense" | null => {
        const type = String(account.account_type || "").toLowerCase();
        const code = String(account.account_code || "").trim();
        const label = `${account.account_name || ""} ${account.category || ""}`.toLowerCase();
        if (type === "income" || type === "revenue" || /^4/.test(code) || /\b(revenue|sales|income)\b/.test(label)) return "income";
        if (type === "expense" || /^([5-9])/.test(code) || /\b(expense|purchase|cogs|cost)\b/.test(label)) return "expense";
        return null;
      };
      const accounts = filterGlAccountsForBusinessType(
        normalizeGlAccountRows((accRes.data || []) as unknown[]),
        businessType
      )
        .filter((row) => row.is_active && classifyAccountType(row) !== null)
        .map((row) => ({
          id: row.id,
          account_code: row.account_code,
          account_name: row.account_name,
          account_type: classifyAccountType(row)!,
          category: row.category,
        }));
      const accMap: Record<string, AccRow> = Object.fromEntries(accounts.map((a) => [a.id, a]));
      const activeAccountByCode = new Map(accounts.map((account) => [account.account_code, account]));
      const byAccount: Record<string, number> = {};
      effectiveLines.forEach((l: {
        debit: number;
        credit: number;
        gl_accounts: AccRow | null;
      }) => {
        const source = l.gl_accounts;
        if (!source) return;
        const classified = classifyAccountType(source);
        if (!classified) return;
        const acc = activeAccountByCode.get(source.account_code) ?? { ...source, account_type: classified };
        accMap[acc.id] = acc;
        if (!byAccount[acc.id]) byAccount[acc.id] = 0;
        if (classified === "income") byAccount[acc.id] += (Number(l.credit) || 0) - (Number(l.debit) || 0);
        else byAccount[acc.id] += (Number(l.debit) || 0) - (Number(l.credit) || 0);
      });
      accounts
        .filter((acc) => shouldIncludeZeroBalanceAccountForStatement(acc, mode, businessType))
        .forEach((acc) => {
          if (!(acc.id in byAccount)) byAccount[acc.id] = 0;
        });

      const rev: AccountTotal[] = [];
      const exp: AccountTotal[] = [];
      let tr = 0,
        te = 0;
      const byPeriod: Record<string, { revenue: number; expenses: number }> = {};
      Object.entries(byAccount).forEach(([id, total]) => {
        const acc = accMap[id];
        if (!acc) return;
        const row: AccountTotal = {
          account_id: acc.id,
          account_code: acc.account_code,
          account_name: acc.account_name,
          total,
          category: acc.category ?? null,
          account_type: acc.account_type === "income" ? "income" : "expense",
        };
        if (acc.account_type === "income") {
          rev.push(row);
          tr += total;
        } else {
          exp.push(row);
          te += total;
        }
      });
      effectiveLines.forEach((l: {
        debit: number;
        credit: number;
        gl_accounts: { account_type: string } | null;
        journal_entries?: { entry_date: string } | null;
      }) => {
        const accType = l.gl_accounts ? classifyAccountType(l.gl_accounts) : null;
        const entryDate = l.journal_entries?.entry_date || "";
        if (!entryDate || (accType !== "income" && accType !== "expense")) return;
        const period = entryDate.slice(0, 7);
        if (!byPeriod[period]) byPeriod[period] = { revenue: 0, expenses: 0 };
        if (accType === "income") byPeriod[period].revenue += (Number(l.credit) || 0) - (Number(l.debit) || 0);
        if (accType === "expense") byPeriod[period].expenses += (Number(l.debit) || 0) - (Number(l.credit) || 0);
      });
      rev.sort((a, b) => a.account_code.localeCompare(b.account_code));
      exp.sort((a, b) => a.account_code.localeCompare(b.account_code));
      const trend = Object.keys(byPeriod)
        .sort()
        .map((period) => ({
          period,
          revenue: byPeriod[period].revenue,
          expenses: byPeriod[period].expenses,
        }));

      let barReconciliation: BarSalesReconciliation | null = null;
      let operationalRevenueRows: AccountTotal[] = [];
      let operationalRevenueDetails: OperationalRevenueDetail[] = [];
      if (showPosFigures && (businessType === "hotel" || businessType === "mixed")) {
        const operationalRevenue = await fetchHotelOperationalRevenue(
          fromDate,
          toDateInclusive,
          orgId,
          superAdmin
        );
        barReconciliation = operationalRevenue.barReconciliation;
        operationalRevenueRows = operationalRevenue.rows;
        operationalRevenueDetails = operationalRevenue.details;
      }

      let cogsRows: AccountTotal[] = [];
      let opexRows: AccountTotal[] = [];
      let saccoResult: SaccoStatementNumbers | null = null;
      let totalCogs = 0;
      let totalOpex = 0;
      let totalExpenseOut = te;

      if (mode === "school") {
        opexRows = [...exp];
        totalCogs = 0;
        totalOpex = te;
        totalExpenseOut = te;
      } else if (mode === "sacco") {
        saccoResult = buildSaccoStatement(rev, exp);
        totalCogs = 0;
        totalOpex = saccoResult.totalExpenditure;
        totalExpenseOut = saccoResult.totalExpenditure + saccoResult.incomeTax;
      } else {
        const classifier = mode === "manufacturing" ? classifyManufacturingExpenseRow : classifyRetailExpenseRow;
        for (const row of exp) {
          if (classifier(row) === "cogs") cogsRows.push(row);
          else opexRows.push(row);
        }
        totalCogs = cogsRows.reduce((s, r) => s + r.total, 0);
        totalOpex = opexRows.reduce((s, r) => s + r.total, 0);
        totalExpenseOut = totalCogs + totalOpex;
      }

      let manufacturing: ManufacturingStatement | null = null;
      const manufacturingLedgerCogs = totalCogs;
      if (mode === "manufacturing" && basis === "accrual") {
        manufacturing = await loadManufacturingStatement(orgId || "", fromDate, toDateInclusive);
        // Factory expenses not capitalised into inventory remain additional period costs.
        cogsRows = cogsRows.filter(row => classifyRetailExpenseRow(row) !== "cogs" && !manufacturing!.detail?.includedExpenseIds.includes(row.account_id));
        opexRows = opexRows.filter(row => !manufacturing!.detail?.includedExpenseIds.includes(row.account_id));
        totalOpex = opexRows.reduce((sum, row) => sum + row.total, 0);
        totalCogs = manufacturing.costOfSales + cogsRows.reduce((sum, row) => sum + row.total, 0);
        totalExpenseOut = totalCogs + totalOpex;
      }
      let expenseBreakdown: ExpenseSlice[];
      if (mode === "sacco" && saccoResult) {
        expenseBreakdown = [
          { name: "Personnel", value: saccoResult.personnel },
          { name: "Administration", value: saccoResult.administration },
          { name: "Finance", value: saccoResult.finance },
          { name: "Income tax", value: saccoResult.incomeTax },
        ]
          .filter((r) => Math.abs(r.value) > 0.0001)
          .sort((a, b) => b.value - a.value);
      } else {
        const pieRows = mode === "school" ? exp : opexRows;
        expenseBreakdown = pieRows
          .map((r) => ({ name: `${r.account_code} ${r.account_name}`.trim(), value: Number(r.total) || 0 }))
          .filter((r) => Math.abs(r.value) > 0.0001)
          .sort((a, b) => b.value - a.value)
          .slice(0, 12);
      }

      const snapshot: TotalsSnapshot = {
        manufacturing, manufacturingLedgerCogs,
        mode,
        revenueRows: rev,
        expenseRows: exp,
        cogsRows,
        opexRows,
        totalRevenue: tr,
        totalCogs,
        totalOpex,
        totalExpenses: totalExpenseOut,
        sacco: saccoResult,
        branches: [] as string[],
        trend,
        expenseBreakdown,
        barReconciliation,
        operationalRevenueRows,
        operationalRevenueDetails,
      };
      totalsCacheRef.current.set(cacheKey, snapshot);
      return snapshot;
    };
    try {
      const bt = user?.business_type ?? null;
      const currentRes = await fetchTotalsForRange(fromStr, toStrInclusive, bt);

      if (requestSeq !== requestSeqRef.current) return;
      setStatementMode(currentRes.mode);
      setManufacturing(currentRes.manufacturing);
      setManufacturingLedgerCogs(currentRes.manufacturingLedgerCogs);
      setRevenue(currentRes.revenueRows);
      setExpenses(currentRes.expenseRows);
      setCogsRows(currentRes.cogsRows);
      setOpexRows(currentRes.opexRows);
      setSaccoSummary(currentRes.sacco);
      setTotalRevenue(currentRes.totalRevenue);
      setTotalCogs(currentRes.totalCogs);
      setTotalOpex(currentRes.totalOpex);
      setTotalExpenses(currentRes.totalExpenses);
      setTrendData(currentRes.trend);
      setExpenseBreakdown(currentRes.expenseBreakdown);
      setBarReconciliation(currentRes.barReconciliation);
      setOperationalRevenueRows(currentRes.operationalRevenueRows);
      setOperationalRevenueDetails(currentRes.operationalRevenueDetails);
      setRoomBillingJournalIssueIds(await findRoomBillingJournalIssues(fromStr, toStrInclusive, bt));
      setRoomBillingRepairMessage(null);

      if (compareRange === "none") {
        setPreviousTotalRevenue(0);
        setPreviousTotalExpenses(0);
        setPreviousTotalCogs(0);
        setPreviousTotalOpex(0);
        setPreviousRevenueRows([]);
        setPreviousExpenseRows([]);
        setPreviousCogsRows([]);
        setPreviousOpexRows([]);
        setPreviousSacco(null);
        setPreviousLabel("Previous");
        return;
      }

      const msPerDay = 24 * 60 * 60 * 1000;
      /** Mirror `computeRange` half-open [from, to): `to` is exclusive end (same as current-period fetch). */
      let prevFrom = new Date(from.getTime());
      let prevTo = new Date(to.getTime());
      if (compareRange === "previous_period") {
        const daySpan = Math.floor((prevTo.getTime() - prevFrom.getTime()) / msPerDay) + 1;
        prevFrom = new Date(prevFrom.getTime() - daySpan * msPerDay);
        prevTo = new Date(prevTo.getTime() - daySpan * msPerDay);
        setPreviousLabel("Previous period");
      } else {
        prevFrom.setFullYear(prevFrom.getFullYear() - 1);
        prevTo.setFullYear(prevTo.getFullYear() - 1);
        setPreviousLabel("Same period last year");
      }

      const prevFromStr = toBusinessDateString(prevFrom);
      const prevToInclusive = toBusinessDateString(new Date(prevTo.getTime() - 1));
      const prevRes = await fetchTotalsForRange(prevFromStr, prevToInclusive, bt);
      if (requestSeq !== requestSeqRef.current) return;
      setPreviousTotalRevenue(prevRes.totalRevenue);
      setPreviousTotalExpenses(prevRes.totalExpenses);
      setPreviousManufacturing(prevRes.manufacturing);
      setPreviousTotalCogs(prevRes.totalCogs);
      setPreviousTotalOpex(prevRes.totalOpex);
      setPreviousRevenueRows(prevRes.revenueRows);
      setPreviousExpenseRows(prevRes.expenseRows);
      setPreviousCogsRows(prevRes.cogsRows);
      setPreviousOpexRows(prevRes.opexRows);
      setPreviousSacco(prevRes.sacco);
    } catch (e) {
      if (requestSeq !== requestSeqRef.current) return;
      setFetchError(e instanceof Error ? e.message : String(e));
      setPreviousTotalRevenue(0);
      setPreviousTotalExpenses(0);
      setPreviousTotalCogs(0);
      setPreviousTotalOpex(0);
      setPreviousRevenueRows([]);
      setPreviousExpenseRows([]);
      setPreviousCogsRows([]);
      setPreviousOpexRows([]);
      setPreviousSacco(null);
    } finally {
      if (requestSeq !== requestSeqRef.current) return;
      setLoading(false);
    }
  };

  const repairRoomBillingJournalsForPeriod = async () => {
    if (roomBillingJournalIssueIds.length === 0 || roomBillingRepairing) return;
    setRoomBillingRepairing(true);
    setRoomBillingRepairMessage(null);
    try {
      let repaired = 0;
      const errors: string[] = [];
      for (const billingId of roomBillingJournalIssueIds) {
        const result = await syncRoomChargeJournal(billingId, orgId);
        if (result.ok) repaired += 1;
        else errors.push(`${billingId}: ${result.error}`);
      }
      totalsCacheRef.current.clear();
      await fetchData();
      setRoomBillingRepairMessage(
        errors.length > 0
          ? `Repaired ${repaired} room charge journal(s). ${errors.length} issue(s) remain.`
          : `Repaired ${repaired} room charge journal(s).`
      );
    } catch (error) {
      setRoomBillingRepairMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setRoomBillingRepairing(false);
    }
  };

  const netIncome = useMemo(() => {
    if (statementMode === "sacco" && saccoSummary) return saccoSummary.profitForYear;
    if (statementMode === "school") return totalRevenue - totalExpenses;
    return totalRevenue - totalCogs - totalOpex;
  }, [statementMode, saccoSummary, totalRevenue, totalExpenses, totalCogs, totalOpex]);

  const previousNetIncome = useMemo(() => {
    if (statementMode === "sacco" && previousSacco) return previousSacco.profitForYear;
    if (statementMode === "school") return previousTotalRevenue - previousTotalExpenses;
    return previousTotalRevenue - previousTotalCogs - previousTotalOpex;
  }, [
    statementMode,
    previousSacco,
    previousTotalRevenue,
    previousTotalExpenses,
    previousTotalCogs,
    previousTotalOpex,
  ]);

  /** Retail / manufacturing three-section layout: revenue minus COGS. */
  const grossProfit = useMemo(() => totalRevenue - totalCogs, [totalRevenue, totalCogs]);
  const previousGrossProfit = useMemo(
    () => previousTotalRevenue - previousTotalCogs,
    [previousTotalRevenue, previousTotalCogs]
  );
  const previousRevenueById = useMemo(
    () => new Map(previousRevenueRows.map((r) => [r.account_id, r.total])),
    [previousRevenueRows]
  );
  const previousExpenseById = useMemo(
    () => new Map(previousExpenseRows.map((r) => [r.account_id, r.total])),
    [previousExpenseRows]
  );
  const previousCogsById = useMemo(
    () => new Map(previousCogsRows.map((r) => [r.account_id, r.total])),
    [previousCogsRows]
  );
  const previousOpexById = useMemo(
    () => new Map(previousOpexRows.map((r) => [r.account_id, r.total])),
    [previousOpexRows]
  );

  const hasNegativeRevenue = revenue.some((r) => r.total < 0);
  const hasNegativeExpense =
    expenses.some((e) => e.total < 0) || cogsRows.some((r) => r.total < 0) || opexRows.some((r) => r.total < 0);
  const hasRenderedData =
    revenue.length > 0 ||
    expenses.length > 0 ||
    totalRevenue !== 0 ||
    totalExpenses !== 0 ||
    compareRange !== "none";
  const initialLoading = loading && !hasRenderedData;
  const refreshing = loading && hasRenderedData;

  const periodLabel = useMemo(() => {
    const { from, to } = computeRangeInTimezone(dateRange, customFrom, customTo);
    const basisLabel = basis === "cash" ? "Cash basis" : "Accrual basis";
    const endInclusive = toBusinessDateString(new Date(to.getTime() - 1));
    return `${toBusinessDateString(from)} to ${endInclusive} (${basisLabel})`;
  }, [dateRange, customFrom, customTo, basis]);

  const fileStamp = useMemo(() => {
    const { to } = computeRangeInTimezone(dateRange, customFrom, customTo);
    return toBusinessDateString(new Date(to.getTime() - 1));
  }, [dateRange, customFrom, customTo]);
  const pieColors = ["#0ea5e9", "#8b5cf6", "#10b981", "#f59e0b", "#ef4444", "#14b8a6", "#6366f1", "#84cc16", "#ec4899", "#22c55e", "#f97316", "#64748b"];

  const openDrilldown = async (account: { id: string; code: string; name: string; type: "income" | "expense" }) => {
    const isUnallocatedSupplierPayments = account.id === "cash-basis-unallocated-supplier-payments";
    setDrillAccount({ ...account, source: isUnallocatedSupplierPayments ? "supplier_payments" : "gl" });
    setDrillRows([]);
    setDrillError(null);
    setDrillLoading(true);
    try {
      const effectiveCustomFrom = dateRange === "custom" ? debouncedCustomFrom : customFrom;
      const effectiveCustomTo = dateRange === "custom" ? debouncedCustomTo : customTo;
      const { from, to } = computeRangeInTimezone(dateRange, effectiveCustomFrom, effectiveCustomTo);
      const fromStr = toBusinessDateString(from);
      const toStrInclusive = toBusinessDateString(new Date(to.getTime() - 1));
      if (isUnallocatedSupplierPayments) {
        let paymentsQuery = supabase
          .from("vendor_payments")
          .select("id,amount,payment_date,payment_method,reference,vendors(name)")
          .is("bill_id", null)
          .gte("payment_date", fromStr)
          .lte("payment_date", toStrInclusive)
          .order("payment_date", { ascending: false });
        if (orgId) paymentsQuery = paymentsQuery.eq("organization_id", orgId);
        const { data, error } = await paymentsQuery;
        if (error) throw new Error(error.message);
        setDrillRows(((data || []) as Array<{ id: string; amount: number | null; payment_date: string | null; payment_method: string | null; reference: string | null; vendors?: { name?: string | null } | { name?: string | null }[] | null }>).map((payment) => {
          const vendor = Array.isArray(payment.vendors) ? payment.vendors[0] : payment.vendors;
          return {
            id: payment.id,
            entry_date: payment.payment_date || "",
            description: vendor?.name || "Supplier payment",
            transaction_id: payment.reference,
            reference_type: "vendor_payment",
            debit: Number(payment.amount || 0),
            credit: 0,
            line_description: payment.payment_method ? `Payment method: ${payment.payment_method}` : null,
          };
        }));
        return;
      }
      const q = supabase
        .from("journal_entry_lines")
        .select(
          "id, debit, credit, line_description, journal_entries!inner(id, entry_date, description, transaction_id, reference_type), gl_accounts!inner(id)"
        )
        .eq("gl_account_id", account.id)
        .gte("journal_entries.entry_date", fromStr)
        .lte("journal_entries.entry_date", toStrInclusive)
        .eq("journal_entries.is_posted", true)
        .eq("journal_entries.is_deleted", false)
        .order("entry_date", { ascending: false, referencedTable: "journal_entries" })
        .order("id", { ascending: true });
      if (basis === "cash") {
        q.in("journal_entries.reference_type", [...CASH_BASIS_REFERENCE_TYPES]);
      }
      const data: Array<{
        id: string;
        debit: number;
        credit: number;
        line_description: string | null;
        journal_entries: { entry_date: string; description: string; transaction_id: string | null; reference_type: string | null } | null;
      }> = [];
      for (let pageFrom = 0; ; pageFrom += JOURNAL_LINE_PAGE_SIZE) {
        const { data: pageData, error } = await filterJournalLinesByOrganizationId(
          q.range(pageFrom, pageFrom + JOURNAL_LINE_PAGE_SIZE - 1),
          orgId,
          superAdmin
        );
        if (error) throw new Error(error.message);
        data.push(...((pageData || []) as typeof data));
        if ((pageData || []).length < JOURNAL_LINE_PAGE_SIZE) break;
      }
      const rows = data.map((r) => ({
        id: r.id,
        entry_date: r.journal_entries?.entry_date || "",
        description: r.journal_entries?.description || "",
        transaction_id: r.journal_entries?.transaction_id ?? null,
        reference_type: r.journal_entries?.reference_type ?? null,
        debit: Number(r.debit) || 0,
        credit: Number(r.credit) || 0,
        line_description: r.line_description,
      }));
      setDrillRows(rows);
    } catch (e) {
      setDrillError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrillLoading(false);
    }
  };

  const openPosDrilldown = (account: AccountTotal) => {
    setDrillAccount({
      id: account.account_id,
      code: account.account_code,
      name: account.account_name,
      type: "income",
      source: "pos",
    });
    setDrillError(null);
    setDrillLoading(false);
    setDrillRows(
      operationalRevenueDetails
        .filter((detail) => detail.accountId === account.account_id)
        .map((detail) => ({
          id: detail.id,
          entry_date: detail.date,
          description: detail.description,
          transaction_id: detail.reference,
          reference_type: "pos",
          debit: 0,
          credit: detail.amount,
          line_description: detail.description,
        }))
    );
  };

  const ugxOpts = { currency: "UGX" as const, locale: "en-UG" as const };
  const fmtUgx = (n: number) => formatCurrency(n, ugxOpts);

  const manufacturingSchedule = (statement: ManufacturingStatement | null): Array<[string, number]> => statement ? [
    ["Opening finished goods inventory", statement.openingFinished],
    ["Add: cost of goods manufactured", statement.cogm],
    ["Goods available for sale", statement.openingFinished + statement.cogm],
    ["Less: closing finished goods inventory", -statement.closingFinished],
    ["Cost of finished goods sold", statement.costOfSales],
  ] : [];
  const manufacturingExportRows = manufacturingSchedule(manufacturing).map(([label, amount]) => ["", label, fmtUgx(amount)]);

  const exportExcel = () => {
    const head: (string | number)[][] = [["Income Statement", periodLabel], []];

    if (statementMode === "sacco" && saccoSummary) {
      const incomeRows = saccoIncomeLinesDisplayed.map(([label, val]) => [label, fmtUgx(val)] as (string | number)[]);
      const expenditureRows = saccoExpenditureLinesDisplayed.map(([label, val]) => [label, fmtUgx(val)] as (string | number)[]);
      const rows: (string | number)[][] = [...head, ["Income"], ...incomeRows, [], ["Expenditure"], ...expenditureRows];
      downloadXlsx(`income-statement-${fileStamp}.xlsx`, rows, { companyName, sheetName: "Income Statement" });
      return;
    }

    if (statementMode === "school") {
      const rows: (string | number)[][] = [
        ...head,
        ["Income"],
        ["Code", "Name", "Amount"],
        ...revenueDisplayed.map((r) => [r.account_code, r.account_name, fmtUgx(r.total)]),
        ["", "Total income", fmtUgx(totalRevenue)],
        [],
        ["Expenditure"],
        ["Code", "Name", "Amount"],
        ...expensesDisplayed.map((e) => [e.account_code, e.account_name, fmtUgx(e.total)]),
        ["", "Total expenditure", fmtUgx(totalExpenses)],
        [],
        ["", "Net income", fmtUgx(netIncome)],
      ];
      downloadXlsx(`income-statement-${fileStamp}.xlsx`, rows, { companyName, sheetName: "Income Statement" });
      return;
    }

    const rows: (string | number)[][] = [
      ...head,
      ["Revenue"],
      ["Code", "Name", "Amount"],
      ...revenueDisplayed.map((r) => [r.account_code, r.account_name, fmtUgx(r.total)]),
      ["", "Total revenue", fmtUgx(totalRevenue)],
      [],
      ["Cost of goods sold"],
      ["Code", "Name", "Amount"],
      ...manufacturingExportRows,
      ...cogsDisplayed.map((r) => [r.account_code, r.account_name, fmtUgx(r.total)]),
      ["", "Total cost of goods sold", fmtUgx(totalCogs)],
      ...(manufacturing ? [["", "Posted cost-of-sales accounts (reconciliation only)", fmtUgx(manufacturingLedgerCogs)], ["", "Reconciliation difference", fmtUgx(totalCogs - manufacturingLedgerCogs)]] : []),
      ["", "Gross profit", fmtUgx(grossProfit)],
      [],
      ["Operating expenses"],
      ["Code", "Name", "Amount"],
      ...opexDisplayed.map((e) => [e.account_code, e.account_name, fmtUgx(e.total)]),
      ["", "Total operating expenses", fmtUgx(totalOpex)],
      [],
      ["", "Net income", fmtUgx(netIncome)],
    ];
    downloadXlsx(`income-statement-${fileStamp}.xlsx`, rows, { companyName, sheetName: "Income Statement" });
  };

  const exportPdf = () => {
    if (statementMode === "sacco" && saccoSummary) {
      exportAccountingPdf({
        title: "Income Statement (SACCO)",
        subtitle: periodLabel,
        filename: `income-statement-${fileStamp}.pdf`,
        companyName,
        sections: [
          {
            title: "Income",
            head: ["Line", "Amount"],
            body: [...saccoIncomeLinesDisplayed.map(([label, val]) => [label, fmtUgx(val)]), ["Total income", fmtUgx(totalRevenue)]],
          },
          {
            title: "Expenditure",
            head: ["Line", "Amount"],
            body: [...saccoExpenditureLinesDisplayed.map(([label, val]) => [label, fmtUgx(val)]), ["Total expenditure", fmtUgx(totalExpenses)]],
          },
          { title: "Surplus / (deficit)", head: ["Line", "Amount"], body: [["Net income", fmtUgx(netIncome)]] },
        ],
      });
      return;
    }

    if (statementMode === "school") {
      exportAccountingPdf({
        title: "Income Statement",
        subtitle: periodLabel,
        filename: `income-statement-${fileStamp}.pdf`,
        companyName,
        sections: [
          {
            title: "Income",
            head: ["Code", "Name", "Amount"],
            body: [...revenueDisplayed.map((r) => [r.account_code, r.account_name, fmtUgx(r.total)]), ["", "Total income", fmtUgx(totalRevenue)]],
          },
          {
            title: "Expenditure",
            head: ["Code", "Name", "Amount"],
            body: [...expensesDisplayed.map((e) => [e.account_code, e.account_name, fmtUgx(e.total)]), ["", "Total expenditure", fmtUgx(totalExpenses)]],
          },
          { title: "Surplus / (deficit)", head: ["Line", "Amount"], body: [["Net income", fmtUgx(netIncome)]] },
        ],
        footerLines: [
          `Total income: ${fmtUgx(totalRevenue)}  Total expenditure: ${fmtUgx(totalExpenses)}`,
          `Net income: ${fmtUgx(netIncome)}`,
        ],
      });
      return;
    }

    exportAccountingPdf({
      title: "Income Statement",
      subtitle: periodLabel,
      filename: `income-statement-${fileStamp}.pdf`,
      companyName,
      sections: [
        {
          title: "Revenue",
          head: ["Code", "Name", "Amount"],
          body: [...revenueDisplayed.map((r) => [r.account_code, r.account_name, fmtUgx(r.total)]), ["", "Total revenue", fmtUgx(totalRevenue)]],
        },
        {
          title: "Cost of goods sold",
          head: ["Code", "Name", "Amount"],
          body: [...manufacturingExportRows, ...cogsDisplayed.map((r) => [r.account_code, r.account_name, fmtUgx(r.total)]), ["", "Total cost of goods sold", fmtUgx(totalCogs)], ...(manufacturing ? [["", "Posted COGS (reconciliation only)", fmtUgx(manufacturingLedgerCogs)], ["", "Reconciliation difference", fmtUgx(totalCogs - manufacturingLedgerCogs)]] : [])],
        },
        {
          title: "Gross profit",
          head: ["Line", "Amount"],
          body: [["Gross profit", fmtUgx(grossProfit)]],
        },
        {
          title: "Operating expenses",
          head: ["Code", "Name", "Amount"],
          body: [...opexDisplayed.map((e) => [e.account_code, e.account_name, fmtUgx(e.total)]), ["", "Total operating expenses", fmtUgx(totalOpex)]],
        },
      ],
      footerLines: [
        `Total revenue: ${fmtUgx(totalRevenue)}  COGS: ${fmtUgx(totalCogs)}  Gross profit: ${fmtUgx(grossProfit)}  Operating expenses: ${fmtUgx(totalOpex)}`,
        `Net income: ${fmtUgx(netIncome)}`,
      ],
    });
  };

  return (
    <div className="p-6 md:p-8">
      <div className="mb-8">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-3xl font-bold text-slate-900">Income Statement</h1>
          <PageNotes ariaLabel="Income statement help">
            {statementMode === "school" ? (
              <p>
                <strong>School:</strong> Income and expenditure from posted journals. Tag GL accounts in the chart of accounts (category / name) so
                costs classify correctly.
              </p>
            ) : statementMode === "sacco" ? (
              <p>
                <strong>SACCO:</strong> Lines map from your chart using keywords (interest, fee, loan loss, personnel, administration, finance, tax).
                Adjust account names or categories to match.
              </p>
            ) : statementMode === "manufacturing" ? (
              <p>
                <strong>Manufacturing:</strong> On accrual basis, cost of sales is opening finished goods plus cost of goods manufactured less closing finished goods, plus additional production expenses. Posted COGS is reconciled separately. Production costing
                capitalizes materials, labour, and overhead into WIP / finished goods first; those costs become COGS only when finished goods are sold.
              </p>
            ) : (
              <p>
                <strong>Hotel / retail:</strong> Revenue, <strong>cost of goods sold</strong> (direct costs / inventory COGS), and operating expenses.
                Use GL categories or names containing &quot;cogs&quot;, &quot;cost of goods&quot;, etc. for COGS.
              </p>
            )}
            <p className="mt-2">
              Uses posted journal lines for income and expense accounts (no per-branch filter unless your database has optional{" "}
              <code className="text-xs">journal_entry_lines.dimensions</code>).
            </p>
          </PageNotes>
        </div>
      </div>

      {fetchError && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800" role="alert">
          {fetchError}
        </div>
      )}
      {!fetchError && (hasNegativeRevenue || hasNegativeExpense) && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900" role="alert">
          Negative balances detected in {hasNegativeRevenue ? "revenue" : ""}
          {hasNegativeRevenue && hasNegativeExpense ? " and " : ""}
          {hasNegativeExpense ? "expense" : ""} accounts. Please review source journals for potential posting errors.
        </div>
      )}
      {!fetchError && basis === "cash" && (
        <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-900" role="status">
          Cash basis view is enabled. This report is generated from posted journal entries.
        </div>
      )}
      {!fetchError && showPosFigures && barReconciliation && (
        <div className="mb-4 space-y-2">
          {[
            ["Bar", barReconciliation.posBarSales, barReconciliation.glBarSales, barReconciliation.variance],
            ["Kitchen", barReconciliation.posKitchenSales, barReconciliation.glKitchenSales, barReconciliation.kitchenVariance],
          ].map(([label, posAmount, glAmount, variance]) => (
            <div
              key={String(label)}
              className={`rounded-lg border px-4 py-3 text-sm ${
                Math.abs(Number(variance)) < 0.01
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-200 bg-amber-50 text-amber-900"
              }`}
            >
              <strong>{String(label)} sales reconciliation:</strong> POS {fmtUgx(Number(posAmount))}; general ledger{" "}
              {fmtUgx(Number(glAmount))}; variance {fmtUgx(Number(variance))}.
              {Math.abs(Number(variance)) < 0.01
                ? " The figures agree."
                : " The figures do not agree. Repair past POS journals and confirm the department sales GL mapping."}
            </div>
          ))}
        </div>
      )}
      {!fetchError && showBasisHelp && (
        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700" role="status">
          Basis help: accrual includes full posted sales and COGS for the sale period. Cash recognizes POS sales and COGS
          in proportion to completed payments received during the selected period, plus cash-basis payment and expense journals.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div className="flex flex-wrap gap-4 items-center">
          <select value={dateRange} onChange={(e) => setDateRange(e.target.value as DateRangeKey)} className="border rounded-lg px-3 py-2">
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="this_week">This week</option>
            <option value="this_month">This month</option>
            <option value="last_month">Last month</option>
            <option value="custom">Custom</option>
          </select>
          {dateRange === "custom" && (
            <>
              <input
                type="date"
                value={customFrom}
                onInput={(e) => setCustomFrom(e.currentTarget.value)}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="border rounded-lg px-3 py-2"
              />
              <input
                type="date"
                value={customTo}
                onInput={(e) => setCustomTo(e.currentTarget.value)}
                onChange={(e) => setCustomTo(e.target.value)}
                className="border rounded-lg px-3 py-2"
              />
            </>
          )}
          <select
            value={compareRange}
            onChange={(e) => setCompareRange(e.target.value as "none" | "previous_period" | "same_period_last_year")}
            className="border rounded-lg px-3 py-2"
          >
            <option value="none">No comparison</option>
            <option value="previous_period">Compare with previous period</option>
            <option value="same_period_last_year">Compare with same period last year</option>
          </select>
          <select value={basis} onChange={(e) => setBasis(e.target.value as "accrual" | "cash")} className="border rounded-lg px-3 py-2">
            <option value="accrual">Accrual basis</option>
            <option value="cash">Cash basis</option>
          </select>
          <button
            type="button"
            onClick={() => setShowBasisHelp((v) => !v)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50"
            title={showBasisHelp ? "Hide basis help" : "Show basis help"}
            aria-label={showBasisHelp ? "Hide basis help" : "Show basis help"}
          >
            <Info className="h-4 w-4" />
          </button>
          {(user?.business_type === "hotel" || user?.business_type === "mixed") && (
            <button
              type="button"
              onClick={() => setShowPosFigures((visible) => !visible)}
              className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 hover:bg-slate-50"
              title={showPosFigures ? "Hide POS figures" : "Show POS figures"}
              aria-label={showPosFigures ? "Hide POS figures" : "Show POS figures"}
            >
              {showPosFigures ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              {showPosFigures ? "Hide POS" : "Show POS"}
            </button>
          )}
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showZeroBalanceAccounts}
              onChange={(e) => setShowZeroBalanceAccounts(e.target.checked)}
              className="rounded border-slate-300"
            />
            Show zero-balance accounts
          </label>
          {statementMode === "sacco" && (
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideSaccoZeroSummaryLines}
                onChange={(e) => setHideSaccoZeroSummaryLines(e.target.checked)}
                className="rounded border-slate-300"
              />
              Hide zero summary lines
            </label>
          )}
        </div>
        {statementMode === "manufacturing" && basis === "cash" && <p className="text-sm text-amber-800">The manufacturing inventory schedule requires accrual basis. Cash basis shows the cash-basis ledger report.</p>}
        {!loading && !fetchError && <AccountingExportButtons onExcel={exportExcel} onPdf={exportPdf} />}
      </div>

      {!loading && !fetchError && roomBillingJournalIssueIds.length > 0 && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="font-semibold">Room billing and income statement need reconciliation</p>
              <p>
                {roomBillingJournalIssueIds.length} accommodation billing entr{roomBillingJournalIssueIds.length === 1 ? "y has" : "ies have"} no matching room-charge journal, or the journal date does not match the room night.
              </p>
            </div>
            <button
              type="button"
              onClick={repairRoomBillingJournalsForPeriod}
              disabled={roomBillingRepairing}
              className="self-start rounded-lg border border-amber-300 bg-white px-3 py-2 font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-60"
            >
              {roomBillingRepairing ? "Repairing..." : "Repair room journals"}
            </button>
          </div>
        </div>
      )}
      {!loading && roomBillingRepairMessage && (
        <div className="mb-4 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
          {roomBillingRepairMessage}
        </div>
      )}

      {initialLoading ? (
        <div className="space-y-4 max-w-2xl">
          <div className="h-10 w-56 rounded-lg bg-slate-200 animate-pulse" />
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="h-5 w-40 rounded bg-slate-200 animate-pulse" />
            <div className="h-4 w-full rounded bg-slate-100 animate-pulse" />
            <div className="h-4 w-full rounded bg-slate-100 animate-pulse" />
            <div className="h-4 w-3/4 rounded bg-slate-100 animate-pulse" />
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="h-5 w-40 rounded bg-slate-200 animate-pulse" />
            <div className="h-4 w-full rounded bg-slate-100 animate-pulse" />
            <div className="h-4 w-full rounded bg-slate-100 animate-pulse" />
            <div className="h-4 w-3/4 rounded bg-slate-100 animate-pulse" />
          </div>
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-6 items-start ${compareRange !== "none" ? "xl:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)]" : ""}`}>
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden max-w-3xl">
          {refreshing && (
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
              Refreshing report...
            </div>
          )}
          {statementMode === "sacco" && saccoSummary ? (
            <>
              <div className="p-4 border-b bg-slate-50 font-semibold text-slate-900">Income</div>
              <table className="w-full text-sm">
                <tbody>
                  {saccoIncomeLinesDisplayed.length === 0 ? (
                    <tr className="border-t">
                      <td colSpan={2} className="p-3 text-slate-500">
                        No non-zero income summary lines (turn off &quot;Hide zero summary lines&quot; to show all).
                      </td>
                    </tr>
                  ) : (
                    saccoIncomeLinesDisplayed.map((row) => {
                      const [label, val, bold] = row;
                      return (
                        <tr key={label} className="border-t">
                          <td className={`p-3 ${bold ? "font-semibold" : ""}`}>{label}</td>
                          <td className={`p-3 text-right ${bold ? "font-semibold" : ""}`}>{fmtUgx(val)}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              <div className="p-4 border-t border-b bg-slate-50 font-semibold text-slate-900">Expenditure</div>
              <table className="w-full text-sm">
                <tbody>
                  {saccoExpenditureLinesDisplayed.length === 0 ? (
                    <tr className="border-t">
                      <td colSpan={2} className="p-3 text-slate-500">
                        No non-zero expenditure summary lines (turn off &quot;Hide zero summary lines&quot; to show all).
                      </td>
                    </tr>
                  ) : (
                    saccoExpenditureLinesDisplayed.map((row) => {
                      const [label, val, bold] = row;
                      return (
                        <tr key={label} className="border-t">
                          <td className={`p-3 ${bold ? "font-semibold" : ""}`}>{label}</td>
                          <td className={`p-3 text-right ${bold ? "font-semibold" : ""}`}>{fmtUgx(val)}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </>
          ) : statementMode === "school" ? (
            <>
              <div className="p-4 border-b bg-slate-50 font-medium">Income</div>
              <table className="w-full text-sm">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-3 text-left">Code</th>
                    <th className="p-3 text-left">Account</th>
                    <th className="p-3 text-right">% of income</th>
                    <th className="p-3 text-right">Amount</th>
                    {compareRange !== "none" && <th className="p-3 text-right">{previousLabel}</th>}
                  </tr>
                </thead>
                <tbody>
                  {revenueDisplayed.map((r) => (
                    <tr key={r.account_code} className="border-t">
                      <td className="p-3 font-mono">{r.account_code}</td>
                      <td className="p-3">
                        {r.account_id.startsWith("operational-revenue:") ? (
                          r.account_name
                        ) : (
                          <button
                            type="button"
                            onClick={() => openDrilldown({ id: r.account_id, code: r.account_code, name: r.account_name, type: "income" })}
                            className="text-left text-blue-700 hover:underline"
                          >
                            {r.account_name}
                          </button>
                        )}
                      </td>
                      <td className="p-3 text-right text-slate-600">
                        {totalRevenue !== 0 ? `${((r.total / totalRevenue) * 100).toFixed(1)}%` : "0.0%"}
                      </td>
                      <td className={`p-3 text-right ${r.total < 0 ? "text-rose-700 font-medium" : ""}`}>{fmtUgx(r.total)}</td>
                      {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousRevenueById.get(r.account_id) ?? 0)}</td>}
                    </tr>
                  ))}
                  {revenue.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No income accounts
                      </td>
                    </tr>
                  )}
                  {revenue.length > 0 && revenueDisplayed.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No non-zero income accounts (turn on &quot;Show zero-balance accounts&quot; to list all).
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="bg-slate-100 font-medium">
                  <tr>
                    <td colSpan={3} className="p-3 text-right">
                      Total income
                    </td>
                    <td className="p-3 text-right">{fmtUgx(totalRevenue)}</td>
                    {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousTotalRevenue)}</td>}
                  </tr>
                </tfoot>
              </table>
              <div className="p-4 border-t border-b bg-slate-50 font-medium">Expenditure</div>
              <table className="w-full text-sm">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-3 text-left">Code</th>
                    <th className="p-3 text-left">Account</th>
                    <th className="p-3 text-right">% of expenditure</th>
                    <th className="p-3 text-right">Amount</th>
                    {compareRange !== "none" && <th className="p-3 text-right">{previousLabel}</th>}
                  </tr>
                </thead>
                <tbody>
                  {expensesDisplayed.map((e) => (
                    <tr key={e.account_code} className="border-t">
                      <td className="p-3 font-mono">{e.account_code}</td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ id: e.account_id, code: e.account_code, name: e.account_name, type: "expense" })}
                          className="text-left text-blue-700 hover:underline"
                        >
                          {e.account_name}
                        </button>
                      </td>
                      <td className="p-3 text-right text-slate-600">
                        {totalExpenses !== 0 ? `${((e.total / totalExpenses) * 100).toFixed(1)}%` : "0.0%"}
                      </td>
                      <td className={`p-3 text-right ${e.total < 0 ? "text-rose-700 font-medium" : ""}`}>{fmtUgx(e.total)}</td>
                      {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousExpenseById.get(e.account_id) ?? 0)}</td>}
                    </tr>
                  ))}
                  {expenses.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No expenditure accounts
                      </td>
                    </tr>
                  )}
                  {expenses.length > 0 && expensesDisplayed.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No non-zero expenditure accounts (turn on &quot;Show zero-balance accounts&quot; to list all).
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="bg-slate-100 font-medium">
                  <tr>
                    <td colSpan={3} className="p-3 text-right">
                      Total expenditure
                    </td>
                    <td className="p-3 text-right">{fmtUgx(totalExpenses)}</td>
                    {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousTotalExpenses)}</td>}
                  </tr>
                </tfoot>
              </table>
              <div className="p-4 border-t bg-emerald-50 font-bold text-lg">
                <span className="inline-block w-full text-right">Net income: {fmtUgx(netIncome)}</span>
              </div>
            </>
          ) : (
            <>
              <div className="p-4 border-b bg-slate-50 font-medium">Revenue</div>
              <table className="w-full text-sm">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-3 text-left">Code</th>
                    <th className="p-3 text-left">Account</th>
                    <th className="p-3 text-right">% of revenue</th>
                    <th className="p-3 text-right">Amount</th>
                    {compareRange !== "none" && <th className="p-3 text-right">{previousLabel}</th>}
                  </tr>
                </thead>
                <tbody>
                  {revenueDisplayed.map((r) => (
                    <tr key={r.account_code} className="border-t">
                      <td className="p-3 font-mono">{r.account_code}</td>
                      <td className="p-3">
                        {r.account_id.startsWith("operational-revenue:") ? (
                          r.account_name
                        ) : (
                          <button
                            type="button"
                            onClick={() => openDrilldown({ id: r.account_id, code: r.account_code, name: r.account_name, type: "income" })}
                            className="text-left text-blue-700 hover:underline"
                          >
                            {r.account_name}
                          </button>
                        )}
                      </td>
                      <td className="p-3 text-right text-slate-600">
                        {totalRevenue !== 0 ? `${((r.total / totalRevenue) * 100).toFixed(1)}%` : "0.0%"}
                      </td>
                      <td className={`p-3 text-right ${r.total < 0 ? "text-rose-700 font-medium" : ""}`}>{fmtUgx(r.total)}</td>
                      {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousRevenueById.get(r.account_id) ?? 0)}</td>}
                    </tr>
                  ))}
                  {revenue.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No revenue accounts
                      </td>
                    </tr>
                  )}
                  {revenue.length > 0 && revenueDisplayed.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No non-zero revenue accounts (turn on &quot;Show zero-balance accounts&quot; to list all).
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="bg-slate-100 font-medium">
                  <tr>
                    <td colSpan={3} className="p-3 text-right">
                      Total revenue
                    </td>
                    <td className="p-3 text-right">{fmtUgx(totalRevenue)}</td>
                    {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousTotalRevenue)}</td>}
                  </tr>
                </tfoot>
              </table>
              {showPosFigures && operationalRevenueRows.length > 0 && (
                <>
                  <div className="border-t border-b bg-blue-50 p-4">
                    <div className="font-medium text-blue-950">POS and room-billing figures</div>
                    <div className="text-xs text-blue-800">Supporting operational figures only; these do not change the GL income statement totals.</div>
                  </div>
                  <table className="w-full text-sm">
                    <thead className="bg-blue-50/60">
                      <tr>
                        <th className="p-3 text-left">Code</th>
                        <th className="p-3 text-left">Operational source</th>
                        <th className="p-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {operationalRevenueRows.map((row) => (
                        <tr key={row.account_id} className="border-t border-blue-100">
                          <td className="p-3 font-mono">{row.account_code}</td>
                          <td className="p-3">
                            <button
                              type="button"
                              onClick={() => openPosDrilldown(row)}
                              className="text-left text-blue-700 hover:underline"
                            >
                              {row.account_name}
                            </button>
                          </td>
                          <td className="p-3 text-right font-medium">{fmtUgx(row.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-blue-50 font-medium">
                      <tr>
                        <td colSpan={2} className="p-3 text-right">Total operational figures</td>
                        <td className="p-3 text-right">{fmtUgx(operationalRevenueTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </>
              )}
              <div className="p-4 border-t border-b bg-slate-50 font-medium">Cost of sales</div>
              {manufacturing && <div className="p-4 space-y-3">
                <a className="text-blue-700 hover:underline" href={`?page=manufacturing_account&from=${toBusinessDateString(computeRangeInTimezone(dateRange, debouncedCustomFrom, debouncedCustomTo).from)}&to=${toBusinessDateString(new Date(computeRangeInTimezone(dateRange, debouncedCustomFrom, debouncedCustomTo).to.getTime() - 1))}`}>Open separate manufacturing account →</a>
                <table className="w-full text-sm"><thead><tr><th className="p-2 text-left">Cost of sales calculation</th><th className="p-2 text-right">Amount</th>{compareRange !== "none" && <th className="p-2 text-right">{previousLabel}</th>}</tr></thead><tbody>
                  {manufacturingSchedule(manufacturing).map(([label, amount], index) => <tr key={label} className="border-t"><td className="p-2">{label}</td><td className="p-2 text-right tabular-nums">{fmtUgx(amount)}</td>{compareRange !== "none" && <td className="p-2 text-right">{fmtUgx(manufacturingSchedule(previousManufacturing)[index]?.[1] || 0)}</td>}</tr>)}
                </tbody></table>
                {Math.abs(totalCogs - manufacturingLedgerCogs) > 0.01 && <p role="alert" className="rounded bg-amber-50 p-3 text-amber-900">Reconciliation difference: {fmtUgx(totalCogs - manufacturingLedgerCogs)}. Calculated cost of sales including additional production expenses: {fmtUgx(totalCogs)}; posted cost-of-sales accounts: {fmtUgx(manufacturingLedgerCogs)}. Review reversals, inventory adjustments and unposted production costs before relying on profit.</p>}
                <p className="text-xs text-slate-600">Additional production expenses below are added once. Posted sale-time COGS is shown for reconciliation and is not added again.</p>
              </div>}
              <table className="w-full text-sm">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-3 text-left">Code</th>
                    <th className="p-3 text-left">Account</th>
                    <th className="p-3 text-right">% of revenue</th>
                    <th className="p-3 text-right">Amount</th>
                    {compareRange !== "none" && <th className="p-3 text-right">{previousLabel}</th>}
                  </tr>
                </thead>
                <tbody>
                  {cogsDisplayed.map((r) => (
                    <tr key={r.account_code} className="border-t">
                      <td className="p-3 font-mono">{r.account_code}</td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ id: r.account_id, code: r.account_code, name: r.account_name, type: "expense" })}
                          className="text-left text-blue-700 hover:underline"
                        >
                          {r.account_name}
                        </button>
                      </td>
                      <td className="p-3 text-right text-slate-600">
                        {totalRevenue !== 0 ? `${((r.total / totalRevenue) * 100).toFixed(1)}%` : "0.0%"}
                      </td>
                      <td className={`p-3 text-right ${r.total < 0 ? "text-rose-700 font-medium" : ""}`}>{fmtUgx(r.total)}</td>
                      {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousCogsById.get(r.account_id) ?? 0)}</td>}
                    </tr>
                  ))}
                  {cogsRows.length === 0 && !manufacturing && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No COGS accounts (tag direct costs in your chart).
                      </td>
                    </tr>
                  )}
                  {cogsRows.length > 0 && cogsDisplayed.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No non-zero COGS lines (turn on &quot;Show zero-balance accounts&quot; to list all).
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="bg-slate-100 font-medium">
                  <tr>
                    <td colSpan={3} className="p-3 text-right">
                      Total cost of sales
                    </td>
                    <td className="p-3 text-right">{fmtUgx(totalCogs)}</td>
                    {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousTotalCogs)}</td>}
                  </tr>
                </tfoot>
              </table>
              <table className="w-full text-sm border-t-2 border-slate-200">
                <tbody>
                  <tr className="bg-slate-100">
                    <td colSpan={2} className="p-3 text-right font-semibold text-slate-900">Gross profit</td>
                    <td className="p-3 text-right font-normal text-slate-600">
                      {totalRevenue !== 0 ? `${((grossProfit / totalRevenue) * 100).toFixed(1)}%` : "0.0%"}
                    </td>
                    <td className={`p-3 text-right font-semibold ${grossProfit < 0 ? "text-rose-700" : "text-slate-900"}`}>
                      {fmtUgx(grossProfit)}
                    </td>
                  </tr>
                </tbody>
              </table>
              <div className="p-4 border-t border-b bg-slate-50 font-medium">
                Operating expenses
                {statementMode === "manufacturing" ? (
                  <span className="block text-xs font-normal text-slate-600 mt-1">
                    (General &amp; administrative — production costs are under COGS above.)
                  </span>
                ) : null}
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-3 text-left">Code</th>
                    <th className="p-3 text-left">Account</th>
                    <th className="p-3 text-right">% of revenue</th>
                    <th className="p-3 text-right">Amount</th>
                    {compareRange !== "none" && <th className="p-3 text-right">{previousLabel}</th>}
                  </tr>
                </thead>
                <tbody>
                  {opexDisplayed.map((e) => (
                    <tr key={e.account_code} className="border-t">
                      <td className="p-3 font-mono">{e.account_code}</td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => openDrilldown({ id: e.account_id, code: e.account_code, name: e.account_name, type: "expense" })}
                          className="text-left text-blue-700 hover:underline"
                        >
                          {e.account_name}
                        </button>
                      </td>
                      <td className="p-3 text-right text-slate-600">
                        {totalRevenue !== 0 ? `${((e.total / totalRevenue) * 100).toFixed(1)}%` : "0.0%"}
                      </td>
                      <td className={`p-3 text-right ${e.total < 0 ? "text-rose-700 font-medium" : ""}`}>{fmtUgx(e.total)}</td>
                      {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousOpexById.get(e.account_id) ?? 0)}</td>}
                    </tr>
                  ))}
                  {opexRows.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No operating expense accounts
                      </td>
                    </tr>
                  )}
                  {opexRows.length > 0 && opexDisplayed.length === 0 && (
                    <tr>
                      <td colSpan={compareRange !== "none" ? 5 : 4} className="p-3 text-slate-500">
                        No non-zero operating expenses (turn on &quot;Show zero-balance accounts&quot; to list all).
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="bg-slate-100 font-medium">
                  <tr>
                    <td colSpan={3} className="p-3 text-right">
                      Total operating expenses
                    </td>
                    <td className="p-3 text-right">{fmtUgx(totalOpex)}</td>
                    {compareRange !== "none" && <td className="p-3 text-right">{fmtUgx(previousTotalOpex)}</td>}
                  </tr>
                </tfoot>
              </table>
              <div className="p-4 border-t bg-emerald-50 font-bold text-lg">
                <span className="inline-block w-full text-right">Net income: {fmtUgx(netIncome)}</span>
              </div>
            </>
          )}
          </div>
          {!fetchError && compareRange !== "none" && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden max-w-2xl xl:max-w-none">
              {refreshing && (
                <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
                  Refreshing comparison...
                </div>
              )}
              <div className="p-4 border-b bg-slate-50 font-medium">Comparison ({previousLabel})</div>
              <table className="w-full text-sm">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-3 text-left">Metric</th>
                    <th className="p-3 text-right">Current</th>
                    <th className="p-3 text-right">{previousLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {statementMode === "sacco" && saccoSummary ? (
                    <>
                      <tr className="border-t">
                        <td className="p-3">Total income</td>
                        <td className="p-3 text-right">{fmtUgx(saccoSummary.totalIncome)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousSacco?.totalIncome ?? 0)}</td>
                      </tr>
                      <tr className="border-t">
                        <td className="p-3">Total expenses</td>
                        <td className="p-3 text-right">{fmtUgx(saccoSummary.totalExpenditure)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousSacco?.totalExpenditure ?? 0)}</td>
                      </tr>
                      <tr className="border-t font-medium bg-slate-50">
                        <td className="p-3">Profit for the year</td>
                        <td className="p-3 text-right">{fmtUgx(netIncome)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousNetIncome)}</td>
                      </tr>
                    </>
                  ) : statementMode === "school" ? (
                    <>
                      <tr className="border-t">
                        <td className="p-3">Income</td>
                        <td className="p-3 text-right">{fmtUgx(totalRevenue)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousTotalRevenue)}</td>
                      </tr>
                      <tr className="border-t">
                        <td className="p-3">Expenditure</td>
                        <td className="p-3 text-right">{fmtUgx(totalExpenses)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousTotalExpenses)}</td>
                      </tr>
                      <tr className="border-t font-medium bg-slate-50">
                        <td className="p-3">Net income</td>
                        <td className="p-3 text-right">{fmtUgx(netIncome)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousNetIncome)}</td>
                      </tr>
                    </>
                  ) : (
                    <>
                      <tr className="border-t">
                        <td className="p-3">Revenue</td>
                        <td className="p-3 text-right">{fmtUgx(totalRevenue)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousTotalRevenue)}</td>
                      </tr>
                      <tr className="border-t">
                        <td className="p-3">Cost of goods sold</td>
                        <td className="p-3 text-right">{fmtUgx(totalCogs)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousTotalCogs)}</td>
                      </tr>
                      <tr className="border-t font-medium bg-slate-50">
                        <td className="p-3">Gross profit</td>
                        <td className="p-3 text-right">{fmtUgx(grossProfit)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousGrossProfit)}</td>
                      </tr>
                      <tr className="border-t">
                        <td className="p-3">Operating expenses</td>
                        <td className="p-3 text-right">{fmtUgx(totalOpex)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousTotalOpex)}</td>
                      </tr>
                      <tr className="border-t font-medium bg-slate-50">
                        <td className="p-3">Net income</td>
                        <td className="p-3 text-right">{fmtUgx(netIncome)}</td>
                        <td className="p-3 text-right">{fmtUgx(previousNetIncome)}</td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {!initialLoading && !fetchError && (
        <div className="mt-6 grid grid-cols-1 xl:grid-cols-2 gap-6 max-w-6xl">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="font-semibold text-slate-800 mb-3">
              {statementMode === "school"
                ? "Income vs expenditure trend"
                : statementMode === "sacco"
                  ? "Income vs expenses trend"
                  : "Revenue vs expenses trend"}
            </h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trendData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" />
                  <YAxis />
                  <Tooltip formatter={(v: number) => formatCurrency(Number(v) || 0, { currency: "UGX", locale: "en-UG" })} />
                  <Legend />
                  <Line type="monotone" dataKey="revenue" stroke="#16a34a" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="expenses" stroke="#7c3aed" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="font-semibold text-slate-800 mb-3">
              {statementMode === "school" || statementMode === "sacco" ? "Expenditure breakdown" : "Operating expense breakdown"}
            </h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={expenseBreakdown} dataKey="value" nameKey="name" outerRadius={100} labelLine={false} label={({ percent = 0 }) => `${(percent * 100).toFixed(1)}%`}>
                    {expenseBreakdown.map((_, idx) => (
                      <Cell key={`slice-${idx}`} fill={pieColors[idx % pieColors.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v: number) => formatCurrency(Number(v) || 0, { currency: "UGX", locale: "en-UG" })} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
      {drillAccount && (
        <div className="fixed inset-0 z-50 bg-black/40 p-4 overflow-y-auto">
          <div className="mx-auto mt-8 w-full max-w-5xl rounded-xl bg-white border border-slate-200 shadow-xl">
            <div className="flex items-center justify-between p-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Drill-down: {drillAccount.code} {drillAccount.name}
                </h3>
                <p className="text-xs text-slate-500">
                  {drillAccount.source === "pos" ? "POS items / billing charges" : drillAccount.source === "supplier_payments" ? "Unallocated supplier payment transactions" : `${drillAccount.type} general ledger transactions`} in selected period
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrillAccount(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50"
              >
                Close
              </button>
            </div>
            <div className="p-4">
              {drillLoading ? (
                <div className="text-slate-500">Loading transactions...</div>
              ) : drillError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">{drillError}</div>
              ) : (
                <div className="overflow-auto max-h-[60vh]">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-100 sticky top-0">
                      <tr>
                        <th className="p-2 text-left">Date</th>
                        <th className="p-2 text-left">Description</th>
                        <th className="p-2 text-left">Ref</th>
                        <th className="p-2 text-right">Debit</th>
                        <th className="p-2 text-right">Credit</th>
                        <th className="p-2 text-right">Impact</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drillRows.map((r) => {
                        const impact = drillAccount.type === "income" ? r.credit - r.debit : r.debit - r.credit;
                        return (
                          <tr key={r.id} className="border-t">
                            <td className="p-2">{r.entry_date}</td>
                            <td className="p-2">
                              <div>{r.description || "—"}</div>
                              {r.line_description ? <div className="text-xs text-slate-500">{r.line_description}</div> : null}
                            </td>
                            <td className="p-2 text-xs text-slate-600">{r.reference_type || "—"} {r.transaction_id ? `#${r.transaction_id}` : ""}</td>
                            <td className="p-2 text-right">{formatCurrency(r.debit, { currency: "UGX", locale: "en-UG" })}</td>
                            <td className="p-2 text-right">{formatCurrency(r.credit, { currency: "UGX", locale: "en-UG" })}</td>
                            <td className="p-2 text-right font-medium">{formatCurrency(impact, { currency: "UGX", locale: "en-UG" })}</td>
                          </tr>
                        );
                      })}
                      {drillRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-4 text-center text-slate-500">
                            No transactions found for this account and filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

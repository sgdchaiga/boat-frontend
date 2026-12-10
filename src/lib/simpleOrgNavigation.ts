import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  Banknote,
  CreditCard,
  ShoppingCart,
  Package,
  FileUp,
  TrendingUp,
  Lightbulb,
  Settings,
  BedDouble,
  Receipt,
  Stethoscope,
  Landmark,
  Calculator,
  Briefcase,
  UsersRound,
  Building2,
} from "lucide-react";
import type { BusinessType } from "@/contexts/AuthContext";
import { HOTEL_PAGE } from "@/lib/hotelPages";
import { PAYROLL_PAGE } from "@/lib/payrollPages";
import { getSimpleOrgDefaultReportRoute } from "@/lib/reportHubCatalog";

export type NavChild =
  | { name: string; page: string; state?: Record<string, unknown> }
  | { group: string; items: { name: string; page: string; state?: Record<string, unknown> }[] };

export type NavLeaf = { name: string; icon: LucideIcon; page: string };
export type NavItem =
  | NavLeaf
  | { name: string; icon: LucideIcon; children: NavChild[] };

export type BuildSimpleOrgNavArgs = {
  businessType: BusinessType | null | undefined;
  dashboardPage: string;
  allowWallet: boolean;
  allowPayroll: boolean;
  allowCommunications: boolean;
  allowManufacturing: boolean;
  manufacturingVersion?: 1 | 2;
  allowBudget: boolean;
  allowInventory?: boolean;
  allowFixedAssets?: boolean;
  salesWorkflow?: "invoice" | "quick_sale" | "both";
  canManageAccounting?: boolean;
  allowAdvancedPms?: boolean;
};

/** Flat report links for simple-org tenants (sidebar + in-app report hub). */
export function getSimpleOrgReportNavChildren(args: { businessType: BusinessType | null | undefined }): NavChild[] {
  const { businessType } = args;
  const isHotelOrMixed = businessType === "hotel" || businessType === "mixed";
  const periodPurchasesReport: NavChild = {
    name: isHotelOrMixed ? "Purchases summary (bills & payments)" : "Purchases summary",
    page: "reports_daily_purchases_summary",
  };
  const purchasesByItemReport: NavChild = {
    name: isHotelOrMixed ? "Purchases report (items & departments)" : "Purchases by item",
    page: "reports_purchases_by_item",
  };

  const clinicPriorityReports: NavChild[] =
    businessType === "clinic"
      ? [
          { name: "Cash flow statement", page: "accounting_cashflow" },
          { name: "Debtors report", page: "retail_credit_invoices", state: { invoiceTab: "credit" } },
          { name: "Stock movement report", page: "reports_stock_movement" },
          { name: "Expense report", page: "reports_expenses" },
        ]
      : [];

  return [
    ...clinicPriorityReports,
    { name: "Daily summary", page: "reports_daily_summary" },
    { name: "Sales report", page: "reports_daily_sales" },
    { name: "POS cash collections", page: "reports_pos_cash_collections" },
    purchasesByItemReport,
    { name: "Goods received & supplier bills", page: "purchases_bills" },
    ...(businessType === "clinic" ? [] : [periodPurchasesReport]),
    ...(businessType !== "clinic" ? [{ name: "Expense report", page: "reports_expenses" as const }] : []),
    { name: "Expense posting comparison", page: "reports_expense_posting_comparison" },
    { name: "Sales by item", page: "reports_sales_by_item" },
    { name: "Stock summary", page: "reports_stock_summary" },
    { name: "Inventory movements", page: "reports_stock_adjustments" },
    ...(businessType === "manufacturing"
      ? [
          { name: "Daily production", page: "reports_manufacturing_daily_production" as const },
          { name: "Debtors report", page: "retail_credit_invoices" as const, state: { invoiceTab: "credit" } },
          { name: "Cash flow statement", page: "accounting_cashflow" as const },
        ]
      : []),
    { name: "Income statement", page: "accounting_income" },
    { name: "Balance sheet", page: "accounting_balance" },
    ...(isHotelOrMixed
      ? [
          { name: "Room billing & cash-in", page: "reports_room_billing" },
          { name: "POS income reconciliation", page: "accounting_pos_income_reconciliation" },
          {
            name: "Debtors (invoice balances)",
            page: "retail_credit_invoices",
            state: { invoiceTab: "credit" },
          },
          { name: "Cash flow statement", page: "accounting_cashflow" },
          { name: "Stock movement", page: "reports_stock_movement" },
        ]
      : []),
  ];
}

/**
 * Primary sidebar for hotel / retail / restaurant / mixed / manufacturing tenants
 * (replaces the legacy multi-section Finance / Purchases tree).
 */
export function buildSimpleOrgNavigation(args: BuildSimpleOrgNavArgs): NavItem[] {
  const {
    businessType,
    dashboardPage,
    allowWallet,
    allowPayroll,
    allowCommunications,
    allowManufacturing,
    allowBudget,
    allowInventory = true,
    allowFixedAssets = false,
    salesWorkflow = "both",
    canManageAccounting = false,
    allowAdvancedPms = false,
  } = args;

  if (businessType === "general_business") {
    const sales: NavChild[] = [
      { name: "Sales overview", page: "retail_dashboard" },
      ...(salesWorkflow !== "invoice" ? [{ name: "Quick Sale (POS)", page: "retail_pos" } as NavChild] : []),
      { name: "Customers", page: "retail_customers" },
      { name: "Quotations & sales orders", page: "retail_pos_orders" },
      { name: "Sales invoices", page: "retail_credit_invoices" },
      { name: "Customer receipts", page: "payments" },
      { name: "Credit notes & returns", page: "retail_credit_invoices", state: { invoiceTab: "credit" } },
      { name: "Customer statements", page: "retail_credit_invoices", state: { invoiceTab: "credit" } },
      { name: "Sales reports", page: "reports_daily_sales" },
    ];
    const accounting: NavChild[] = [
      { name: "Chart of accounts", page: "gl_accounts" },
      ...(canManageAccounting ? [
        { name: "Journal entries", page: "accounting_journal" } as NavChild,
      ] : []),
      { name: "Manual journals", page: "accounting_manual" },
      { name: "General ledger", page: "accounting_gl" },
      ...(allowFixedAssets ? [{ name: "Fixed assets", page: "fixed_assets" } as NavChild] : []),
      { name: "Trial balance", page: "accounting_trial" },
      ...(canManageAccounting ? [
        { name: "Opening balances", page: "data_migration" } as NavChild,
        { name: "Period closing", page: "admin" } as NavChild,
        { name: "EFRIS", page: "efris_management" } as NavChild,
      ] : []),
    ];
    return [
      { name: "Dashboard", icon: LayoutDashboard, page: "general_business_dashboard" },
      { name: "Cashbook", icon: Banknote, page: "general_business_cashbook" },
      { name: "Projects", icon: Briefcase, page: "general_business_projects" },
      { name: "Sales", icon: ShoppingCart, children: sales },
      {
        name: "Purchases",
        icon: CreditCard,
        children: [
          { name: "Suppliers", page: "purchases_vendors" },
          { name: "Purchase orders", page: "purchases_orders" },
          { name: "Cash stock purchase", page: "purchases_bills", state: { cashPurchaseOpen: true } },
          { name: "Supplier bills", page: "purchases_bills" },
          { name: "Supplier payments", page: "purchases_payments" },
          { name: "Debit notes", page: "purchases_credits" },
          { name: "Purchase reports", page: "reports_daily_purchases_summary" },
        ],
      },
      {
        name: "Money",
        icon: Banknote,
        children: [
          { name: "Cash, bank & mobile money", page: "treasury" },
          { name: "Money In", page: "cash_receipts" },
          { name: "Expenses / Money Out", page: "purchases_expenses" },
          { name: "Transfers", page: "treasury", state: { treasuryTab: "movements" } },
          { name: "Reconciliation", page: "accounting_bank_reconciliation" },
        ],
      },
      ...(allowInventory ? [{
        name: "Inventory",
        icon: Package,
        children: [
          { name: "Products & services", page: "Products" },
          ...(allowManufacturing
            ? [{ name: "Process Stock", page: "manufacturing_production_entries", state: { manufacturingMode: "simple" } } as NavChild]
            : []),
          { name: "Stock movements", page: "inventory_stock_adjustments" },
          { name: "Stock balances & counts", page: "inventory_stock_balances" },
          { name: "Inventory reports", page: "reports_stock_summary" },
        ],
      } as NavItem] : []),
      ...(allowManufacturing ? [{
        name: "Manufacturing",
        icon: Package,
        children: [
          { name: "Overview", page: "manufacturing" },
          { name: "Recipes / BOM", page: "manufacturing_bom" },
          { name: "Production orders", page: "manufacturing_work_orders" },
          ...(args.manufacturingVersion === 2 ? [
            { name: "Work centres & routings", page: "manufacturing_operations" },
            { name: "Job cards", page: "manufacturing_job_cards" },
            { name: "Lots & quality", page: "manufacturing_quality" },
          ] : []),
          { name: "Production entries", page: "manufacturing_production_entries" },
          { name: "Costing", page: "manufacturing_costing" },
          { name: "WIP report", page: "manufacturing_wip_report" },
          { name: "Manufacturing account", page: "manufacturing_account" },
        ],
      } as NavItem] : []),
      { name: "Accounting", icon: Calculator, children: accounting },
      {
        name: "Reports",
        icon: TrendingUp,
        children: [
          { name: "Profit and Loss", page: "accounting_income" },
          { name: "Financial Position", page: "accounting_balance" },
          { name: "Cash Flow", page: "accounting_cashflow" },
          { name: "Receivables", page: "retail_credit_invoices", state: { invoiceTab: "credit" } },
          { name: "Payables", page: "reports_daily_purchases_summary" },
          ...(allowInventory ? [{ name: "Inventory", page: "reports_stock_summary" } as NavChild] : []),
          { name: "Tax reports", page: "reports" },
        ],
      },
      {
        name: "Settings",
        icon: Settings,
        children: [
          { name: "Users", page: "staff" },
          { name: "System settings", page: "admin" },
          ...(allowPayroll ? [{ name: "Payroll", page: PAYROLL_PAGE.hub } as NavChild] : []),
          ...(allowBudget ? [{ name: "Budgeting", page: "accounting_budgeting" } as NavChild] : []),
          ...(allowCommunications ? [{ name: "Communications", page: "communications" } as NavChild] : []),
          { name: "Data migration", page: "data_migration" },
          { name: "Integrations", page: "system_integrations" },
        ],
      },
    ];
  }

  const isHotelOrMixed = businessType === "hotel" || businessType === "mixed";
  const isRestaurant = businessType === "restaurant";
  /** Guest-facing ops + POS; retail-only keeps a single “Sales” group */
  const useHotelStyleOps = isHotelOrMixed || isRestaurant;

  const showClinicNav = businessType === "clinic";
  const clinicNav: NavItem[] = showClinicNav
    ? [
        {
          name: "Clinic",
          icon: Stethoscope,
          children: [
            { name: "Patients", page: "clinic_patients" },
            { name: "Consultation", page: "clinic_consultation" },
            { name: "Laboratory", page: "clinic_laboratory" },
          ],
        },
      ]
    : [];

  const transactionsMoneyInLabel =
    businessType === "retail" || businessType === "clinic" ? "Other payments" : "Transactions";

  const moneyIn: NavChild[] = [
    { name: "Receive money", page: "cash_receipts" },
    { name: "Customer payments", page: "payments" },
    ...(isHotelOrMixed || businessType === "manufacturing" ? [{ name: "Invoices", page: "retail_credit_invoices" as const }] : []),
    ...(isHotelOrMixed ? [{ name: "Guest billing", page: "billing" as const }] : []),
    ...(isHotelOrMixed ? [{ name: "Room reconciliation", page: "reports_room_billing" as const }] : []),
    { name: transactionsMoneyInLabel, page: "transactions" },
    /** Controlled journals are also used for non-sales receipts, corrections and capital introductions. */
    { name: "Manual journals", page: "accounting_manual" },
    ...(allowWallet ? [{ name: "Wallet", page: "wallet" as const }] : []),
  ];

  const moneyOut: NavChild[] = [
    { name: "Spend money", page: "purchases_expenses" },
    { name: "Pay suppliers", page: "purchases_payments" },
    { name: "Cash-out reconciliation", page: "purchases_cash_out_reconciliation" },
    /** Misc cash out / non-supplier spend — balanced GL entry (debit expense etc., credit bank/cash), not sales receipts */
    { name: "Other expenditures", page: "accounting_manual" },
  ];

  const retailSales: NavChild[] =
    businessType === "clinic"
      ? [
          { name: "POS", page: "clinic_pos" },
          { name: "Orders", page: "retail_pos_orders" },
          { name: "Invoices", page: "retail_credit_invoices" },
        ]
      : [
          { name: "POS", page: "retail_pos" },
          { name: "Orders", page: "retail_pos_orders" },
          { name: "Customers", page: "retail_customers" },
          { name: "Invoices", page: "retail_credit_invoices" },
          ...(businessType === "manufacturing"
            ? [{ name: "Price lists", page: "manufacturing_price_lists" as const }]
            : []),
        ];

  const stock: NavChild[] = [
    { name: "Items", page: "Products" },
    { name: "Buy stock", page: "purchases_orders" },
    { name: "Receive stock / GRN bills", page: "purchases_bills" },
    { name: "Cash stock purchase", page: "purchases_bills", state: { cashPurchaseOpen: true } },
    { name: "Suppliers", page: "purchases_vendors" },
    { name: "Stock levels", page: "inventory_stock_balances" },
    { name: "Inventory movements", page: "inventory_stock_adjustments" },
  ];

  const settings: NavChild[] = [
    { name: "Users", page: "staff" },
    { name: "System settings", page: "admin" },
    { name: "Data migration", page: "data_migration" },
    ...(isHotelOrMixed ? [{ name: "Rooms setup", page: HOTEL_PAGE.roomsSetup }] : []),
    { name: "Image to Excel / Word", page: "image_document_converter" },
    ...(allowCommunications ? [{ name: "Communications", page: "communications" }] : []),
    { name: "Chart of accounts", page: "gl_accounts" },
    { name: "Journal entries", page: "accounting_journal" },
    { name: "Cost allocation", page: "accounting_cost_allocation" },
    { name: "Cash & float reconciliation", page: "accounting_bank_reconciliation" },
  ];
  if (allowPayroll && businessType !== "manufacturing") {
    settings.push({ name: "Payroll", page: PAYROLL_PAGE.hub });
  }
  settings.push({ name: "Integrations", page: "system_integrations" });
  settings.push({ name: "Ecosystem", page: "ecosystem" });
  settings.push({ name: "BOAT Connect", page: "boat_connect" });
  if (allowBudget) {
    settings.push({ name: "Budgeting", page: "accounting_budgeting" });
  }

  const frontDesk: NavItem | null = isHotelOrMixed
    ? {
        name: "Front Desk",
        icon: BedDouble,
        children: [
          { name: "Reservations", page: "reservations" },
          { name: "Check-in", page: "checkin" },
          { name: "Cash room register", page: "cash_room_register" },
          { name: "Active stays", page: "stays" },
          { name: "Customers", page: "hotel_customers" },
          { name: "Housekeeping", page: "housekeeping" },
          { name: "Rooms setup", page: "rooms" },
          ...(allowAdvancedPms ? [{ name: "Advanced PMS", page: HOTEL_PAGE.advancedPms }] : []),
        ],
      }
    : null;

  /** Hospitality POS vs retail POS stay distinct: hotels/restaurants open waiter POS; standalone retail keeps Sales → Retail POS */
  const posOrdersChildren: NavChild[] = [
    {
      name: "Kitchen, bar & sauna",
      page: "hotel_pos_kitchen_bar",
    },
    { name: "Hotel POS", page: "hotel_pos_waiter" },
  ];
  if (businessType === "mixed") {
    posOrdersChildren.push(
      { name: "Retail POS", page: "retail_pos" },
      { name: "Retail orders", page: "retail_pos_orders" },
    );
  }

  /** Hotel & restaurant / mixed: operations POS / kitchen — billing stays under Money In */
  const posOrders: NavItem | null = useHotelStyleOps
    ? {
        name: "POS / Orders",
        icon: Receipt,
        children: posOrdersChildren,
      }
    : null;

  const core: NavItem[] = [
    { name: "Dashboard", icon: LayoutDashboard, page: dashboardPage },
    ...clinicNav,
    ...(frontDesk ? [frontDesk] : []),
    ...(posOrders ? [posOrders] : []),
    { name: "Treasury", icon: Landmark, page: "treasury" },
    { name: "Money In", icon: Banknote, children: moneyIn },
    { name: "Money Out", icon: CreditCard, children: moneyOut },
  ];

  if (!useHotelStyleOps) {
    core.push({ name: "Sales", icon: ShoppingCart, children: retailSales });
  }
  core.push(
    { name: "Stock", icon: Package, children: stock },
    ...(canManageAccounting ? [{
      name: "Accounting",
      icon: Calculator,
      children: [{ name: "EFRIS", page: "efris_management" }],
    } as NavItem] : []),
    ...(allowManufacturing
      ? [{
          name: "Manufacturing",
          icon: Package,
          children: [
            { name: "Overview", page: "manufacturing" },
            { name: "Recipes / BOM", page: "manufacturing_bom" },
            { name: "Production orders", page: "manufacturing_work_orders" },
            ...(args.manufacturingVersion === 2 ? [
              { name: "Work centres & routings", page: "manufacturing_operations" },
              { name: "Job cards", page: "manufacturing_job_cards" },
              { name: "Lots & quality", page: "manufacturing_quality" },
            ] : []),
            { name: "Production entries", page: "manufacturing_production_entries" },
            { name: "Costing", page: "manufacturing_costing" },
            { name: "WIP report", page: "manufacturing_wip_report" },
            { name: "Stock movement report", page: "reports_stock_movement" },
            { name: "Manufacturing account", page: "manufacturing_account" },
          ],
        } as NavItem]
      : []),
    ...(businessType === "manufacturing" && allowPayroll ? [{
      name: "Payroll",
      icon: UsersRound,
      children: [
        { name: "Overview", page: PAYROLL_PAGE.hub },
        { name: "Employees", page: PAYROLL_PAGE.staff },
        { name: "Salary structure", page: PAYROLL_PAGE.salary },
        { name: "Payroll periods", page: PAYROLL_PAGE.periods },
        { name: "Process payroll", page: PAYROLL_PAGE.run },
        { name: "Review & approve", page: PAYROLL_PAGE.review },
        { name: "Payments", page: PAYROLL_PAGE.payments },
        { name: "Loans & advances", page: PAYROLL_PAGE.loans },
        { name: "Statutory deductions", page: PAYROLL_PAGE.statutory },
        { name: "Payroll reports", page: PAYROLL_PAGE.reports },
        { name: "Settings & accounting", page: PAYROLL_PAGE.settings },
        { name: "Audit trail", page: PAYROLL_PAGE.audit },
      ],
    } as NavItem] : []),
    ...(allowFixedAssets ? [{ name: "Fixed assets", icon: Building2, page: "fixed_assets" } as NavItem] : []),
    /** No per-report sidebar links — category + report pickers live in the in-page reports hub. */
    { name: "Reports", icon: TrendingUp, page: getSimpleOrgDefaultReportRoute(businessType) },
    { name: "Modelling Studio", icon: Calculator, page: "financial_modelling_studio" },
    { name: "Intelligence", icon: Lightbulb, page: "industry_intelligence" },
    { name: "Import", icon: FileUp, page: "data_migration" },
    { name: "Settings", icon: Settings, children: settings }
  );

  return core;
}

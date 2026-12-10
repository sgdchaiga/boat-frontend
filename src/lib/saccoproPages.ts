/** SACCO workspace route ids — use with `?page=` and `onNavigate`. */
export const SACCOPRO_PAGE = {
  overview: "sacco_overview",
  dashboard: "sacco_dashboard",
  /** Board-friendly KPIs from workspace data. */
  performanceDashboard: "sacco_performance_dashboard",
  members: "sacco_members",
  /** Savings / member / loan catalog / member loan portfolio CSV import (Members hub). */
  bulkImport: "sacco_bulk_import",
  /** Legacy cashbook upload (CSV/XLSX), with preview and duplicate protection. */
  cashbookBulkImport: "sacco_cashbook_bulk_import",
  /** Cashbook-mode loan capture and legacy approval-register upload. */
  cashbookLoanImport: "sacco_cashbook_loan_import",
  /** Loan product CSV (catalog) — Loans hub — admins only in UI. */
  loanBulkImport: "sacco_loan_bulk_import",
  /** Member loan accounts / balances CSV — Loans hub — admins only in UI. */
  loanPortfolioImport: "sacco_loan_portfolio_import",
  /** Loans + savings + activity for one member. */
  memberProfile: "sacco_member_profile",
  /** Account types + account number format (rights: Admin → Approval rights). */
  savingsSettings: "sacco_members_savings_settings",
  /** Role permissions & staff overrides (admin). */
  permissions: "sacco_permissions",
  savingsAccountOpen: "sacco_savings_open",
  /** Register of all opened savings product accounts (balances + KYC snapshot). */
  savingsAccountsList: "sacco_savings_accounts_list",
  loans: "sacco_loans",
  loanList: "sacco_loan_list",
  loanInput: "sacco_loan_input",
  loanApproval: "sacco_loan_approval",
  /** Final release of funds (board-cleared applications). */
  loanDisbursement: "sacco_loan_disbursement",
  loanDashboard: "sacco_loan_dashboard",
  loanReports: "sacco_loan_reports",
  /** Savings activity suited for reporting (same data spine as Statements; board-facing label). */
  savingsReports: "sacco_savings_reports",
  /** Hub links to Trial balance / P&L / Balance sheet — not teller-facing. */
  financialSummaries: "sacco_financial_summaries",
  /** Board-ready annual accounts, sourced from posted GL balances. */
  annualAccounts: "sacco_annual_accounts",
  loanRecovery: "sacco_loan_recovery",
  /** Reschedule, restructure, write-off & WO recovery audit. */
  loanServicing: "sacco_loan_servicing",
  loanProvisioning: "sacco_loan_provisioning",
  loanSettings: "sacco_loan_settings",
  loanInterestCalc: "sacco_loan_interest_calc",
  savingsInterest: "sacco_savings_interest",
  /** Read-only savings movements (from workspace cashbook lines). */
  savingsStatements: "sacco_savings_statements",
  fixedDeposit: "sacco_fixed_deposit",
  /** Legacy-style all-member balances, savings products, fixed deposits and rankings. */
  clientPortfolio: "sacco_client_portfolio",
  /** Member-facing account app for balances, loans, fixed deposits, and recent activity. */
  memberApp: "sacco_member_app",
  /** Legacy route kept for existing bookmarks. */
  clientDashboard: "sacco_client_dashboard",
  cashbook: "sacco_cashbook",
  teller: "sacco_teller",
} as const;

export type SaccoproPageId = (typeof SACCOPRO_PAGE)[keyof typeof SACCOPRO_PAGE];

/** Default landing page for `business_type === "sacco"`. */
export const SACCOPRO_HOME_PAGE = SACCOPRO_PAGE.dashboard;

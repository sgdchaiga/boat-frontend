import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Hotel,
  LayoutDashboard,
  CreditCard,
  Receipt,
  FileText,
  UsersRound,
  LogOut,
  Lock,
  Menu,
  X,
  ChevronDown,
  ChevronRight,
  ShoppingCart,
  Settings,
  Building2,
  Shield,
  PiggyBank,
  Banknote,
  TrendingUp,
  GraduationCap,
  BookOpen,
  Wallet,
  Factory,
  MessageSquare,
  Smartphone,
  BarChart3,
  AlertTriangle,
  Link2,
  ArrowLeft,
  Landmark,
  Briefcase,
  PackageCheck,
  Plus,
  FileUp,
  Lightbulb,
  Calculator,
  Search,
  Bell,
  CheckSquare,
  RefreshCw,
  Clock,
  ExternalLink,
} from 'lucide-react';
import { SaccoNewTransactionFab } from './sacco/SaccoNewTransactionFab';
import { APP_SHORT_NAME } from '../constants/branding';
import { SACCOPRO_PAGE } from '@/lib/saccoproPages';
import { MFI_PAGE } from '@/lib/mfiPages';
import { SCHOOL_PAGE } from '@/lib/schoolPages';
import { VSLA_PAGE } from '@/lib/vslaPages';
import { PAYROLL_PAGE } from '@/lib/payrollPages';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { getModuleAccess, isPageAllowedForBusinessType, pageToModuleId } from '../lib/moduleAccess';
import { isPageAllowedForNavRole } from '@/lib/navRoleExperience';
import { practicePageAllowList } from '@/lib/practiceRoleAccess';
import { buildRoleNavigation, getRoleBasedNavMenuTitle, hasRoleScopedNavigation } from '@/lib/roleNavigation';
import { normalizeNavRoleKey } from '@/lib/navRoleExperience';
import { buildSimpleOrgNavigation } from '@/lib/simpleOrgNavigation';
import { useManufacturingVersion } from '@/contexts/ManufacturingVersionContext';
import { isSidebarLeafActive } from '@/lib/navSidebarActiveLeaf';
import {
  getSimpleOrgReportHubCategories,
  isSimpleOrgReportHubRoute,
} from '@/lib/reportHubCatalog';
import { desktopApi } from '@/lib/desktopApi';
import { organizationMembershipLabel } from '@/lib/orgMembership';
import { canRunLocalSyncWorker, localSyncStatusEventName, readLocalSyncStatus } from '@/lib/localSyncStatus';
import { useGeneralBusinessMode } from '@/lib/generalBusinessMode';
import { TerminalLockOverlay } from './system/TerminalLockOverlay';
import { WorkspaceGuide } from './WorkspaceGuide';
import { MobileLiteCenter } from './mobile/MobileLiteCenter';
import { MobilePrivacyLock } from './mobile/MobilePrivacyLock';
import { observeMobileTableCards } from '@/lib/mobileTableCards';
import { setMobileTelemetryOrganization } from '@/lib/mobilePerformance';
import { hydrateHotelConfig, loadHotelConfig } from '@/lib/hotelConfig';
import {
  networkInformation,
  readMobileLitePreference,
  shouldUseMobileLite,
  writeMobileLitePreference,
  type MobileLitePreference,
} from '@/lib/mobileLite';

interface LayoutProps {
  children: ReactNode;
  currentPage: string;
  /** Mirrors `pageState` / query string for active nav on pages with sub-views (e.g. SACCO Teller). */
  pageState?: Record<string, unknown>;
  onNavigate: (page: string, state?: Record<string, unknown>) => void;
  onBack?: () => void;
  canGoBack?: boolean;
}

type NavLeaf = { name: string; icon: typeof FileText; page: string; state?: Record<string, unknown> };
type NavDivider = { kind: 'divider'; id: string };
type NavSectionHeader = { kind: 'section-header'; id: string; title: string };
/** Single link or a labeled subgroup (used under Reports). Optional `state` syncs to URL (e.g. SACCO Teller desk). */
type NavChildTone = 'direct' | 'controlled';
type NavChildLink = {
  name: string;
  page: string;
  state?: Record<string, unknown>;
  /** A visual cue for an immediate-posting route versus an approval-led route. */
  tone?: NavChildTone;
};
export type NavChild =
  | NavChildLink
  | { group: string; items: NavChildLink[] };

type NavItem =
  | NavLeaf
  | NavDivider
  | NavSectionHeader
  | {
      name: string;
      icon: typeof FileText;
      children: NavChild[];
    };

function navSectionAccent(sectionName: string) {
  const map: Record<string, { activeChild: string; groupHeader: string }> = {
    'Front Desk': {
      activeChild: 'bg-sky-500 text-white shadow-sm',
      groupHeader: 'text-sky-100 bg-slate-800/50 border-l-2 border-sky-500',
    },
    Sales: {
      activeChild: 'bg-emerald-500 text-white shadow-sm',
      groupHeader: 'text-emerald-100 bg-slate-800/50 border-l-2 border-emerald-500',
    },
    Purchases: {
      activeChild: 'bg-amber-500 text-white shadow-sm',
      groupHeader: 'text-amber-100 bg-slate-800/50 border-l-2 border-amber-500',
    },
    Inventory: {
      activeChild: 'bg-violet-500 text-white shadow-sm',
      groupHeader: 'text-violet-100 bg-slate-800/50 border-l-2 border-violet-500',
    },
    Manufacturing: {
      activeChild: 'bg-orange-500 text-white shadow-sm',
      groupHeader: 'text-orange-100 bg-slate-800/50 border-l-2 border-orange-500',
    },
    Accounting: {
      activeChild: 'bg-cyan-500 text-white shadow-sm',
      groupHeader: 'text-cyan-100 bg-slate-800/50 border-l-2 border-cyan-500',
    },
    Budget: {
      activeChild: 'bg-sky-600 text-white shadow-sm',
      groupHeader: 'text-sky-100 bg-slate-800/50 border-l-2 border-sky-500',
    },
    Reports: {
      activeChild: 'bg-rose-500 text-white shadow-sm',
      groupHeader: 'text-rose-100 bg-slate-800/50 border-l-2 border-rose-500',
    },
    Loans: {
      activeChild: 'bg-emerald-500 text-white shadow-sm',
      groupHeader: 'text-emerald-100 bg-slate-800/50 border-l-2 border-emerald-500',
    },
    'Students & billing': {
      activeChild: 'bg-indigo-500 text-white shadow-sm',
      groupHeader: 'text-indigo-100 bg-slate-800/50 border-l-2 border-indigo-500',
    },
    Revenue: {
      activeChild: 'bg-teal-500 text-white shadow-sm',
      groupHeader: 'text-teal-100 bg-slate-800/50 border-l-2 border-teal-500',
    },
    'School catalog': {
      activeChild: 'bg-fuchsia-500 text-white shadow-sm',
      groupHeader: 'text-fuchsia-100 bg-slate-800/50 border-l-2 border-fuchsia-500',
    },
    Payroll: {
      activeChild: 'bg-lime-600 text-white shadow-sm',
      groupHeader: 'text-lime-100 bg-slate-800/50 border-l-2 border-lime-500',
    },
    Members: {
      activeChild: 'bg-emerald-500 text-white shadow-sm',
      groupHeader: 'text-emerald-100 bg-slate-800/50 border-l-2 border-emerald-500',
    },
    'POS (Sales)': {
      activeChild: 'bg-emerald-500 text-white shadow-sm',
      groupHeader: 'text-emerald-100 bg-slate-800/50 border-l-2 border-emerald-500',
    },
    'Orders / Kitchen': {
      activeChild: 'bg-orange-500 text-white shadow-sm',
      groupHeader: 'text-orange-100 bg-slate-800/50 border-l-2 border-orange-500',
    },
    'POS / Orders': {
      activeChild: 'bg-orange-500 text-white shadow-sm',
      groupHeader: 'text-orange-100 bg-slate-800/50 border-l-2 border-orange-500',
    },
    'Cash & Bank': {
      activeChild: 'bg-teal-500 text-white shadow-sm',
      groupHeader: 'text-teal-100 bg-slate-800/50 border-l-2 border-teal-500',
    },
    'Money spent': {
      activeChild: 'bg-amber-500 text-white shadow-sm',
      groupHeader: 'text-amber-100 bg-slate-800/50 border-l-2 border-amber-500',
    },
    'Money In': {
      activeChild: 'bg-teal-500 text-white shadow-sm',
      groupHeader: 'text-teal-100 bg-slate-800/50 border-l-2 border-teal-500',
    },
    'Money Out': {
      activeChild: 'bg-amber-500 text-white shadow-sm',
      groupHeader: 'text-amber-100 bg-slate-800/50 border-l-2 border-amber-500',
    },
    Stock: {
      activeChild: 'bg-violet-500 text-white shadow-sm',
      groupHeader: 'text-violet-100 bg-slate-800/50 border-l-2 border-violet-500',
    },
    Settings: {
      activeChild: 'bg-slate-500 text-white shadow-sm',
      groupHeader: 'text-slate-200 bg-slate-800/50 border-l-2 border-slate-500',
    },
    Management: {
      activeChild: 'bg-violet-500 text-white shadow-sm',
      groupHeader: 'text-violet-100 bg-slate-800/50 border-l-2 border-violet-500',
    },
    '📑 Reports': {
      activeChild: 'bg-rose-500 text-white shadow-sm',
      groupHeader: 'text-rose-100 bg-slate-800/50 border-l-2 border-rose-500',
    },
    '⚠️ Arrears': {
      activeChild: 'bg-amber-500 text-white shadow-sm',
      groupHeader: 'text-amber-100 bg-slate-800/50 border-l-2 border-amber-500',
    },
    '🧾 System (restricted)': {
      activeChild: 'bg-slate-500 text-white shadow-sm',
      groupHeader: 'text-slate-200 bg-slate-800/50 border-l-2 border-slate-500',
    },
    Analytics: {
      activeChild: 'bg-indigo-500 text-white shadow-sm',
      groupHeader: 'text-indigo-100 bg-slate-800/50 border-l-2 border-indigo-500',
    },
    Clinic: {
      activeChild: 'bg-emerald-500 text-white shadow-sm',
      groupHeader: 'text-emerald-100 bg-slate-800/50 border-l-2 border-emerald-500',
    },
  };
  return (
    map[sectionName] ?? {
      activeChild: 'bg-brand-600 text-white shadow-sm',
      groupHeader: 'text-brand-100 bg-slate-800/50 border-l-2 border-brand-500',
    }
  );
}

function navChildClasses(tone: NavChildTone | undefined, isActive: boolean, defaultActiveClass: string) {
  if (tone === 'direct') {
    return isActive
      ? 'border-l-2 border-emerald-300 bg-emerald-500 text-white shadow-sm'
      : 'border-l-2 border-emerald-500/70 text-emerald-200 hover:text-emerald-100 hover:bg-emerald-500/15';
  }
  if (tone === 'controlled') {
    return isActive
      ? 'border-l-2 border-amber-200 bg-amber-500 text-white shadow-sm'
      : 'border-l-2 border-amber-500/70 text-amber-200 hover:text-amber-100 hover:bg-amber-500/15';
  }
  return isActive
    ? defaultActiveClass
    : 'text-slate-400 hover:text-white hover:bg-slate-800/60';
}

const singleNavActive = 'bg-brand-600 text-white shadow-sm';
const singleNavIdle = 'text-slate-400 hover:bg-slate-800/80 hover:text-white';

export function Layout({ children, currentPage, pageState = {}, onNavigate, onBack, canGoBack = false }: LayoutProps) {
  const { user, clockOut, lockTerminal, accessSession, isSuperAdmin, isHotelStaff, memberships, switchOrganization } =
    useAuth();
  const [orgSwitching, setOrgSwitching] = useState(false);
  const [liveModuleEntitlements, setLiveModuleEntitlements] = useState({
    enableConvert: false,
    enableBusinessToolkit: false,
  });
  const businessType = user?.business_type ?? null;
  useEffect(() => {
    if (!user?.id) {
      setLiveModuleEntitlements({ enableConvert: false, enableBusinessToolkit: false });
      return;
    }
    let cancelled = false;
    void supabase
      .rpc('current_user_module_entitlements')
      .then(({ data }) => {
        if (cancelled) return;
        const row = (data as Array<{ enable_convert?: boolean; enable_business_toolkit?: boolean }> | null)?.[0];
        setLiveModuleEntitlements({
          enableConvert: row?.enable_convert === true,
          enableBusinessToolkit: row?.enable_business_toolkit === true,
        });
      })
      .catch(() => {
        if (!cancelled) setLiveModuleEntitlements({ enableConvert: false, enableBusinessToolkit: false });
      });
    return () => { cancelled = true; };
  }, [user?.id]);
  const enableConvert = user?.enable_convert === true || liveModuleEntitlements.enableConvert;
  const enableBusinessToolkit =
    user?.enable_business_toolkit === true || liveModuleEntitlements.enableBusinessToolkit;
  const { mode: generalBusinessMode, setMode: setGeneralBusinessMode } = useGeneralBusinessMode(user?.id, user?.organization_id);
  const generalBusinessCashbookEnabled = user?.enable_cashbook_mode === true;
  const effectiveGeneralBusinessMode = generalBusinessCashbookEnabled ? generalBusinessMode : 'modern';
  const [advancedPmsEnabled, setAdvancedPmsEnabled] = useState(
    () => Boolean(loadHotelConfig(user?.organization_id).pms_full_enabled)
  );
  useEffect(() => {
    if (!user?.organization_id || !['hotel', 'mixed'].includes(user.business_type || '')) {
      setAdvancedPmsEnabled(false);
      return;
    }
    let cancelled = false;
    const refresh = () => setAdvancedPmsEnabled(Boolean(loadHotelConfig(user.organization_id).pms_full_enabled));
    void hydrateHotelConfig(user.organization_id).then((config) => {
      if (!cancelled) setAdvancedPmsEnabled(Boolean(config.pms_full_enabled));
    });
    window.addEventListener('boat-hotel-config-change', refresh);
    return () => { cancelled = true; window.removeEventListener('boat-hotel-config-change', refresh); };
  }, [user?.organization_id, user?.business_type]);
  useEffect(() => {
    if (businessType === 'general_business' && !generalBusinessCashbookEnabled && generalBusinessMode === 'cashbook') {
      setGeneralBusinessMode('modern');
    }
  }, [businessType, generalBusinessCashbookEnabled, generalBusinessMode, setGeneralBusinessMode]);
  const standardSchoolMode = user?.school_layout_mode === 'standard';
  const schoolFinanceWorkspaceMode = user?.school_layout_mode === 'finance_workspace';
  const subscriptionStatus = user?.subscription_status ?? "none";
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [litePreference, setLitePreference] = useState<MobileLitePreference>(readMobileLitePreference);
  const [mobileLite, setMobileLite] = useState(() => shouldUseMobileLite());
  const [liteCenterOpen, setLiteCenterOpen] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  /** Submenus stay collapsed until the user clicks the section header (no auto-expand on navigation). */
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  /** The open subgroup for each accordion parent (for example Reports).
   *  An unset parent falls back to the subgroup containing the current page. */
  const [reportSubgroupExpanded, setReportSubgroupExpanded] = useState<Record<string, string | undefined>>({});
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncLastAttemptAt, setSyncLastAttemptAt] = useState<number | null>(null);
  const [syncLastSuccessAt, setSyncLastSuccessAt] = useState<number | null>(null);
  const [syncLastError, setSyncLastError] = useState<string | null>(null);
  const [schoolSearch, setSchoolSearch] = useState('');
  const [schoolYear, setSchoolYear] = useState(() => localStorage.getItem('boat.school.academic_year') || String(new Date().getFullYear()));
  const [schoolTerm, setSchoolTerm] = useState(() => localStorage.getItem('boat.school.term') || 'Term 1');

  const toggleSection = (key: string) => setExpandedSections((s) => {
    const isOpening = !s[key];
    // Dense operational workspaces use a single accordion so opening one area
    // folds the others. VSLA meetings benefit from the same focused navigation.
    if ((schoolFinanceWorkspaceMode || businessType === 'sacco' || businessType === 'vsla') && isOpening) return { [key]: true };
    return { ...s, [key]: isOpening };
  });

  useEffect(() => {
    const refresh = () => {
      const preference = readMobileLitePreference();
      setLitePreference(preference);
      setMobileLite(shouldUseMobileLite(preference));
    };
    const connection = networkInformation();
    const media = window.matchMedia('(max-width: 767px)');
    window.addEventListener('boat-mobile-lite-change', refresh);
    connection?.addEventListener?.('change', refresh);
    media.addEventListener?.('change', refresh);
    return () => {
      window.removeEventListener('boat-mobile-lite-change', refresh);
      connection?.removeEventListener?.('change', refresh);
      media.removeEventListener?.('change', refresh);
    };
  }, []);

  useEffect(() => {
    if (!mobileLite) return;
    const main = document.querySelector<HTMLElement>('main[data-boat-workspace]');
    if (!main) return;
    return observeMobileTableCards(main);
  }, [mobileLite, currentPage]);

  useEffect(() => {
    setMobileTelemetryOrganization(user?.organization_id ?? null);
  }, [user?.organization_id]);

  const toggleMobileLite = () => {
    const next: MobileLitePreference = mobileLite ? 'off' : 'on';
    writeMobileLitePreference(next);
    setLitePreference(next);
    setMobileLite(next === 'on');
  };

  const isReportSubgroupOpen = (sectionName: string, groupName: string, itemPages: string[]) => {
    const selectedGroup = reportSubgroupExpanded[sectionName];
    if (selectedGroup !== undefined) return selectedGroup === groupName;
    return itemPages.includes(currentPage);
  };

  const platformNavigation: NavLeaf[] = [
    { name: 'Overview', icon: LayoutDashboard, page: 'platform_overview' },
    { name: 'Communications', icon: MessageSquare, page: 'communications' },
    { name: 'Organizations', icon: Building2, page: 'platform_organizations' },
    { name: 'Staff accounts', icon: UsersRound, page: 'platform_business_admins' },
    { name: 'Link user to org', icon: Link2, page: 'platform_link_user' },
    { name: 'Business types', icon: Building2, page: 'platform_business_types' },
    { name: 'Subscription plans', icon: CreditCard, page: 'platform_plans' },
    { name: 'Super users', icon: Shield, page: 'platform_superusers' },
  ];

  const enableFixedAssets = user?.enable_fixed_assets === true;
  const enableInsurance = user?.enable_insurance === true;
  const enableAssetVerification =
    businessType === 'accounting_practice' || user?.enable_asset_verification === true;
  const enablePayroll = user?.enable_payroll !== false;
  const enableEfris = user?.enable_efris === true;
  const allowMarketplace = user?.enable_marketplace === true;
  const enableBudget = user?.enable_budget !== false;
  const enableTreasury = user?.enable_treasury !== false;
  const retailOnly = businessType === "retail";
  const clinicTenant = businessType === "clinic";
  const retailLikeTenant = retailOnly || clinicTenant;
  const allowCommunications = !retailLikeTenant && user?.enable_communications !== false;
  const allowWallet = !retailLikeTenant && user?.enable_wallet !== false;
  const allowPayroll = !retailLikeTenant && enablePayroll;
  const allowBudget = !retailLikeTenant && enableBudget;
  const allowAgent = !retailLikeTenant && user?.enable_agent !== false;
  const allowBoatConnect = user?.enable_boat_connect !== false;
  const allowHotelAssessment =
    (businessType === "hotel" || businessType === "mixed") && user?.enable_hotel_assessment !== false;
  const allowManufacturing = user?.enable_manufacturing !== false;
  const canManageMarketplace = Boolean(
    isSuperAdmin || ["admin", "super_admin", "manager"].includes(String(user?.role ?? "").trim().toLowerCase())
  );
  const { version: manufacturingVersion } = useManufacturingVersion();

  const saccoSystemCashbookNav = Boolean(
    isSuperAdmin ||
      ["admin", "accountant", "manager"].includes(String(user?.role ?? "").toLowerCase())
  );
  const saccoPermissionsNav = Boolean(isSuperAdmin || String(user?.role ?? "").toLowerCase() === "admin");
  const saccoRole = String(user?.role ?? "").toLowerCase();
  const saccoIsTeller = saccoRole === "teller";
  const saccoIsLoanOfficer = saccoRole === "loan_officer";
  const saccoCanApprove = Boolean(isSuperAdmin || ["admin", "manager", "accountant"].includes(saccoRole));

  const simpleNavigation: NavItem[] = useMemo(
    () => {
      const fullNavigation = buildSimpleOrgNavigation({
        businessType,
        dashboardPage:
          businessType === "manufacturing"
            ? "manufacturing"
            : clinicTenant
              ? "clinic_dashboard"
              : retailOnly
                ? "retail_dashboard"
                : "dashboard",
        allowWallet,
        allowPayroll,
        allowCommunications,
        allowManufacturing,
        manufacturingVersion,
        allowBudget,
        allowInventory: user?.enable_inventory !== false,
        allowFixedAssets: enableFixedAssets,
        salesWorkflow: user?.sales_workflow || "both",
        canManageAccounting: Boolean(
          isSuperAdmin || ["admin", "manager", "accountant"].includes(String(user?.role || "").trim().toLowerCase())
        ),
        allowAdvancedPms: advancedPmsEnabled,
      });
      if (businessType !== 'general_business' || effectiveGeneralBusinessMode !== 'cashbook') return fullNavigation;
      return [
        { name: 'Cashbook register', icon: BookOpen, page: 'general_business_cashbook' },
        { name: 'Data entry', icon: Plus, children: [
          { name: 'Cashbook entry', page: 'general_business_cashbook_entry' },
          { name: 'Receive money', page: 'cash_receipts' },
          { name: 'Spend money', page: 'purchases_expenses' },
          { name: user?.sales_workflow === 'quick_sale' ? 'Record sale / POS' : 'Issue sales invoice', page: user?.sales_workflow === 'quick_sale' ? 'retail_pos' : 'retail_credit_invoices' },
           { name: 'Record supplier bill', page: 'purchases_bills' },
           ...(user?.enable_inventory !== false ? [{ name: 'Cash stock purchase', page: 'purchases_bills', state: { cashPurchaseOpen: true } }] : []),
           { name: 'Manual journals', page: 'accounting_manual' },
           { name: 'Transfer money', page: 'treasury', state: { treasuryTab: 'movements' } },
          ...(user?.enable_inventory !== false ? [{ name: 'Add stock', page: 'purchases_orders' }] : []),
          ...(allowManufacturing ? [{ name: 'Process Stock', page: 'manufacturing_production_entries', state: { manufacturingMode: 'simple' } }] : []),
        ] },
        { name: 'Daily summary', icon: BarChart3, page: 'general_business_daily_summary' },
        { name: 'Master data', icon: UsersRound, children: [
          { name: 'Customers', page: 'retail_customers' },
          { name: 'Suppliers', page: 'purchases_vendors' },
          ...(user?.enable_inventory !== false ? [{ name: 'Items & stock', page: 'Products' }] : []),
        ] },
        ...(allowManufacturing ? [{ name: 'Manufacturing', icon: Factory, children: [
          { name: 'Overview', page: 'manufacturing' },
          { name: 'Production entries', page: 'manufacturing_production_entries' },
          { name: 'Production orders', page: 'manufacturing_work_orders' },
          { name: 'Recipes / BOM', page: 'manufacturing_bom' },
          { name: 'Costing', page: 'manufacturing_costing' },
        ] }] : []),
        { name: 'Cashbook reports', icon: TrendingUp, children: [
          { name: 'Income statement', page: 'accounting_income' },
          { name: 'Cash flow', page: 'accounting_cashflow' },
          { name: 'Daily sales', page: 'reports_daily_sales' },
          { name: 'Daily purchases', page: 'reports_daily_purchases_summary' },
        ] },
        { name: 'Switch to Modern workspace', icon: LayoutDashboard, page: 'general_business_dashboard' },
      ] as NavItem[];
    },
    [
      businessType,
      retailOnly,
      clinicTenant,
      allowWallet,
      allowPayroll,
      allowCommunications,
      allowManufacturing,
      allowBudget,
      user?.enable_inventory,
      enableFixedAssets,
      user?.sales_workflow,
      user?.enable_inventory,
      effectiveGeneralBusinessMode,
      user?.role,
      isSuperAdmin,
      advancedPmsEnabled,
      manufacturingVersion,
    ]
  );

  const saccoNavigation: NavItem[] = useMemo(
    () => [
      { name: 'Dashboard', icon: LayoutDashboard, page: SACCOPRO_PAGE.dashboard },
      { name: 'Treasury', icon: Landmark, page: 'treasury' },
      { name: 'Agent Hub', icon: Smartphone, page: 'agent_hub' },
      { name: 'Communications', icon: MessageSquare, page: 'communications' },
      {
        name: '👥 Members',
        icon: UsersRound,
        children: [
          { name: 'Member list', page: SACCOPRO_PAGE.members },
          { name: 'Bulk import', page: SACCOPRO_PAGE.bulkImport },
          { name: 'Member app', page: SACCOPRO_PAGE.memberApp },
          { name: 'Member profile', page: SACCOPRO_PAGE.memberProfile },
        ],
      },
      {
        name: '💰 Teller',
        icon: Banknote,
        children: [
          { name: 'Receive money', page: SACCOPRO_PAGE.teller, state: { tellerDesk: 'receive' } },
          { name: 'Give money', page: SACCOPRO_PAGE.teller, state: { tellerDesk: 'give' } },
          { name: 'Transfers', page: SACCOPRO_PAGE.teller, state: { tellerDesk: 'transfer' } },
          { name: 'Daily summary', page: SACCOPRO_PAGE.teller, state: { tellerDesk: 'daily' } },
          {
            name: 'Recent teller activity',
            page: SACCOPRO_PAGE.teller,
            state: { tellerDesk: 'daily', tellerReportsTab: 'recent_activity' },
          },
        ],
      },
      {
        name: '🏦 Loans',
        icon: Building2,
        children: [
          { name: 'Dashboard', page: SACCOPRO_PAGE.loanDashboard },
          { name: 'Applications', page: SACCOPRO_PAGE.loanInput },
          { name: 'Loan product bulk import', page: SACCOPRO_PAGE.loanBulkImport },
          { name: 'Member loan balances import', page: SACCOPRO_PAGE.loanPortfolioImport },
          { name: 'Approvals', page: SACCOPRO_PAGE.loanApproval },
          { name: 'Disbursement', page: SACCOPRO_PAGE.loanDisbursement },
          { name: 'Loan accounts', page: SACCOPRO_PAGE.loanList },
        ],
      },
      {
        name: '💵 Savings',
        icon: Wallet,
        children: [
          { name: 'Accounts', page: SACCOPRO_PAGE.savingsAccountsList },
          { name: 'Statements', page: SACCOPRO_PAGE.savingsStatements },
          { name: 'Interest', page: SACCOPRO_PAGE.savingsInterest },
        ],
      },
      {
        name: '🏦 Fixed deposits',
        icon: PiggyBank,
        children: [
          { name: 'Deposit register', page: SACCOPRO_PAGE.fixedDeposit },
        ],
      },
      { kind: 'section-header', id: 'sacco-mgmt', title: 'Management' },
      {
        name: '📈 Performance',
        icon: TrendingUp,
        page: SACCOPRO_PAGE.performanceDashboard,
      },
      { name: 'Intelligence', icon: Lightbulb, page: 'industry_intelligence' },
      {
        name: '📑 Reports',
        icon: BarChart3,
        children: [
          { name: 'Loan reports', page: SACCOPRO_PAGE.loanReports, state: { loanReportTab: 'summary' } },
          { name: 'Savings reports', page: SACCOPRO_PAGE.savingsReports },
          { name: 'Financial summaries', page: SACCOPRO_PAGE.financialSummaries },
          { name: 'Annual accounts', page: SACCOPRO_PAGE.annualAccounts },
        ],
      },
      {
        name: '⚠️ Arrears',
        icon: AlertTriangle,
        children: [
          { name: 'Overdue loans', page: SACCOPRO_PAGE.loanRecovery, state: { recoveryView: 'overdue' } },
          {
            name: 'Aging',
            page: SACCOPRO_PAGE.loanReports,
            state: { loanReportTab: 'aging' },
          },
          { name: 'Recovery tracking', page: SACCOPRO_PAGE.loanRecovery, state: { recoveryView: 'tracking' } },
        ],
      },
      ...(enablePayroll
        ? [
            {
              name: 'Payroll',
              icon: Wallet,
              children: [
                { name: 'Overview', page: PAYROLL_PAGE.hub },
                { name: 'Employees', page: PAYROLL_PAGE.staff },
                { name: 'Salary Structure', page: PAYROLL_PAGE.salary },
                { name: 'Payroll Periods', page: PAYROLL_PAGE.periods },
                { name: 'Process Payroll', page: PAYROLL_PAGE.run },
                { name: 'Review & Approve', page: PAYROLL_PAGE.review },
                { name: 'Payments', page: PAYROLL_PAGE.payments },
                { name: 'Loans & Advances', page: PAYROLL_PAGE.loans },
                { name: 'Statutory Deductions', page: PAYROLL_PAGE.statutory },
                { name: 'Payroll Reports', page: PAYROLL_PAGE.reports },
                { name: 'Settings & Accounting', page: PAYROLL_PAGE.settings },
                { name: 'Audit Trail', page: PAYROLL_PAGE.audit },
              ],
            } as NavItem,
          ]
        : []),
      { name: 'Wallet', icon: Wallet, page: 'wallet' },
      { name: 'Staff', icon: UsersRound, page: 'staff' },
      ...(saccoPermissionsNav
        ? [{ name: 'Permissions', icon: Shield, page: SACCOPRO_PAGE.permissions } as NavItem]
        : []),
      ...(saccoSystemCashbookNav
        ? [
            {
              name: '🧾 System (restricted)',
              icon: Shield,
              children: [
                {
                  group: 'Accounting',
                  items: [
                    { name: 'Chart of accounts', page: 'gl_accounts' },
                    { name: 'Journal entries', page: 'accounting_journal' },
                    { name: 'Manual journals', page: 'accounting_manual' },
                    { name: 'General ledger', page: 'accounting_gl' },
                    { name: 'Cost allocation', page: 'accounting_cost_allocation' },
                    { name: 'Cash & float reconciliation', page: 'accounting_bank_reconciliation' },
                    ...(enableFixedAssets ? [{ name: 'Fixed assets', page: 'fixed_assets' as const }] : []),
                  ],
                },
                {
                  group: 'Books & treasury',
                  items: [
                    { name: 'Cashbook — journal', page: SACCOPRO_PAGE.cashbook, state: { cashbookView: 'journal' } },
                    {
                      name: 'Reconciliation',
                      page: SACCOPRO_PAGE.cashbook,
                      state: { cashbookView: 'reconciliation' },
                    },
                  ],
                },
                { name: 'Trial balance', page: 'accounting_trial' },
                ...(enableBudget
                  ? [
                      {
                        group: 'Budget & planning',
                        items: [
                          { name: 'Budget', page: 'accounting_budgeting' },
                          { name: 'Budget variance', page: 'reports_budget_variance' },
                        ],
                      } as NavChild,
                    ]
                  : []),
                {
                  group: 'Configuration',
                  items: [
                    { name: 'Settings', page: 'admin' },
                    ...(saccoPermissionsNav ? [{ name: 'Permissions', page: SACCOPRO_PAGE.permissions }] : []),
                    { name: 'Ecosystem', page: 'ecosystem' },
                    ...(allowBoatConnect ? [{ name: 'BOAT Connect', page: 'boat_connect' }] : []),
                    { name: 'BOAT Convert', page: 'boat_convert' },
                    { name: 'Image to Excel / Word', page: 'image_document_converter' },
                    { name: 'Loan products', page: SACCOPRO_PAGE.loanSettings },
                    { name: 'Savings numbering', page: 'sacco_members_savings_settings' },
                    { name: 'Interest rules', page: SACCOPRO_PAGE.savingsInterest },
                    { name: 'GL mapping', page: 'gl_accounts' },
                  ],
                },
              ],
            } as NavItem,
          ]
        : []),
    ],
    [
      businessType,
      enableFixedAssets,
      enableBudget,
      enablePayroll,
      allowBoatConnect,
      saccoPermissionsNav,
      saccoSystemCashbookNav,
    ]
  );

  const simplifiedSaccoNavigation: NavItem[] = useMemo(
    () => [
      { name: "Home", icon: LayoutDashboard, page: SACCOPRO_PAGE.dashboard },
      {
        name: "Members",
        icon: UsersRound,
        children: [
          { name: "Find a member", page: SACCOPRO_PAGE.members },
          { name: "Member accounts", page: SACCOPRO_PAGE.savingsAccountsList },
          { name: "Member portfolio", page: SACCOPRO_PAGE.clientPortfolio },
          { name: "Member statements", page: SACCOPRO_PAGE.savingsStatements },
          ...(saccoSystemCashbookNav ? [{ name: "Bulk import", page: SACCOPRO_PAGE.bulkImport }] : []),
        ],
      },
      ...(!saccoIsLoanOfficer
        ? [
            {
              name: "Money In",
              icon: Banknote,
              children: [
                { name: "Receive money", page: SACCOPRO_PAGE.teller, state: { tellerDesk: "receive" } },
                { name: "Loan repayment", page: SACCOPRO_PAGE.teller, state: { tellerDesk: "receive", tellerTask: "loan_repayment" } },
                { name: "Today's receipts", page: SACCOPRO_PAGE.teller, state: { tellerDesk: "daily" } },
              ],
            } as NavItem,
            {
              name: "Money Out",
              icon: Wallet,
              children: [
                { name: "Pay money", page: SACCOPRO_PAGE.teller, state: { tellerDesk: "give" } },
                { name: "Transfer money", page: SACCOPRO_PAGE.teller, state: { tellerDesk: "transfer" } },
                { name: "Today's payments", page: SACCOPRO_PAGE.teller, state: { tellerDesk: "daily" } },
              ],
            } as NavItem,
          ]
        : []),
      ...(!saccoIsTeller
        ? [
            {
              name: "Loans",
              icon: Building2,
              children: [
                { name: "Loan overview", page: SACCOPRO_PAGE.loanDashboard },
                { name: "Apply for a loan", page: SACCOPRO_PAGE.loanInput },
                { name: "Loan accounts", page: SACCOPRO_PAGE.loanList },
                { name: "Loans in arrears", page: SACCOPRO_PAGE.loanRecovery, state: { recoveryView: "overdue" } },
                { name: "Repayment schedules", page: SACCOPRO_PAGE.loanServicing },
                { name: "Monthly loan provisions", page: SACCOPRO_PAGE.loanProvisioning },
              ],
            } as NavItem,
            {
              name: "Fixed deposits",
              icon: PiggyBank,
              children: [
                { name: "Deposit register", page: SACCOPRO_PAGE.fixedDeposit },
              ],
            } as NavItem,
          ]
        : []),
      ...(saccoCanApprove
        ? [
            {
              name: "Approvals",
              icon: Shield,
              children: [
                { name: "Pending loan approvals", page: SACCOPRO_PAGE.loanApproval },
                { name: "Approved loans to pay", page: SACCOPRO_PAGE.loanDisbursement },
              ],
            } as NavItem,
          ]
        : []),
      ...(enablePayroll
        ? [
            {
              name: "Payroll",
              icon: Wallet,
              children: [
                { name: "Overview", page: PAYROLL_PAGE.hub },
                { name: "Employees", page: PAYROLL_PAGE.staff },
                { name: "Salary Structure", page: PAYROLL_PAGE.salary },
                { name: "Payroll Periods", page: PAYROLL_PAGE.periods },
                { name: "Process Payroll", page: PAYROLL_PAGE.run },
                { name: "Review & Approve", page: PAYROLL_PAGE.review },
                { name: "Payments", page: PAYROLL_PAGE.payments },
                { name: "Loans & Advances", page: PAYROLL_PAGE.loans },
                { name: "Statutory Deductions", page: PAYROLL_PAGE.statutory },
                { name: "Payroll Reports", page: PAYROLL_PAGE.reports },
                { name: "Settings & Accounting", page: PAYROLL_PAGE.settings },
                { name: "Audit Trail", page: PAYROLL_PAGE.audit },
              ],
            } as NavItem,
          ]
        : []),
      {
        name: "Reports",
        icon: BarChart3,
        children: [
          { name: "Daily transactions", page: SACCOPRO_PAGE.teller, state: { tellerDesk: "daily" } },
          { name: "Loan portfolio", page: SACCOPRO_PAGE.loanReports, state: { loanReportTab: "summary" } },
          { name: "Arrears ageing", page: SACCOPRO_PAGE.loanReports, state: { loanReportTab: "aging" } },
          { name: "Member balances", page: SACCOPRO_PAGE.savingsReports },
          ...(saccoSystemCashbookNav
            ? [
                { name: "Performance", page: SACCOPRO_PAGE.performanceDashboard },
                { name: "Financial statements", page: SACCOPRO_PAGE.financialSummaries },
                  { name: "Annual accounts", page: SACCOPRO_PAGE.annualAccounts },
              ]
            : []),
        ],
      },
      ...(saccoSystemCashbookNav
        ? [
            {
              name: "Settings",
              icon: Settings,
              children: [
                { name: "Loan products & provisioning", page: SACCOPRO_PAGE.loanSettings },
                { name: "Users & staff", page: "staff" },
                ...(saccoPermissionsNav ? [{ name: "Roles & permissions", page: SACCOPRO_PAGE.permissions }] : []),
                {
                  group: "Accounting & Administration",
                  items: [
                    { name: "Accounting setup", page: "gl_accounts" },
                    { name: "Accounting adjustments", page: "accounting_manual" },
                    { name: "General ledger", page: "accounting_gl" },
                    { name: "Cashbook records", page: SACCOPRO_PAGE.cashbook, state: { cashbookView: "journal" } },
                    { name: "Reconciliation", page: SACCOPRO_PAGE.cashbook, state: { cashbookView: "reconciliation" } },
                    { name: "Savings setup", page: SACCOPRO_PAGE.savingsSettings },
                    { name: "Interest rules", page: SACCOPRO_PAGE.savingsInterest },
                    { name: "Data imports", page: SACCOPRO_PAGE.bulkImport },
                  ],
                },
                { name: "System configuration", page: "admin" },
              ],
            } as NavItem,
          ]
        : []),
    ],
    [
      saccoCanApprove,
      saccoIsLoanOfficer,
      saccoIsTeller,
      enablePayroll,
      saccoPermissionsNav,
      saccoSystemCashbookNav,
    ]
  );

  const mfiNavigation: NavItem[] = useMemo(
    () => [
      { name: 'Dashboard', icon: LayoutDashboard, page: MFI_PAGE.dashboard },
      {
        name: 'Borrowers',
        icon: UsersRound,
        children: [
          { name: 'Borrower register', page: MFI_PAGE.borrowers },
          { name: 'New borrower', page: MFI_PAGE.borrowers },
        ],
      },
      {
        name: 'Loans',
        icon: Briefcase,
        children: [
          { name: 'Applications', page: MFI_PAGE.applications },
          { name: 'Loan products', page: MFI_PAGE.products },
          { name: 'Approval & disbursement', page: MFI_PAGE.approvals },
        ],
      },
      {
        name: 'Collections',
        icon: Banknote,
        children: [
          { name: 'Record repayment', page: MFI_PAGE.collections },
          { name: 'Follow-up worklist', page: MFI_PAGE.followups },
        ],
      },
      {
        name: 'Portfolio risk',
        icon: AlertTriangle,
        children: [
          { name: 'Arrears & PAR', page: MFI_PAGE.risk },
          { name: 'Penalties & waivers', page: MFI_PAGE.servicing },
          { name: 'Interest suspension', page: MFI_PAGE.servicing },
          { name: 'Provisioning', page: MFI_PAGE.provisioning },
          { name: 'Restructuring', page: MFI_PAGE.restructures },
          { name: 'Write-offs & recoveries', page: MFI_PAGE.writeoffs },
        ],
      },
      { name: 'Reports', icon: BarChart3, page: MFI_PAGE.reports },
      { name: 'Accounting & Connect', icon: Link2, page: MFI_PAGE.integration },
      { name: 'Cashbook', icon: Receipt, page: SACCOPRO_PAGE.cashbook },
      { name: 'General ledger', icon: Landmark, page: 'accounting_gl' },
      { name: 'Staff', icon: UsersRound, page: 'staff' },
      { name: 'Settings', icon: Settings, page: 'admin' },
      ...(allowBoatConnect ? [{ name: 'BOAT Connect', icon: Link2, page: 'boat_connect' } as NavItem] : []),
    ],
    [allowBoatConnect]
  );

  const schoolNavigation: NavItem[] = useMemo(
    () => [
      { name: 'Dashboard', icon: GraduationCap, page: SCHOOL_PAGE.dashboard },
      ...(generalBusinessCashbookEnabled ? [{ name: 'Cashbook', icon: Receipt, children: [
        { name: 'Cashbook register', page: 'school_cashbook_register' },
        { name: 'Cashbook entry', page: 'school_cashbook_entry' },
        { name: 'Daily summary', page: 'school_cashbook_daily' },
      ] } as NavItem] : []),
      { name: 'Treasury', icon: Landmark, page: 'treasury' },
      { name: 'Agent Hub', icon: Smartphone, page: 'agent_hub' },
      { name: 'Communications', icon: MessageSquare, page: 'communications' },
      {
        name: 'School catalog',
        icon: BookOpen,
        children: [
          { name: 'Classes', page: SCHOOL_PAGE.classes },
          { name: 'Streams', page: SCHOOL_PAGE.streams },
          { name: 'Subjects', page: SCHOOL_PAGE.subjects },
          { name: 'Teachers', page: SCHOOL_PAGE.teachers },
        ],
      },
      {
        name: 'Students & billing',
        icon: UsersRound,
        children: [
          { name: 'Students Bio Data', page: SCHOOL_PAGE.students },
          { name: 'Students List', page: SCHOOL_PAGE.studentsList },
          { name: 'Health Issues', page: SCHOOL_PAGE.healthIssues },
          { name: 'Parents', page: SCHOOL_PAGE.parents },
          { name: 'Fee structures', page: SCHOOL_PAGE.feeStructures },
          { name: 'Special fee structures', page: SCHOOL_PAGE.specialFeeStructures },
          { name: 'Bursary', page: SCHOOL_PAGE.bursary },
          { name: 'Student invoices', page: SCHOOL_PAGE.invoices },
        ],
      },
      {
        name: 'Revenue',
        icon: Receipt,
        children: [
          { name: 'School fees', page: SCHOOL_PAGE.payments },
          { name: 'Other revenue', page: SCHOOL_PAGE.otherRevenue },
          { name: 'Rental charges register', page: SCHOOL_PAGE.rentalRegister },
          { name: 'Rent collections', page: SCHOOL_PAGE.rentalPayments },
          { name: 'Daily collections', page: SCHOOL_PAGE.collections },
        ],
      },
      { name: 'Fixed deposits', icon: PiggyBank, page: SCHOOL_PAGE.fixedDeposit },
      { name: 'Budget & Vote Book', icon: BookOpen, children: [
        { group: 'Planning', items: [
          { name: 'Budget Setup', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'formulation' } },
          { name: 'Department Budgets', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'formulation' } },
        ] },
        { group: 'Approval', items: [
          { name: 'Review & Approval', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'formulation' } },
          { name: 'Approved Budget', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'vote' } },
        ] },
        { group: 'Control', items: [
          { name: 'Commitments', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'approvals' } },
          { name: 'Budget Adjustments', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'transfers' } },
          { name: 'Spending Controls', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'controls' } },
        ] },
        { group: 'Reporting', items: [
          { name: 'Budget Performance', page: 'reports_budget_variance' },
        ] },
      ] },
      { name: 'Intelligence', icon: Lightbulb, page: 'industry_intelligence' },
      {
        name: 'Reports',
        icon: FileText,
        children: [
          { name: 'Overview', page: 'reports' },
          {
            group: 'Fees & billing',
            items: [
              { name: 'Fee collections', page: 'reports_school_fee_collections' },
              { name: 'Fees performance', page: 'reports_school_fees_performance' },
              { name: 'School Defaulters', page: 'reports_school_outstanding' },
              { name: 'Daily cash', page: 'reports_school_daily_cash' },
              { name: 'Income & expenditure', page: 'reports_school_income_expenditure' },
            ],
          },
          {
            group: 'Management',
            items: [
              { name: 'Enrollment statistics', page: 'reports_school_enrollment' },
              { name: 'Fee payment trends', page: 'reports_school_fee_trends' },
              { name: 'Top defaulters', page: 'reports_school_top_defaulters' },
              { name: 'Term performance', page: 'reports_school_term_performance' },
            ],
          },
          {
            group: 'Purchases',
            items: [
              { name: 'Goods received & supplier bills', page: 'purchases_bills' },
              { name: 'Daily Purchases Summary', page: 'reports_daily_purchases_summary' },
              { name: 'Purchases by item', page: 'reports_purchases_by_item' },
            ],
          },
          {
            group: 'Inventory',
            items: [
              { name: 'Stock Summary', page: 'reports_stock_summary' },
              { name: 'Stock Movement', page: 'reports_stock_movement' },
              { name: 'Inventory Movements', page: 'reports_stock_adjustments' },
            ],
          },
          {
            group: 'Sales',
            items: [{ name: 'Sales by item', page: 'reports_sales_by_item' }],
          },
          {
            group: 'Financial statements',
            items: [
              { name: 'Trial Balance', page: 'accounting_trial' },
              { name: 'Income Statement', page: 'accounting_income' },
              ...(businessType === 'hotel' || businessType === 'mixed'
                ? [{ name: 'POS Income Reconciliation', page: 'accounting_pos_income_reconciliation' }]
                : []),
              { name: 'Balance Sheet', page: 'accounting_balance' },
              { name: 'Cash Flow', page: 'accounting_cashflow' },
              { name: 'Cash & Float Reconciliation', page: 'accounting_bank_reconciliation' },
            ],
          },
        ],
      },
      {
        name: 'Purchases',
        icon: ShoppingCart,
        children: [
          { name: 'Vendors', page: 'purchases_vendors' },
          { name: 'Record Purchases', page: 'purchases_orders' },
          { name: 'GRN/Bills', page: 'purchases_bills' },
          { name: 'Payments Made', page: 'purchases_payments' },
          { name: 'Cash-out reconciliation', page: 'purchases_cash_out_reconciliation' },
          { name: 'Return to supplier', page: 'purchases_credits' },
          { name: 'Spend money', page: 'purchases_expenses' },
        ],
      },
    {
      name: 'Inventory',
      icon: FileText,
      children: [
        { name: 'Items', page: 'Products' },
        { name: 'Goods received & bills', page: 'purchases_bills' },
        { name: 'Barcodes', page: 'inventory_barcodes' },
        { name: 'Inventory Movements', page: 'inventory_stock_adjustments' },
        { name: 'Stock Balances', page: 'inventory_stock_balances' },
        { name: 'Store Requisitions', page: 'inventory_store_requisitions' },
        { name: 'Scheduled Consumption', page: SCHOOL_PAGE.scheduledConsumption },
      ],
    },
    ...(allowManufacturing
      ? [
          {
            name: 'Manufacturing',
            icon: Factory,
            children: [
              { name: 'Overview', page: 'manufacturing' },
              { name: 'Bill of Materials', page: 'manufacturing_bom' },
              { name: 'Work Orders', page: 'manufacturing_work_orders' },
              { name: 'Production Entries', page: 'manufacturing_production_entries' },
              { name: 'Costing', page: 'manufacturing_costing' },
              { name: 'WIP Report', page: 'manufacturing_wip_report' },
              { name: 'Manufacturing Account', page: 'manufacturing_account' },
            ],
          } as NavItem,
        ]
      : []),
    {
      name: 'Accounting',
      icon: FileText,
      children: [
        { name: 'Chart of Accounts', page: 'gl_accounts' },
        { name: 'Journal Entries', page: 'accounting_journal' },
        { name: 'Manual Journals', page: 'accounting_manual' },
        { name: 'General Ledger', page: 'accounting_gl' },
        { name: 'Cost Allocation', page: 'accounting_cost_allocation' },
        { name: 'Data migration', page: 'data_migration' },
        { name: 'Cash & Float Reconciliation', page: 'accounting_bank_reconciliation' },
        { name: 'EFRIS', page: 'efris_management' },
        ...(enableFixedAssets ? [{ name: 'Fixed assets', page: 'fixed_assets' as const }] : []),
      ],
    },
    // School budgeting is consolidated under "Vote book & budgets" above.
      { name: 'Wallet', icon: Wallet, page: 'wallet' },
      ...(enablePayroll
        ? [
            {
              name: 'Payroll',
              icon: Wallet,
              children: [
                { name: 'Overview', page: PAYROLL_PAGE.hub },
                { name: 'Staff & salaries', page: PAYROLL_PAGE.staff },
                { name: 'Settings & GL', page: PAYROLL_PAGE.settings },
                { name: 'Loans & advances', page: PAYROLL_PAGE.loans },
                { name: 'Periods', page: PAYROLL_PAGE.periods },
                { name: 'Process & post', page: PAYROLL_PAGE.run },
                { name: 'Audit trail', page: PAYROLL_PAGE.audit },
              ],
            } as NavItem,
          ]
        : []),
      { name: 'Staff', icon: UsersRound, page: 'staff' },
      { name: 'Admin', icon: Settings, children: [
        { group: 'Administration', items: [
          { name: 'Organization settings', page: 'admin' },
          { name: 'Implementation completion centre', page: 'admin_school_budget_completion' },
          { name: 'Ecosystem', page: 'ecosystem' },
        ] },
        { group: 'Import', items: [
          { name: 'Data migration', page: 'data_migration' },
          { name: 'BOAT Convert', page: 'boat_convert' },
          { name: 'Image to Excel / Word', page: 'image_document_converter' },
        ] },
      ] },
    ],
    [enableFixedAssets, enableBudget, enablePayroll, allowManufacturing, generalBusinessCashbookEnabled]
  );

  const vslaNavigation: NavItem[] = useMemo(
    () => [
      { name: 'Dashboard', icon: LayoutDashboard, page: VSLA_PAGE.dashboard },
      { name: 'Treasury', icon: Landmark, page: 'treasury' },
      { name: 'Agent Hub', icon: Smartphone, page: 'agent_hub' },
      { name: 'Communications', icon: MessageSquare, page: 'communications' },
      {
        name: 'Members',
        icon: UsersRound,
        children: [
          { name: 'Member Register', page: VSLA_PAGE.members },
        ],
      },
      {
        name: 'Savings',
        icon: Wallet,
        children: [
          { name: 'Shares Purchase', page: VSLA_PAGE.savings },
          { name: 'Fines & Social Fund', page: VSLA_PAGE.finesSocial },
          { name: 'Cashbox', page: VSLA_PAGE.cashbox },
          { name: 'Share-Out', page: VSLA_PAGE.shareOut },
          { name: 'Carry balances forward', page: VSLA_PAGE.balanceCarryForward },
        ],
      },
      {
        name: 'Meetings',
        icon: BookOpen,
        children: [
          { name: 'Meeting Management', page: VSLA_PAGE.meetings },
          { name: 'Meeting Minutes', page: VSLA_PAGE.meetingMinutes },
        ],
      },
      {
        name: 'Loans',
        icon: PiggyBank,
        children: [
          { name: 'Loan Management', page: VSLA_PAGE.loans },
          { name: 'Loan Repayments', page: VSLA_PAGE.repayments },
        ],
      },
      {
        name: 'Reports',
        icon: FileText,
        children: [
          { name: 'Member Statement', page: VSLA_PAGE.memberStatement },
          { name: 'VSLA Reports', page: VSLA_PAGE.reports },
          { name: 'Controls & Audit', page: VSLA_PAGE.controls },
          { name: 'VSLA Setup', page: VSLA_PAGE.setup },
          { name: 'Digital Payments', page: VSLA_PAGE.payments },
          { name: 'Group Health', page: VSLA_PAGE.groupHealth },
          { name: 'Loan Eligibility', page: VSLA_PAGE.loanEligibility },
          { name: 'Learning Centre', page: VSLA_PAGE.learningCentre },
          { name: 'Institutional Overview', page: VSLA_PAGE.institutionalOverview },
        ],
      },
      { name: 'Intelligence', icon: Lightbulb, page: 'industry_intelligence' },
      { name: 'Staff', icon: UsersRound, page: 'staff' },
      { name: 'Import', icon: FileUp, page: 'data_migration' },
      { name: 'Ecosystem', icon: Link2, page: 'ecosystem' },
      { name: 'Admin', icon: Settings, page: 'admin' },
    ],
    []
  );

  const roleScopedNav = useMemo(
    () => buildRoleNavigation(user?.role, businessType),
    [user?.role, businessType]
  );
  const roleNavMenuTitle = getRoleBasedNavMenuTitle(user?.role);
  const useRoleScopedNav = hasRoleScopedNavigation(user?.role, businessType) && roleScopedNav != null;
  const isHousekeepingWorkspace = normalizeNavRoleKey(user?.role) === 'housekeeping' &&
    (businessType === 'hotel' || businessType === 'mixed');
  const allPracticeNavigation: NavItem[] = [
    { name: 'Operations Dashboard', icon: LayoutDashboard, page: 'practice_dashboard' },
    { name: 'Clients', icon: UsersRound, page: 'practice_clients' },
    { name: 'Engagements', icon: Briefcase, page: 'practice_engagements' },
    { name: 'Business Toolkit', icon: Briefcase, page: 'business_toolkit' },
    { name: 'My Work', icon: CheckSquare, page: 'practice_my_work' },
      { name: 'Document Vault', icon: FileText, page: 'practice_documents' },
      { name: 'Document Requests', icon: FileText, page: 'practice_document_requests' },
      { name: 'Support Desk', icon: MessageSquare, page: 'practice_support' },
      { name: 'BOAT Convert', icon: FileText, page: 'boat_convert' },
      { name: 'Image to Excel / Word', icon: FileText, page: 'image_document_converter' },
      { name: 'Reconciliation Center', icon: Landmark, page: 'practice_reconciliation' },
    { name: 'Stock Take', icon: PackageCheck, page: 'practice_stock_take' },
    { name: 'Asset Verification', icon: PackageCheck, page: 'asset_verification' },
    { name: 'Housekeeping Audit', icon: FileText, page: 'practice_housekeeping_audit' },
    { name: 'Tasks & Deadlines', icon: BookOpen, page: 'practice_tasks' },
    { name: 'Annual accounts', icon: FileText, page: 'practice_annual_accounts' },
    { name: 'Billing', icon: Receipt, page: 'practice_billing' },
    { name: 'Subscription Renewals', icon: RefreshCw, page: 'practice_renewals' },
    { name: 'Profitability', icon: TrendingUp, page: 'practice_profitability' },
    { name: 'Activity History', icon: Bell, page: 'practice_activity' },
    { name: 'Time & Expenses', icon: Clock, page: 'practice_time_expenses' },
    { name: 'Sales & Proposals', icon: TrendingUp, page: 'practice_sales' },
    { name: 'Quality & Client Experience', icon: CheckSquare, page: 'practice_quality' },
    { name: 'Staff Capacity', icon: UsersRound, page: 'practice_capacity' },
    { name: 'Client Portal', icon: ExternalLink, page: 'practice_client_portal' },
    { name: 'Advanced Practice', icon: Shield, page: 'practice_advanced' },
    { name: 'Integrations', icon: Link2, page: 'practice_integrations' },
    { name: 'Practice Mobile', icon: Smartphone, page: 'practice_mobile' },
    { name: 'Help & Learning', icon: BookOpen, page: 'learning_centre' },
    { name: 'Staff', icon: UsersRound, page: 'staff' },
    { name: 'Permissions & settings', icon: Settings, page: 'admin' },
  ];
  const practiceAllowedPages = practicePageAllowList(user?.role);
  const practiceNavigation: NavItem[] = practiceAllowedPages === null
    ? allPracticeNavigation
    : allPracticeNavigation.filter((item) => !('page' in item) || !item.page || practiceAllowedPages.has(item.page));
  const financialModellingNavigation: NavItem[] = [
    { name: 'Modelling Studio', icon: Calculator, page: 'financial_modelling_studio' },
    { name: 'Team', icon: UsersRound, page: 'staff' },
    { name: 'Settings', icon: Settings, page: 'admin' },
  ];

  const schoolRole = normalizeNavRoleKey(user?.role);
  const canUseAdvancedAccounting = isSuperAdmin || ["accountant", "finance_manager", "manager", "admin", "super_admin", "owner"].includes(schoolRole);
  const canUseSchoolPayroll = isSuperAdmin || ["bursar", "assistant_bursar", "assistant_bursar_com", "accountant", "headteacher", "head_teacher", "finance_manager", "manager", "admin", "super_admin", "owner"].includes(schoolRole);
  const professionalSchoolNavigation: NavItem[] = [
    { name: 'School Dashboard', icon: LayoutDashboard, page: SCHOOL_PAGE.dashboard },
    { name: 'Students & Billing', icon: UsersRound, children: [
      { name: 'Student register', page: SCHOOL_PAGE.studentsList },
      { name: 'Add student', page: SCHOOL_PAGE.students },
      { name: 'Parents & guardians', page: SCHOOL_PAGE.parents },
      { name: 'Health alerts', page: SCHOOL_PAGE.healthIssues },
      { name: 'Fee structures', page: SCHOOL_PAGE.feeStructures },
      { name: 'Special fee structures', page: SCHOOL_PAGE.specialFeeStructures },
      { name: 'Create term charges', page: SCHOOL_PAGE.invoices },
      { name: 'Student invoices & balances', page: SCHOOL_PAGE.invoices },
      { name: 'Receive fee payment', page: SCHOOL_PAGE.payments },
      { name: 'Statements & collections', page: SCHOOL_PAGE.collections },
      { name: 'Arrears & credit control', page: SCHOOL_PAGE.creditControl },
      { name: 'Fee reminder automation', page: SCHOOL_PAGE.collectionAutomation },
      { name: 'Discounts, bursaries & waivers', page: SCHOOL_PAGE.bursary },
    ] },
    { name: 'School Operations', icon: Building2, children: [
      { name: 'Overview', page: SCHOOL_PAGE.operations },
      { group: 'Students & Guardians', items: [
        { name: 'Students', page: SCHOOL_PAGE.studentsList },
        { name: 'Admissions', page: SCHOOL_PAGE.students },
        { name: 'Parents & Guardians', page: SCHOOL_PAGE.parents },
        { name: 'Health Information', page: SCHOOL_PAGE.healthIssues },
      ] },
      { group: 'Academic Setup', items: [
        { name: 'Classes & Streams', page: SCHOOL_PAGE.classes },
        { name: 'Subjects', page: SCHOOL_PAGE.subjects },
        { name: 'Teaching Assignments', page: SCHOOL_PAGE.teachers },
      ] },
      { name: 'Staff Directory', page: SCHOOL_PAGE.teachers },
      ...(allowCommunications ? [{ name: 'Messages & Announcements', page: 'communications' }] : []),
    ] },
    { name: 'Finance', icon: Landmark, children: [
      { name: 'Overview', page: 'finance_overview' },
      { group: 'Receive', items: [
        { name: 'School Fees', page: SCHOOL_PAGE.payments },
        { name: 'Rental Charges Register', page: SCHOOL_PAGE.rentalRegister },
        { name: 'Rent Collections', page: SCHOOL_PAGE.rentalPayments },
        { name: 'Other Income', page: SCHOOL_PAGE.otherRevenue },
        { name: 'Daily Collections', page: SCHOOL_PAGE.collections },
      ] },
      { group: 'Spend', items: [
        { name: 'Cashbook Entry', page: 'school_cashbook_entry' },
        { name: 'Expenses', page: 'purchases_expenses' },
        { name: 'Petty Cash', page: SCHOOL_PAGE.pettyCash },
        { name: 'Supplier Payments', page: 'purchases_payments' },
        { name: 'Staff Advances', page: 'payroll_loans' },
      ] },
      { name: 'Approvals', page: 'treasury', state: { treasuryTab: 'approvals' } },
      { group: 'Cash & Bank', items: [
        { name: 'Accounts', page: 'treasury', state: { treasuryTab: 'overview' } },
        { name: 'Account Ledger', page: 'accounting_account_ledger' },
        ...(canUseAdvancedAccounting ? [{ name: 'Control Centre', page: 'cash_control_center' }] : []),
        { name: 'Daily Money Summary', page: 'treasury', state: { treasuryTab: 'daily-method' } },
        { name: 'Cashier Closing', page: 'treasury', state: { treasuryTab: 'end-of-day' } },
        { name: 'Transfers', page: 'treasury', state: { treasuryTab: 'movements' } },
        ...(user?.school_enable_fixed_deposit === true ? [{ name: 'Fixed Deposits', page: SCHOOL_PAGE.fixedDeposit }] : []),
      ] },
      ...(canUseAdvancedAccounting ? [{ group: 'Accounting', items: [
        { name: 'Chart of Accounts', page: 'gl_accounts' },
        { name: 'Manual Journal Entries', page: 'accounting_manual' },
        { name: 'Reconciliation', page: 'accounting_bank_reconciliation' },
        { name: 'Journal Register', page: 'accounting_journal' },
        { name: 'Financial Close', page: 'financial_close_workspace' },
        { name: 'Approval matrix', page: SCHOOL_PAGE.approvalMatrix },
        { name: 'Payments, reporting & assurance', page: SCHOOL_PAGE.financeOperations },
      ] }] : []),
      { name: 'Reports', page: 'reports' },
    ] },
    { name: 'Procurement & Stock', icon: ShoppingCart, children: [
      { group: 'Procurement', items: [
        { name: 'Purchase Requests', page: 'purchases_orders' },
        { name: 'Purchase Orders', page: 'purchases_orders' },
        { name: 'Goods Received', page: 'purchases_bills' },
        { name: 'Supplier Bills', page: 'purchases_bills' },
        { name: 'Supplier Payments', page: 'purchases_payments' },
        { name: 'Procure-to-pay control', page: 'purchases_procure_to_pay' },
        { name: 'PO, goods receipt & bill match', page: 'school_three_way_match' },
        { name: 'Suppliers', page: 'purchases_vendors' },
        { name: 'Purchase Returns', page: 'purchases_credits' },
      ] },
      ...(user?.school_enable_inventory === true ? [{ group: 'Inventory', items: [
        { name: 'Stock Overview', page: 'Products' },
        { name: 'Stock Issues', page: 'inventory_store_requisitions' },
        { name: 'Scheduled Consumption', page: SCHOOL_PAGE.scheduledConsumption },
        { name: 'Stock Counts', page: 'inventory_stock_adjustments' },
        { name: 'Stock Adjustments', page: 'inventory_stock_adjustments' },
        { name: 'Stock Movement Report', page: 'reports_stock_movement' },
        { name: 'Item Settings', page: 'Products' },
      ] }] : []),
      ...(enableAssetVerification ? [{ name: 'Assets & verification', page: 'asset_verification' }] : []),
    ] },
    { name: 'Budget & Vote Book', icon: BookOpen, children: [
      { group: 'Planning', items: [
        { name: 'Budget Setup', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'formulation' } },
        { name: 'Department Budgets', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'formulation' } },
      ] },
      { group: 'Approval', items: [
        { name: 'Review & Approval', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'formulation' } },
        { name: 'Approved Budget', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'vote' } },
      ] },
      { group: 'Control', items: [
        { name: 'Commitments', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'approvals' } },
        { name: 'Budget Adjustments', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'transfers' } },
        { name: 'Spending Controls', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'controls' } },
      ] },
      { group: 'Reporting', items: [
        { name: 'Budget Performance', page: 'reports_budget_variance' },
      ] },
    ] },
    ...(enablePayroll && canUseSchoolPayroll ? [{ name: 'Payroll', icon: Wallet, children: [
      { name: 'Overview', page: PAYROLL_PAGE.hub },
      { name: 'Employees', page: PAYROLL_PAGE.staff },
      { name: 'Salary Structure', page: PAYROLL_PAGE.salary },
      { name: 'Payroll Periods', page: PAYROLL_PAGE.periods },
      { name: 'Process Payroll', page: PAYROLL_PAGE.run },
      { name: 'Review & Approve', page: PAYROLL_PAGE.review },
      { name: 'Payments', page: PAYROLL_PAGE.payments },
      { name: 'Loans & Advances', page: PAYROLL_PAGE.loans },
      { name: 'Statutory Deductions', page: PAYROLL_PAGE.statutory },
      { name: 'Payroll Reports', page: PAYROLL_PAGE.reports },
      { name: 'Settings & Accounting', page: PAYROLL_PAGE.settings },
      { name: 'Audit Trail', page: PAYROLL_PAGE.audit },
    ] } as NavItem] : []),
    { name: 'Reports', icon: TrendingUp, children: [
      { name: 'Overview', page: 'reports' },
      { group: 'Fees & collections', items: [
        { name: 'Fee collections', page: 'reports_school_fee_collections' },
        { name: 'Fees performance', page: 'reports_school_fees_performance' },
        { name: 'Outstanding balances', page: 'reports_school_outstanding' },
        { name: 'Daily cash', page: 'reports_school_daily_cash' },
        { name: 'Income & expenditure', page: 'reports_school_income_expenditure' },
      ] },
      { group: 'Management', items: [
        { name: 'Enrollment statistics', page: 'reports_school_enrollment' },
        { name: 'Fee payment trends', page: 'reports_school_fee_trends' },
        { name: 'Top defaulters', page: 'reports_school_top_defaulters' },
        { name: 'Term performance', page: 'reports_school_term_performance' },
      ] },
      { group: 'Operations', items: [
        { name: 'Daily purchases summary', page: 'reports_daily_purchases_summary' },
        { name: 'Stock movement', page: 'reports_stock_movement' },
        { name: 'Stock summary', page: 'reports_stock_summary' },
      ] },
    ] },
    { name: 'Admin', icon: Settings, children: [
      { group: 'School administration', items: [
        { name: 'School profile & security', page: 'admin', state: { adminTab: 'business' } },
        { name: 'Users & roles', page: 'admin', state: { adminTab: 'users' } },
        { name: 'Permissions & page access', page: 'admin', state: { adminTab: 'approval' } },
        { name: 'Mobile & local access', page: 'admin', state: { adminTab: 'mobile_lite' } },
        { name: 'Backup & sync', page: 'admin', state: { adminTab: 'sync_queue' } },
        { name: 'Bulk import', page: 'admin', state: { adminTab: 'local_import' } },
        { name: 'Implementation completion centre', page: 'admin_school_budget_completion' },
        { name: 'Ecosystem', page: 'ecosystem' },
        { name: 'Subscription renewal', page: 'admin', state: { adminTab: 'subscription_renewal' } },
      ] },
      ...(canUseAdvancedAccounting ? [{ group: 'Advanced accounting', items: [
        { name: 'Journal entries', page: 'accounting_journal' },
        { name: 'Manual journals', page: 'accounting_manual' },
        { name: 'Chart of accounts', page: 'gl_accounts' },
        { name: 'General ledger', page: 'accounting_gl' },
        { name: 'Trial balance', page: 'accounting_trial' },
        { name: 'Financial statements', page: 'accounting_income' },
        { name: 'Financial close', page: 'financial_close_workspace' },
        { name: 'Approval matrix', page: SCHOOL_PAGE.approvalMatrix },
        { name: 'Payments, reporting & assurance', page: SCHOOL_PAGE.financeOperations },
        { name: 'Journal account settings', page: 'admin', state: { adminTab: 'journal_accounts' } },
        { name: 'Opening balances & migration', page: 'data_migration' },
      ] }] : []),
      { group: 'Import', items: [
        { name: 'Data migration', page: 'data_migration' },
        { name: 'BOAT Convert', page: 'boat_convert' },
        { name: 'Business Toolkit', page: 'business_toolkit' },
        { name: 'Image to Excel / Word', page: 'image_document_converter' },
      ] },
      { name: 'Intelligence', page: 'industry_intelligence' },
    ] },
  ];
  /**
   * School Finance Workspace groups pages by the real school workflow rather
   * than repeating the same destination in several sidebar sections.
   */
  const schoolFinanceWorkspaceNavigation: NavItem[] = [
    { name: 'Dashboard', icon: LayoutDashboard, page: SCHOOL_PAGE.dashboard },
    { name: 'Students', icon: UsersRound, children: [
      { name: 'Student register', page: SCHOOL_PAGE.studentsList },
      { name: 'Admissions', page: SCHOOL_PAGE.students },
      { name: 'Parents & guardians', page: SCHOOL_PAGE.parents },
      { name: 'Health alerts', page: SCHOOL_PAGE.healthIssues },
      { name: 'Classes & streams', page: SCHOOL_PAGE.classes },
      { name: 'Subjects & teaching', page: SCHOOL_PAGE.subjects },
    ] },
    { name: 'Billing & Collections', icon: Receipt, children: [
      { name: 'Fee structures', page: SCHOOL_PAGE.feeStructures },
      { name: 'Special fee structures', page: SCHOOL_PAGE.specialFeeStructures },
      { name: 'Fee invoices', page: SCHOOL_PAGE.invoices },
      { name: 'Fee payments', page: SCHOOL_PAGE.payments },
      { name: 'Collections & statements', page: SCHOOL_PAGE.collections },
      { name: 'Arrears & credit control', page: SCHOOL_PAGE.creditControl },
      { name: 'Fee reminder automation', page: SCHOOL_PAGE.collectionAutomation },
      { name: 'Bursaries, discounts & waivers', page: SCHOOL_PAGE.bursary },
      { name: 'Rental charges', page: SCHOOL_PAGE.rentalRegister },
      { name: 'Rent collections', page: SCHOOL_PAGE.rentalPayments },
      { name: 'Other income', page: SCHOOL_PAGE.otherRevenue },
    ] },
    { name: 'Procurement & Stock', icon: ShoppingCart, children: [
      { name: 'Purchase orders', page: 'purchases_orders' },
      { name: 'Goods received & supplier bills', page: 'purchases_bills' },
      { name: 'Procure-to-pay control', page: 'purchases_procure_to_pay' },
      { name: 'PO, goods receipt & bill match', page: 'school_three_way_match' },
      { name: 'Suppliers', page: 'purchases_vendors' },
      { name: 'Purchase returns', page: 'purchases_credits' },
      ...(user?.school_enable_inventory === true ? [{ group: 'Inventory', items: [
        { name: 'Stock overview', page: 'Products' },
        { name: 'Stock issues', page: 'inventory_store_requisitions' },
        { name: 'Scheduled consumption', page: SCHOOL_PAGE.scheduledConsumption },
        { name: 'Stock counts & adjustments', page: 'inventory_stock_adjustments' },
        { name: 'Stock movement report', page: 'reports_stock_movement' },
      ] }] : []),
    ] },
    { name: 'Finance', icon: Landmark, children: [
      { name: 'Finance overview', page: 'finance_overview' },
      { name: 'Direct payments & receipts', page: 'school_cashbook_entry', tone: 'direct' },
      { name: 'Direct purchases', page: 'purchases_bills', state: { cashPurchaseOpen: true }, tone: 'direct' },
      { name: 'Expense requests', page: 'purchases_expenses', tone: 'controlled' },
      { name: 'Supplier bills', page: 'purchases_bills', tone: 'controlled' },
      { name: 'Supplier payments', page: 'purchases_payments', tone: 'controlled' },
      { name: 'Petty cash', page: SCHOOL_PAGE.pettyCash, tone: 'controlled' },
      { name: 'Staff advances', page: 'payroll_loans', tone: 'controlled' },
      { name: 'Approvals', page: 'treasury', state: { treasuryTab: 'approvals' }, tone: 'controlled' },
      { group: 'Cash & bank', items: [
        { name: 'Accounts', page: 'treasury', state: { treasuryTab: 'overview' } },
        { name: 'Account ledger', page: 'accounting_account_ledger' },
        ...(canUseAdvancedAccounting ? [{ name: 'Control centre', page: 'cash_control_center' }] : []),
        { name: 'Daily money summary', page: 'treasury', state: { treasuryTab: 'daily-method' } },
        { name: 'Cashier closing', page: 'treasury', state: { treasuryTab: 'end-of-day' } },
        { name: 'Transfers', page: 'treasury', state: { treasuryTab: 'movements' } },
      ] },
      ...(canUseAdvancedAccounting ? [{ group: 'Accounting', items: [
        { name: 'Chart of accounts', page: 'gl_accounts' },
        { name: 'Journal register', page: 'accounting_journal' },
        { name: 'Manual journals', page: 'accounting_manual' },
        { name: 'Reconciliation', page: 'accounting_bank_reconciliation' },
        { name: 'Financial close', page: 'financial_close_workspace' },
      ] }] : []),
    ] },
    { name: 'Planning & Budget', icon: BookOpen, children: [
      { name: 'Budget setup', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'formulation' } },
      { name: 'Review & approval', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'formulation' } },
      { name: 'Vote book', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'vote' } },
      { name: 'Commitments', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'approvals' } },
      { name: 'Budget adjustments', page: SCHOOL_PAGE.voteBook, state: { voteBookTab: 'transfers' } },
      { name: 'Budget performance', page: 'reports_budget_variance' },
    ] },
    ...(enablePayroll && canUseSchoolPayroll ? [{ name: 'Payroll', icon: Wallet, children: [
      { name: 'Overview', page: PAYROLL_PAGE.hub }, { name: 'Employees', page: PAYROLL_PAGE.staff }, { name: 'Process payroll', page: PAYROLL_PAGE.run }, { name: 'Review & approve', page: PAYROLL_PAGE.review }, { name: 'Payments', page: PAYROLL_PAGE.payments }, { name: 'Payroll reports', page: PAYROLL_PAGE.reports },
    ] } as NavItem] : []),
    { name: 'Reports', icon: TrendingUp, children: [
      { name: 'Overview', page: 'reports' },
      { group: 'Fees & collections', items: [
        { name: 'Fee collections', page: 'reports_school_fee_collections' },
        { name: 'Fees performance', page: 'reports_school_fees_performance' },
        { name: 'Outstanding balances', page: 'reports_school_outstanding' },
        { name: 'Daily cash', page: 'reports_school_daily_cash' },
        { name: 'Income & expenditure', page: 'reports_school_income_expenditure' },
      ] },
      { group: 'Management', items: [
        { name: 'Enrollment statistics', page: 'reports_school_enrollment' },
        { name: 'Fee payment trends', page: 'reports_school_fee_trends' },
        { name: 'Top defaulters', page: 'reports_school_top_defaulters' },
        { name: 'Term performance', page: 'reports_school_term_performance' },
      ] },
      { group: 'Operations', items: [
        { name: 'Daily purchases summary', page: 'reports_daily_purchases_summary' },
        { name: 'Stock movement', page: 'reports_stock_movement' },
        { name: 'Stock summary', page: 'reports_stock_summary' },
      ] },
    ] },
    { name: 'Settings', icon: Settings, children: [
      { name: 'School profile & security', page: 'admin', state: { adminTab: 'business' } },
      { name: 'Users & roles', page: 'admin', state: { adminTab: 'users' } },
      { name: 'Bulk import', page: 'admin', state: { adminTab: 'local_import' } },
      { name: 'Data migration', page: 'data_migration' },
    ] },
  ];

  const cashbookModeNavigation: NavItem[] | null = generalBusinessMode !== 'cashbook' ? null
    : businessType === 'sacco'
      ? [
          { name: 'Cashbook register', icon: BookOpen, page: 'sacco_cashbook_register' },
          { name: 'Data entry', icon: Plus, children: [
            { name: 'Cashbook entry', page: 'sacco_cashbook_entry' },
            { name: 'Receive / pay money', page: SACCOPRO_PAGE.teller },
            { name: 'Loan input & approval', page: SACCOPRO_PAGE.cashbookLoanImport },
            { name: 'Loan disbursement', page: SACCOPRO_PAGE.loanDisbursement },
          ] },
          { name: 'Daily summary', icon: BarChart3, page: 'sacco_cashbook_daily' },
          { name: 'Members', icon: UsersRound, page: SACCOPRO_PAGE.members },
          { name: 'General ledger', icon: Landmark, page: 'accounting_gl' },
          { name: 'Switch to Modern workspace', icon: LayoutDashboard, page: SACCOPRO_PAGE.dashboard },
        ]
      : businessType === 'microfinance'
        ? [
            { name: 'Cashbook register', icon: BookOpen, page: 'microfinance_cashbook_register' },
            { name: 'Data entry', icon: Plus, children: [
              { name: 'Cashbook entry', page: 'microfinance_cashbook_entry' },
              { name: 'Record repayment', page: MFI_PAGE.collections },
              { name: 'Loan approval & disbursement', page: MFI_PAGE.approvals },
            ] },
            { name: 'Daily summary', icon: BarChart3, page: 'microfinance_cashbook_daily' },
            { name: 'Borrowers', icon: UsersRound, page: MFI_PAGE.borrowers },
            { name: 'General ledger', icon: Landmark, page: 'accounting_gl' },
            { name: 'Switch to Modern workspace', icon: LayoutDashboard, page: MFI_PAGE.dashboard },
          ]
        : null;

  const baseNavigation: NavItem[] = businessType === 'financial_modelling'
    ? financialModellingNavigation
    : businessType === 'accounting_practice'
    ? practiceNavigation
    : cashbookModeNavigation
    ? cashbookModeNavigation
    : useRoleScopedNav
    ? roleScopedNav
    : businessType === 'sacco'
      ? simplifiedSaccoNavigation
      : businessType === 'microfinance'
        ? mfiNavigation
      : businessType === 'school'
        ? (schoolFinanceWorkspaceMode ? schoolFinanceWorkspaceNavigation : standardSchoolMode ? professionalSchoolNavigation : schoolNavigation)
    : businessType === 'vsla'
      ? vslaNavigation
          : simpleNavigation;
  const mainNavigation: NavItem[] = (() => {
    const navigation = businessType !== 'accounting_practice' && enableAssetVerification
      ? [...baseNavigation, { name: 'Asset Verification', icon: PackageCheck, page: 'asset_verification' }]
      : baseNavigation;
    if (enableInsurance) navigation.push({ name: 'Insurance', icon: Shield, page: 'insurance' });
    if (enableBusinessToolkit) {
      navigation.push({ name: 'Business Toolkit', icon: Briefcase, page: 'business_toolkit' });
    }
    if (enableConvert) {
      navigation.push({ name: 'BOAT Convert', icon: FileText, page: 'boat_convert' });
    }
    // Academy is shared by every operational workspace. Accounting Practice already
    // includes it in its own role-scoped menu; the de-duplication below handles that.
    navigation.push({ name: 'BOAT Academy', icon: GraduationCap, page: 'learning_centre' });
    if (allowMarketplace) {
      navigation.push({ name: 'BOAT Market', icon: ShoppingCart, page: 'marketplace' });
      if (canManageMarketplace) {
        navigation.push({ name: 'My market sales', icon: ShoppingCart, page: 'marketplace_merchant' });
      }
    }
    if ((user?.isSuperAdmin === true || user?.role === 'super_admin') && user?.enable_control_centre === true) {
      navigation.push({ name: 'Control Centre', icon: Shield, page: 'control_centre' });
    }
    const seenPages = new Set<string>();

    return navigation.filter((item) => {
      if (!('page' in item) || !item.page) return true;
      if (seenPages.has(item.page)) return false;
      seenPages.add(item.page);
      return true;
    });
  })();

  // Keep the platform console and an opened tenant workspace as separate menu
  // contexts. A platform super-admin linked to a tenant previously received both
  // menus at once, which exposed pages belonging to unrelated business types.
  const isPlatformRoute = currentPage.startsWith('platform_');
  const showPlatform = isSuperAdmin && (!isHotelStaff || isPlatformRoute);
  const showPlatformReturn = isSuperAdmin && isHotelStaff && !isPlatformRoute;
  const showHotel = !isSuperAdmin || (isHotelStaff && !isPlatformRoute);
  useEffect(() => {
    localStorage.setItem('boat.school.academic_year', schoolYear);
    localStorage.setItem('boat.school.term', schoolTerm);
    window.dispatchEvent(new CustomEvent('boat-school-period-change', { detail: { academicYear: schoolYear, term: schoolTerm } }));
  }, [schoolYear, schoolTerm]);

  const headerSubtitle = isSuperAdmin && !isHotelStaff
    ? 'Platform console'
    : isSuperAdmin
      ? `${user?.role ?? 'staff'} · platform`
      : user?.role;
  const localAuth = (import.meta.env.VITE_LOCAL_AUTH || "").trim().toLowerCase();
  const isLocalAuthMode = localAuth === "true" || localAuth === "1" || localAuth === "yes";
  const deploymentMode = (import.meta.env.VITE_DEPLOYMENT_MODE || "").trim().toLowerCase();
  const appModeLabel =
    isLocalAuthMode
      ? "LOCAL"
      : deploymentMode === "online"
        ? "ADMIN CLOUD"
        : "CLOUD";
  const appModeClass =
    appModeLabel === "LOCAL"
      ? "bg-emerald-500/20 text-emerald-200 border-emerald-500/40"
      : "bg-violet-500/20 text-violet-200 border-violet-500/40";

  const homePage = businessType === 'retail'
    ? 'retail_dashboard'
    : businessType === 'general_business'
      ? effectiveGeneralBusinessMode === 'cashbook' ? 'general_business_cashbook' : 'general_business_dashboard'
    : businessType === 'clinic'
      ? 'clinic_dashboard'
      : businessType === 'sacco'
        ? generalBusinessMode === 'cashbook' ? 'sacco_cashbook_register' : SACCOPRO_PAGE.dashboard
        : businessType === 'microfinance'
          ? generalBusinessMode === 'cashbook' ? 'microfinance_cashbook_register' : MFI_PAGE.dashboard
        : businessType === 'school'
          ? SCHOOL_PAGE.dashboard
          : businessType === 'vsla'
            ? VSLA_PAGE.dashboard
            : businessType === 'manufacturing'
              ? 'manufacturing'
              : 'dashboard';

  const formatGraceRemaining = (ms: number) => {
    const totalHours = Math.max(0, Math.ceil(ms / (60 * 60 * 1000)));
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    if (days <= 0) return `${hours}h`;
    if (hours === 0) return `${days}d`;
    return `${days}d ${hours}h`;
  };

  const showValidationWarning =
    !!user &&
    user.subscription_validation_stale !== true &&
    typeof user.subscription_grace_ms_remaining === "number" &&
    user.subscription_grace_ms_remaining > 0 &&
    user.subscription_grace_ms_remaining < 24 * 60 * 60 * 1000;

  const showValidationExpired =
    !!user &&
    user.subscription_validation_stale === true &&
    user.subscription_status === "expired";
  const showLicenseSeatBlocked = !!user && user.license_device_allowed === false;
  const showLocalSyncStatus = !!user && canRunLocalSyncWorker();

  useEffect(() => {
    if (!showLocalSyncStatus || !desktopApi.isAvailable()) {
      setPendingSyncCount(0);
      setSyncLastAttemptAt(null);
      setSyncLastError(null);
      setSyncLastSuccessAt(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const [pendingRows] = await Promise.all([desktopApi.listPendingSyncQueue()]);
        if (cancelled) return;
        const status = readLocalSyncStatus();
        setPendingSyncCount((pendingRows || []).length);
        setSyncLastAttemptAt(status.lastAttemptAt);
        setSyncLastSuccessAt(status.lastSuccessAt);
        setSyncLastError(status.lastError);
      } catch {
        if (!cancelled) {
          setSyncLastError("Unable to read local sync status.");
        }
      }
    };
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 30_000);
    const syncEventName = localSyncStatusEventName();
    const onSyncStatus = () => {
      void load();
    };
    window.addEventListener(syncEventName, onSyncStatus);
    window.addEventListener("online", onSyncStatus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(syncEventName, onSyncStatus);
      window.removeEventListener("online", onSyncStatus);
    };
  }, [showLocalSyncStatus, user?.id]);

  const syncStatusLevel: "healthy" | "warning" | "error" = syncLastError
    ? "error"
    : pendingSyncCount > 0
      ? "warning"
      : "healthy";
  const syncStatusClass =
    syncStatusLevel === "error"
      ? "border-red-200 bg-red-50 text-red-700"
      : syncStatusLevel === "warning"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : "border-emerald-200 bg-emerald-50 text-emerald-700";
  const syncStatusText =
    syncStatusLevel === "error"
      ? "Sync issue"
      : syncStatusLevel === "warning"
        ? "Sync pending"
        : "Sync healthy";

  const canShowPage = useCallback(
    (page: string) => {
      if (!user?.isSuperAdmin && !isPageAllowedForNavRole(page, user?.role, businessType)) return false;
      if (!isPageAllowedForBusinessType(page, businessType)) return false;
      const moduleId = pageToModuleId(page);
      if (!moduleId) return true;
      return getModuleAccess({
        moduleId,
        businessType,
        subscriptionStatus,
        enableFixedAssets: user?.enable_fixed_assets === true,
        enableInsurance: user?.enable_insurance === true,
        enableAssetVerification: user?.enable_asset_verification === true,
        enableCommunications: allowCommunications,
        enableWallet: allowWallet,
        enablePayroll: allowPayroll,
        enableEfris,
        enableConvert,
        enableBusinessToolkit,
        enableMarketplace: allowMarketplace,
        enableBudget: allowBudget,
        enableTreasury,
        enableReconciliation: user?.enable_reconciliation !== false,
        enableAgent: allowAgent,
        enableBoatConnect: allowBoatConnect,
        enableHotelAssessment: allowHotelAssessment,
        enableManufacturing: allowManufacturing,
        enableReports: user?.enable_reports !== false,
        enableAccounting: user?.enable_accounting !== false,
        enableInventory: user?.enable_inventory !== false,
        enablePurchases: user?.enable_purchases !== false,
        enableControlCentre: user?.enable_control_centre === true,
        isSuperAdmin: user?.isSuperAdmin === true,
        userRole: user?.role,
        schoolEnableReports: user?.school_enable_reports === true,
        schoolEnableFixedDeposit: user?.school_enable_fixed_deposit === true,
        schoolEnableAccounting: user?.school_enable_accounting === true,
        schoolEnableInventory: user?.school_enable_inventory === true,
        schoolEnablePurchases: user?.school_enable_purchases === true,
      }).visible;
    },
    [
      user?.isSuperAdmin,
      user?.role,
      user?.enable_reports,
      user?.enable_accounting,
      user?.enable_inventory,
      user?.enable_purchases,
      user?.enable_control_centre,
      user?.enable_fixed_assets,
      user?.enable_insurance,
      user?.enable_asset_verification,
      user?.enable_treasury,
      user?.enable_reconciliation,
      user?.enable_boat_connect,
      user?.school_enable_reports,
      user?.school_enable_fixed_deposit,
      user?.school_enable_accounting,
      user?.school_enable_inventory,
      user?.school_enable_purchases,
      businessType,
      subscriptionStatus,
      allowCommunications,
      allowWallet,
      allowPayroll,
      allowMarketplace,
      allowBudget,
      enableTreasury,
      user?.enable_reconciliation,
      allowAgent,
      allowBoatConnect,
      allowHotelAssessment,
      allowManufacturing,
      enableConvert,
      enableBusinessToolkit,
    ]
  );
  const schoolSearchResults = useMemo(() => {
    const query = schoolSearch.trim().toLowerCase();
    if (!query) return [];
    const rows: Array<{ name: string; page: string; state?: Record<string, unknown> }> = [];
    const schoolNavigationForSearch = schoolFinanceWorkspaceMode ? schoolFinanceWorkspaceNavigation : professionalSchoolNavigation;
    for (const item of schoolNavigationForSearch) {
      if ('page' in item && item.page) rows.push({ name: item.name, page: item.page, state: item.state });
      if ('children' in item) for (const child of item.children) {
        if ('page' in child) rows.push({ name: child.name, page: child.page, state: child.state });
        else for (const leaf of child.items) rows.push({ name: leaf.name, page: leaf.page, state: leaf.state });
      }
    }
    return rows.filter((row) => row.name.toLowerCase().includes(query) && canShowPage(row.page)).slice(0, 7);
  }, [schoolSearch, professionalSchoolNavigation, schoolFinanceWorkspaceNavigation, schoolFinanceWorkspaceMode, canShowPage]);
  const isReadOnlyPage = (page: string) => {
    const moduleId = pageToModuleId(page);
    if (!moduleId) return false;
    return getModuleAccess({
      moduleId,
      businessType,
      subscriptionStatus,
      enableFixedAssets: user?.enable_fixed_assets === true,
      enableInsurance: user?.enable_insurance === true,
      enableAssetVerification: user?.enable_asset_verification === true,
      enableCommunications: allowCommunications,
      enableWallet: allowWallet,
      enablePayroll: allowPayroll,
      enableEfris,
      enableConvert,
      enableBusinessToolkit,
      enableMarketplace: allowMarketplace,
      enableBudget: allowBudget,
      enableTreasury,
      enableReconciliation: user?.enable_reconciliation !== false,
      enableAgent: allowAgent,
      enableBoatConnect: allowBoatConnect,
      enableHotelAssessment: allowHotelAssessment,
      enableManufacturing: allowManufacturing,
      enableReports: user?.enable_reports !== false,
      enableAccounting: user?.enable_accounting !== false,
      enableInventory: user?.enable_inventory !== false,
      enablePurchases: user?.enable_purchases !== false,
      enableControlCentre: user?.enable_control_centre === true,
      isSuperAdmin: user?.isSuperAdmin === true,
      userRole: user?.role,
      schoolEnableReports: user?.school_enable_reports === true,
      schoolEnableFixedDeposit: user?.school_enable_fixed_deposit === true,
      schoolEnableAccounting: user?.school_enable_accounting === true,
      schoolEnableInventory: user?.school_enable_inventory === true,
      schoolEnablePurchases: user?.school_enable_purchases === true,
    }).readOnly;
  };

  const pageStateKey = JSON.stringify(pageState ?? {});

  const reportHubCategories = useMemo(() => {
    if (businessType === "sacco" || businessType === "vsla") return [];
    return getSimpleOrgReportHubCategories(businessType, canShowPage);
  }, [businessType, canShowPage]);

  const pageStateResolved = useMemo(() => pageState ?? {}, [pageStateKey]);

  const showSimpleOrgReportHub =
    reportHubCategories.length > 0 &&
    isSimpleOrgReportHubRoute(businessType, currentPage, pageStateResolved, canShowPage);

  const schoolOperationsTabs = [
    { id: 'purchasing', label: 'Purchasing', items: [
      { name: 'Suppliers', page: 'purchases_vendors' }, { name: 'Purchase orders', page: 'purchases_orders' },
      { name: 'Goods received & bills', page: 'purchases_bills' }, { name: 'Supplier payments', page: 'purchases_payments' },
      { name: 'Procure-to-pay control', page: 'purchases_procure_to_pay' },
      { name: 'PO, goods receipt & bill match', page: 'school_three_way_match' },
      { name: 'Supplier returns', page: 'purchases_credits' },
    ] },
    { id: 'stock', label: 'Stock', items: [
      { name: 'Items', page: 'Products' }, { name: 'Stock balances', page: 'inventory_stock_balances' },
      { name: 'Movements & adjustments', page: 'inventory_stock_adjustments' }, { name: 'Store requisitions', page: 'inventory_store_requisitions' },
       { name: 'Scheduled consumption', page: SCHOOL_PAGE.scheduledConsumption },
      { name: 'Barcodes', page: 'inventory_barcodes' },
    ] },
    { id: 'assets', label: 'Assets', items: [{ name: 'Asset verification', page: 'asset_verification' }] },
  ].map((group) => ({ ...group, items: group.items.filter((item) => canShowPage(item.page)) })).filter((group) => group.items.length > 0);
  const activeSchoolOperationsGroup = schoolOperationsTabs.find((group) => group.items.some((item) => item.page === currentPage));

  const [reportHubCategoryId, setReportHubCategoryId] = useState<string | null>(null);

  useEffect(() => {
    if (!showSimpleOrgReportHub) return;
    const active = reportHubCategories.find((c) =>
      c.items.some((leaf) => isSidebarLeafActive(leaf, currentPage, pageStateResolved))
    );
    const next = active?.id ?? reportHubCategories[0]?.id ?? null;
    if (next) setReportHubCategoryId((prev) => (prev === next ? prev : next));
  }, [showSimpleOrgReportHub, currentPage, pageStateKey, reportHubCategories, pageStateResolved]);

  useEffect(() => {
    const online = () => setBrowserOnline(true);
    const offline = () => setBrowserOnline(false);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, []);

  if (isHousekeepingWorkspace) {
    return (
      <div className="min-h-[100dvh] bg-slate-100">
        <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950 px-4 py-3 text-white shadow-sm">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="rounded-lg bg-brand-600 p-2"><Hotel className="h-5 w-5" /></div>
              <div className="min-w-0">
                <p className="truncate font-bold">Housekeeping</p>
                <p className="truncate text-xs text-slate-400">{user?.full_name || user?.email || 'Room attendant'}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${browserOnline ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-200'}`}>
                {browserOnline ? 'Online' : 'Offline'}
              </span>
              <button type="button" onClick={clockOut} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-red-300 hover:bg-red-950/50">
                <LogOut className="h-4 w-4" /><span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-5xl p-3 sm:p-5">{children}</main>
      </div>
    );
  }

  return (
    <div className="app-page h-[100dvh] overflow-hidden">
      <div className="lg:hidden fixed top-0 left-0 right-0 bg-slate-950 border-b border-slate-800 z-50 px-3 py-2 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Hotel className="w-6 h-6 text-brand-400" />
            <span className="font-semibold text-white">{APP_SHORT_NAME}</span>
          </div>
          <div className="flex items-center gap-1">
            {canGoBack && (
              <button
                type="button"
                onClick={onBack}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white touch-manipulation"
                title="Return to previous page"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition touch-manipulation"
              aria-label={sidebarOpen ? 'Close menu' : 'Open menu'}
            >
              {sidebarOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      <div className={`fixed inset-y-0 left-0 h-[100dvh] max-h-[100dvh] w-64 overflow-hidden bg-slate-950 border-r border-slate-800 transform transition-transform duration-200 ease-in-out z-40 shadow-xl ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0`}>
        <div className="flex min-h-0 h-full flex-col overflow-hidden">
          <div className="px-3 py-2.5 border-b border-slate-800 shrink-0">
            <div className="flex items-center gap-2">
              <div className="bg-brand-600 p-1.5 rounded-md shadow-sm shrink-0">
                <Hotel className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="font-semibold text-sm text-slate-100 leading-tight truncate">{APP_SHORT_NAME}</h1>
                <p>
                  <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[9px] font-semibold tracking-wide ${appModeClass}`}>
                    {appModeLabel}
                  </span>
                </p>
                <p className="text-[11px] text-slate-500 leading-tight truncate">{headerSubtitle}</p>
                {!!businessType && (
                  <p className="text-[10px] text-slate-600 capitalize leading-tight truncate">
                    {businessType} · {subscriptionStatus}
                  </p>
                )}
              </div>
            </div>
          </div>

          {canGoBack && (
            <div className="shrink-0 border-b border-slate-800 p-2">
              <button
                type="button"
                onClick={onBack}
                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                title="Return to previous page"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" />
                Back
              </button>
            </div>
          )}

          <nav className="flex-1 min-h-0 p-2 pt-1 overflow-y-auto">
            <ul className="space-y-0.5">
              {showPlatformReturn && (
                <li className="mb-1 border-b border-slate-800 pb-1">
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('platform_overview');
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition ${
                      currentPage === 'platform_overview' ? 'bg-violet-600 text-white shadow-sm' : singleNavIdle
                    }`}
                  >
                    <Building2 className="w-4 h-4 shrink-0" />
                    <span className="font-medium">Back to Platform console</span>
                  </button>
                </li>
              )}
              {showPlatform && (
                <>
                  {showHotel && (
                    <li className="px-3 py-1 text-[9px] font-bold text-slate-500 uppercase tracking-wider">
                      Platform
                    </li>
                  )}
                  {platformNavigation.map((item) => {
                    const Icon = item.icon;
                    const isActive = currentPage === item.page;
                    return (
                      <li key={item.page}>
                        <button
                          type="button"
                          onClick={() => {
                            onNavigate(item.page);
                            setSidebarOpen(false);
                          }}
                          className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition ${
                            isActive ? 'bg-violet-600 text-white shadow-sm' : singleNavIdle
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="font-medium">{item.name}</span>
                        </button>
                      </li>
                    );
                  })}
                </>
              )}
              {showHotel && (
                <>
                  {showPlatform && showHotel && (
                    <li className="px-3 pt-2 pb-0.5 mt-1 border-t border-slate-800 text-[9px] font-bold text-slate-500 uppercase tracking-wider">
                      Property
                    </li>
                  )}
                  {roleNavMenuTitle ? (
                    <li className="px-3 pt-2 pb-0.5 text-[9px] font-bold text-slate-500 uppercase tracking-wider">
                      {roleNavMenuTitle}
                    </li>
                  ) : null}
                  {mainNavigation.map((item) => {
                    if ('kind' in item && item.kind === 'divider') {
                      return (
                        <li key={item.id} className="list-none px-3 py-2" aria-hidden role="presentation">
                          <div className="h-px bg-gradient-to-r from-transparent via-slate-600 to-transparent opacity-80" />
                        </li>
                      );
                    }
                    if ('kind' in item && item.kind === 'section-header') {
                      return (
                        <li key={item.id} className="list-none px-3 pt-4 pb-0.5 mt-1 first:pt-2">
                          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{item.title}</div>
                        </li>
                      );
                    }
                    const Icon = item.icon;
                    if ('children' in item) {
                      const visibleChildren: NavChild[] = [];
                      for (const c of item.children) {
                        if ('page' in c && c.page) {
                          if (canShowPage(c.page)) visibleChildren.push(c);
                        } else if ('items' in c) {
                          const items = c.items.filter((i) => canShowPage(i.page));
                          if (items.length > 0) visibleChildren.push({ group: c.group, items });
                        }
                      }
                      if (visibleChildren.length === 0) return null;

                      const accent = navSectionAccent(item.name);
                      const childPages = item.children.flatMap((c) =>
                        'page' in c ? [c.page] : c.items.map((i) => i.page)
                      );
                      const isGroupActive = childPages.includes(currentPage);
                      const isExpanded = expandedSections[item.name] ?? false;
                      return (
                        <li key={item.name}>
                          <button
                            type="button"
                            onClick={() => toggleSection(item.name)}
                            className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition ${
                              isGroupActive ? accent.groupHeader : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                            }`}
                          >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="font-medium flex-1 text-left">{item.name}</span>
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4 shrink-0 opacity-80" />
                            ) : (
                              <ChevronRight className="w-4 h-4 shrink-0 opacity-80" />
                            )}
                          </button>
                          {isExpanded && (
                            <ul className="mt-0.5 ml-3 pl-2 border-l border-slate-700 space-y-0">
                              {visibleChildren.map((child) => {
                                if ('group' in child) {
                                  const itemPages = child.items.map((i) => i.page);
                                  const isCollapsibleSubgroup = item.name === 'Reports' || item.name === 'Settings';
                                  const reportSubOpen =
                                    isCollapsibleSubgroup
                                      ? isReportSubgroupOpen(item.name, child.group, itemPages)
                                      : true;
                                  return (
                                    <li key={child.group} className="list-none">
                                      {isCollapsibleSubgroup ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const cur = isReportSubgroupOpen(item.name, child.group, itemPages);
                                              const key = item.name;
                                              // Reports use a true accordion: opening one category
                                              // folds the other report categories, keeping the sidebar
                                              // compact on smaller laptop and tablet screens.
                                              setReportSubgroupExpanded((openGroups) => ({
                                                ...openGroups,
                                                [key]: cur ? '' : child.group,
                                              }));
                                            }}
                                            aria-expanded={reportSubOpen}
                                            aria-controls={`nav-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${child.group.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                                            className={`w-full flex items-center gap-1 px-2 py-1.5 rounded-md text-[10px] font-semibold uppercase tracking-wide transition ${
                                              itemPages.includes(currentPage)
                                                ? item.name === 'Reports' ? 'text-rose-200 bg-slate-800/30' : 'text-slate-100 bg-slate-800/60'
                                                : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800/40'
                                            }`}
                                          >
                                            {reportSubOpen ? (
                                              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-90" />
                                            ) : (
                                              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-90" />
                                            )}
                                            <span className="flex-1 text-left">{child.group}</span>
                                          </button>
                                          {reportSubOpen && (
                                            <ul
                                              id={`nav-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${child.group.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                                              className="space-y-0 ml-1 border-l border-slate-700/80 pl-1.5 mt-0.5"
                                            >
                                              {child.items.map((sub) => {
                                                const isChildActive = isSidebarLeafActive(
                                                  { page: sub.page, state: 'state' in sub ? sub.state : undefined },
                                                  currentPage,
                                                  pageState
                                                );
                                                const readOnly = isReadOnlyPage(sub.page);
                                                return (
                                                  <li key={`${sub.page}-${sub.name}`}>
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        onNavigate(sub.page, 'state' in sub ? sub.state : undefined);
                                                        setSidebarOpen(false);
                                                      }}
                                                      className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[13px] transition ${navChildClasses(sub.tone, isChildActive, accent.activeChild)}`}
                                                    >
                                                      <span className="font-medium">{sub.name}</span>
                                                      {readOnly && (
                                                        <span className={`ml-auto text-[10px] px-1.5 py-0.5 rounded ${
                                                          isChildActive
                                                            ? 'bg-white/20 text-white'
                                                            : 'bg-amber-500/20 text-amber-200'
                                                        }`}>
                                                          Read-only
                                                        </span>
                                                      )}
                                                    </button>
                                                  </li>
                                                );
                                              })}
                                            </ul>
                                          )}
                                        </>
                                      ) : (
                                        <>
                                          <p className="px-2 pt-1.5 pb-0.5 text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                                            {child.group}
                                          </p>
                                          <ul className="space-y-0">
                                            {child.items.map((sub) => {
                                              const isChildActive = isSidebarLeafActive(
                                                { page: sub.page, state: 'state' in sub ? sub.state : undefined },
                                                currentPage,
                                                pageState
                                              );
                                              const readOnly = isReadOnlyPage(sub.page);
                                              return (
                                                <li key={`${sub.page}-${sub.name}`}>
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      onNavigate(sub.page, 'state' in sub ? sub.state : undefined);
                                                      setSidebarOpen(false);
                                                    }}
                                                  className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[13px] transition ${navChildClasses(sub.tone, isChildActive, accent.activeChild)}`}
                                                  >
                                                    <span className="font-medium">{sub.name}</span>
                                                    {readOnly && (
                                                      <span className={`ml-auto text-[10px] px-1.5 py-0.5 rounded ${
                                                        isChildActive
                                                          ? 'bg-white/20 text-white'
                                                          : 'bg-amber-500/20 text-amber-200'
                                                      }`}>
                                                        Read-only
                                                      </span>
                                                    )}
                                                  </button>
                                                </li>
                                              );
                                            })}
                                          </ul>
                                        </>
                                      )}
                                    </li>
                                  );
                                }
                                if (!('page' in child) || !child.page) return null;
                                const isChildActive = isSidebarLeafActive(
                                  { page: child.page, state: 'state' in child ? child.state : undefined },
                                  currentPage,
                                  pageState
                                );
                                const readOnly = isReadOnlyPage(child.page);
                                return (
                                  <li key={`${child.page}-${JSON.stringify('state' in child ? child.state : {})}`}>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onNavigate(child.page, 'state' in child ? child.state : undefined);
                                        setSidebarOpen(false);
                                      }}
                                      className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[13px] transition ${navChildClasses(child.tone, isChildActive, accent.activeChild)}`}
                                    >
                                      <span className="font-medium">{child.name}</span>
                                      {readOnly && (
                                        <span className={`ml-auto text-[10px] px-1.5 py-0.5 rounded ${
                                          isChildActive
                                            ? 'bg-white/20 text-white'
                                            : 'bg-amber-500/20 text-amber-200'
                                        }`}>
                                          Read-only
                                        </span>
                                      )}
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </li>
                      );
                    }
                    const isReportsHubLeaf =
                      item.name === 'Reports' &&
                      isSimpleOrgReportHubRoute(businessType, currentPage, pageStateResolved, canShowPage);
                    const leafState = 'state' in item ? item.state : undefined;
                    const isActive =
                      isSidebarLeafActive(
                        { page: item.page, state: leafState },
                        currentPage,
                        pageStateResolved
                      ) || isReportsHubLeaf;
                    if (!canShowPage(item.page)) return null;
                    const readOnly = isReadOnlyPage(item.page);
                    return (
                      <li key={`${item.name}-${item.page}-${JSON.stringify(leafState ?? {})}`}>
                        <button
                          type="button"
                          onClick={() => {
                            onNavigate(item.page, leafState);
                            setSidebarOpen(false);
                          }}
                          className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition ${
                            isActive ? singleNavActive : singleNavIdle
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="font-medium">{item.name}</span>
                          {readOnly && (
                            <span className={`ml-auto text-[10px] px-1.5 py-0.5 rounded ${
                              isActive ? 'bg-white/20 text-white' : 'bg-amber-500/20 text-amber-200'
                            }`}>
                              Read-only
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </>
              )}
            </ul>
          </nav>

          <div className="max-h-[45vh] overflow-y-auto px-2 pt-2 border-t border-slate-800 shrink-0">
            <button
              type="button"
              onClick={toggleMobileLite}
              className="mb-2 flex w-full items-center justify-between rounded-md border border-slate-700 px-2 py-2 text-left text-xs text-slate-300 lg:hidden"
            >
              <span className="flex items-center gap-2"><Smartphone className="h-4 w-4" /> BOAT Lite</span>
              <span className={`rounded-full px-2 py-0.5 font-semibold ${mobileLite ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
                {mobileLite ? 'On' : litePreference === 'auto' ? 'Auto' : 'Off'}
              </span>
            </button>
            <div className="px-2 py-1 mb-1">
              <p className="text-xs font-medium text-slate-200 truncate">{user?.full_name}</p>
              <p className="text-[10px] text-slate-500 truncate">{user?.email}</p>
              {accessSession && (
                <p className="text-[10px] text-slate-500 truncate">
                  {accessSession.terminal_used} · Txn {accessSession.transactions_processed}
                </p>
              )}
            </div>
            {!isLocalAuthMode && memberships.length > 1 ? (
              <div className="px-2 py-1 mb-1">
                <label className="block text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                  Switch organization
                </label>
                <select
                  value={user?.organization_id ?? ""}
                  disabled={orgSwitching}
                  onChange={(e) => {
                    const nextOrgId = e.target.value;
                    if (!nextOrgId || nextOrgId === user?.organization_id) return;
                    void (async () => {
                      setOrgSwitching(true);
                      const { error } = await switchOrganization(nextOrgId);
                      setOrgSwitching(false);
                      if (error) {
                        alert(error.message);
                        return;
                      }
                      const bt = memberships.find((m) => m.organization_id === nextOrgId)?.organizations
                        ?.business_type;
                      if (bt === "retail") onNavigate("retail_dashboard");
                      else if (bt === "clinic") onNavigate("clinic_dashboard");
                      else if (bt === "sacco") onNavigate(SACCOPRO_PAGE.dashboard);
                      else if (bt === "school") onNavigate(SCHOOL_PAGE.dashboard);
                      else if (bt === "vsla") onNavigate(VSLA_PAGE.dashboard);
                      else if (bt === "manufacturing") onNavigate("manufacturing");
                      else onNavigate("dashboard");
                    })();
                  }}
                  className="w-full rounded-md border border-slate-700 bg-slate-900 text-xs text-slate-200 px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-sky-500"
                >
                  {memberships.map((m) => (
                    <option key={m.organization_id} value={m.organization_id}>
                      {organizationMembershipLabel(m)}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            {isLocalAuthMode && (
              <button
                type="button"
                onClick={() => lockTerminal("manual")}
                className="w-full flex items-center gap-2 px-2 py-1.5 text-sm text-slate-300 hover:bg-slate-800 rounded-md transition"
              >
                <Lock className="w-4 h-4 shrink-0" />
                <span className="font-medium">Lock Terminal</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={clockOut}
            className="w-full shrink-0 flex items-center gap-2 border-t border-red-950/70 bg-slate-950 px-4 py-3 text-sm font-semibold text-red-400 transition hover:bg-red-950/40 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-red-500"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>
          <div className="h-5 shrink-0 bg-slate-950" aria-hidden="true" />
        </div>
      </div>

      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className={`h-[100dvh] min-w-0 max-w-full overflow-hidden lg:pl-64 ${mobileLite ? 'boat-lite' : ''}`}>
        <main data-boat-workspace className={`h-full min-w-0 max-w-full overflow-x-auto overflow-y-auto overscroll-contain pt-14 lg:pt-0 ${mobileLite ? 'pb-16' : ''}`}>
          {businessType === 'school' && !showPlatform && (
            <header className="sticky top-0 z-20 border-b border-slate-200/90 bg-white/95 px-4 py-3 backdrop-blur lg:px-8">
              <div className="flex flex-wrap items-center gap-3">
                <div className="mr-auto min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">{user?.organization_name || 'School workspace'}</p>
                  <p className="text-xs text-slate-500">{schoolFinanceWorkspaceMode ? 'School Finance Workspace · Billing · Procurement · Finance' : 'Student administration · Billing · Finance'}</p>
                </div>
                <label className="relative order-last w-full sm:order-none sm:w-64">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input value={schoolSearch} onChange={(e) => setSchoolSearch(e.target.value)} placeholder="Search BOAT" className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-100" />
                  {schoolSearchResults.length > 0 && <div className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl">{schoolSearchResults.map((result) => <button key={`${result.page}-${result.name}`} type="button" onClick={() => { onNavigate(result.page, result.state); setSchoolSearch(''); }} className="block w-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"><span className="font-medium">{result.name}</span></button>)}</div>}
                </label>
                <select aria-label="Academic year" value={schoolYear} onChange={(e) => setSchoolYear(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700">
                  {[new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1].map((year) => <option key={year}>{year}</option>)}
                </select>
                <select aria-label="School term" value={schoolTerm} onChange={(e) => setSchoolTerm(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700"><option>All Terms</option><option>Term 1</option><option>Term 2</option><option>Term 3</option></select>
                <button type="button" onClick={() => onNavigate('communications')} className="relative rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50" aria-label="Notifications"><Bell className="h-5 w-5" /><span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-500" /></button>
              </div>
            </header>
          )}
          {businessType === 'school' && activeSchoolOperationsGroup && (
            <div className="sticky top-[73px] z-10 border-b border-slate-200 bg-slate-50/95 px-4 py-2 backdrop-blur lg:top-0 lg:px-8">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg border border-slate-200 bg-white p-1">{schoolOperationsTabs.map((group) => <button key={group.id} type="button" onClick={() => onNavigate(group.items[0].page)} className={`rounded-md px-3 py-1.5 text-xs font-bold ${group.id===activeSchoolOperationsGroup.id?'bg-slate-900 text-white':'text-slate-600 hover:bg-slate-100'}`}>{group.label}</button>)}</div>
                <div className="hidden h-6 w-px bg-slate-300 sm:block" />
                <div className="flex max-w-full gap-1 overflow-x-auto">{activeSchoolOperationsGroup.items.map((item) => <button key={item.page} type="button" onClick={() => onNavigate(item.page)} className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold ${currentPage===item.page?'bg-indigo-100 text-indigo-800':'text-slate-600 hover:bg-white'}`}>{item.name}</button>)}</div>
              </div>
            </div>
          )}
          {showLocalSyncStatus && (
            <div className="px-4 lg:px-8 pt-3">
              <div className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-700 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${syncStatusClass}`}>
                  {syncStatusText}
                </span>
                <span>
                  Pending sync: <span className="font-semibold">{pendingSyncCount}</span>
                </span>
                <span>
                  Last attempt:{" "}
                  <span className="font-semibold">
                    {syncLastAttemptAt ? new Date(syncLastAttemptAt).toLocaleString() : "Not yet"}
                  </span>
                </span>
                <span>
                  Last success:{" "}
                  <span className="font-semibold">
                    {syncLastSuccessAt ? new Date(syncLastSuccessAt).toLocaleString() : "Not yet"}
                  </span>
                </span>
                <span className={syncLastError ? "text-red-700" : "text-emerald-700"}>
                  {syncLastError ? `Last error: ${syncLastError}` : "Sync status: healthy"}
                </span>
              </div>
            </div>
          )}
          {businessType === "sacco" && user && !showPlatform && (
            <div className="sticky top-0 z-20 flex justify-end items-center gap-2 px-4 sm:px-8 py-2 border-b border-slate-200/90 bg-white/90 backdrop-blur-sm">
              <SaccoNewTransactionFab onNavigate={onNavigate} />
            </div>
          )}
          {(showValidationWarning || showValidationExpired || showLicenseSeatBlocked) && (
            <div className="px-4 lg:px-8 pt-3">
              <div
                className={`rounded-lg border px-4 py-3 text-sm ${
                  showValidationExpired || showLicenseSeatBlocked
                    ? "border-red-300 bg-red-50 text-red-800"
                    : "border-amber-300 bg-amber-50 text-amber-800"
                }`}
              >
                {showLicenseSeatBlocked ? (
                  <p>{user?.license_device_reason || "This device is not licensed for the current BOAT subscription."}</p>
                ) : showValidationExpired ? (
                  <p>
                    Subscription validation expired while offline. BOAT is in read-only mode until this device reconnects
                    to the internet and validates your subscription.
                  </p>
                ) : (
                  <p>
                    Offline subscription grace remaining:{" "}
                    <span className="font-semibold">
                      {formatGraceRemaining(user?.subscription_grace_ms_remaining ?? 0)}
                    </span>
                    . Reconnect to the internet to keep full access.
                  </p>
                )}
              </div>
            </div>
          )}
          {showSimpleOrgReportHub ? (
            <div className="report-hub-shell flex flex-col w-full max-w-full min-w-0 min-h-0 flex-1 border-t border-slate-200/80 bg-white overflow-hidden">
              <nav
                className="report-hub-toolbar shrink-0 border-b border-slate-200 bg-slate-50/90 overflow-x-auto"
                aria-label="Report navigation"
              >
                <div className="p-2 space-y-2 min-w-0">
                  {reportHubCategories.map((c) => {
                    const activeCatId = reportHubCategoryId ?? reportHubCategories[0]?.id;
                    const catSelected = c.id === activeCatId;
                    return (
                      <div key={c.id} className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => setReportHubCategoryId(c.id)}
                          className={`shrink-0 px-2.5 py-1.5 rounded-md text-xs font-semibold leading-snug transition ${
                            catSelected
                              ? "bg-brand-700 text-white shadow-sm"
                              : "text-slate-700 bg-white border border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {c.label}
                        </button>
                        {catSelected ? (
                          <div className="flex flex-wrap items-center gap-1 min-w-0" role="group" aria-label={`Reports in ${c.label}`}>
                            {c.items.map((leaf) => {
                              const isActive = isSidebarLeafActive(leaf, currentPage, pageStateResolved);
                              const readOnly = isReadOnlyPage(leaf.page);
                              const leafKey = `${leaf.page}:${JSON.stringify(leaf.state ?? {})}`;
                              return (
                                <button
                                  key={leafKey}
                                  type="button"
                                  onClick={() => {
                                    onNavigate(leaf.page, leaf.state);
                                    setSidebarOpen(false);
                                  }}
                                  className={`shrink-0 px-2.5 py-1.5 rounded-md text-xs font-medium transition ${
                                    isActive
                                      ? "bg-slate-900 text-white shadow-sm"
                                      : "text-slate-700 bg-white border border-slate-200 hover:bg-slate-100"
                                  }`}
                                  title={readOnly ? "Read-only" : undefined}
                                >
                                  {leaf.name}
                                  {readOnly ? <span className="ml-1 opacity-75">· RO</span> : null}
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </nav>
              <section className="report-hub-content flex-1 min-w-0 min-h-0 w-full bg-white" aria-label="Report content">
                <div className="min-w-0 w-full max-w-full h-full overflow-x-auto overflow-y-auto p-3 sm:p-4">
                  {children}
                </div>
              </section>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
      {mobileLite && (
        <nav className="fixed inset-x-0 bottom-0 z-20 grid h-16 grid-cols-3 border-t border-slate-200 bg-white/95 shadow-[0_-4px_12px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden" aria-label="BOAT Lite navigation">
          <button type="button" onClick={() => onNavigate(homePage)} className="flex flex-col items-center justify-center gap-1 text-xs font-semibold text-slate-700 touch-manipulation">
            <LayoutDashboard className="h-5 w-5" /> Home
          </button>
          <button type="button" onClick={() => setSidebarOpen(true)} className="flex flex-col items-center justify-center gap-1 text-xs font-semibold text-slate-700 touch-manipulation">
            <Menu className="h-5 w-5" /> Menu
          </button>
          <button type="button" onClick={() => setLiteCenterOpen(true)} className="flex flex-col items-center justify-center gap-1 text-xs font-semibold text-emerald-700 touch-manipulation">
            <Smartphone className="h-5 w-5" /> Lite centre
          </button>
        </nav>
      )}
      <MobileLiteCenter
        open={mobileLite && liteCenterOpen}
        onClose={() => setLiteCenterOpen(false)}
        onNavigate={(page) => onNavigate(page)}
        onLock={() => { setLiteCenterOpen(false); if (isLocalAuthMode) lockTerminal('manual'); else window.dispatchEvent(new CustomEvent('boat:mobile-privacy-lock')); }}
        organizationId={user?.organization_id ?? null}
        role={user?.role ?? null}
        businessType={businessType}
        userId={user?.id ?? null}
        onGlobalSignOut={() => void clockOut()}
        cloudMode={!isLocalAuthMode}
      />
      {!isLocalAuthMode && user?.id && <MobilePrivacyLock userId={user.id} onSignOut={() => void clockOut()} />}
      {!mobileLite && <WorkspaceGuide currentPage={currentPage} businessType={businessType} onNavigate={onNavigate} />}
      <TerminalLockOverlay />
    </div>
  );
}

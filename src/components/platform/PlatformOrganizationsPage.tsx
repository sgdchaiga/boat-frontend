import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Copy, Search, X, KeyRound } from "lucide-react";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { PageNotes } from "@/components/common/PageNotes";
import { ChartSetupChoice } from "@/components/accounting/ChartSetupChoice";
import type { ChartAccountImport } from "@/lib/chartOfAccountsImport";

type Org = {
  id: string;
  name: string;
  slug: string | null;
  business_type: string;
  sales_workflow?: "invoice" | "quick_sale" | "both" | null;
  created_at: string;
  enable_fixed_assets?: boolean | null;
  enable_insurance?: boolean | null;
  enable_asset_verification?: boolean | null;
  school_enable_reports?: boolean | null;
  school_enable_fixed_deposit?: boolean | null;
  school_enable_accounting?: boolean | null;
  school_enable_inventory?: boolean | null;
  school_enable_purchases?: boolean | null;
  enable_communications?: boolean | null;
  enable_wallet?: boolean | null;
  enable_payroll?: boolean | null;
  enable_efris?: boolean | null;
  enable_convert?: boolean | null;
  enable_business_toolkit?: boolean | null;
  enable_marketplace?: boolean | null;
  enable_budget?: boolean | null;
  enable_treasury?: boolean | null;
  enable_reconciliation?: boolean | null;
  enable_agent?: boolean | null;
  enable_assistant?: boolean | null;
  enable_cashbook_mode?: boolean | null;
  school_layout_mode?: "legacy" | "standard" | "finance_workspace" | null;
  enable_boat_connect?: boolean | null;
  enable_hotel_assessment?: boolean | null;
  enable_manufacturing?: boolean | null;
  clearing_enabled?: boolean | null;
  clearing_status?: "inactive" | "active" | "suspended" | "pending" | string | null;
  clearing_org_sacco_id?: string | null;
  clearing_default_payer_sacco_id?: string | null;
  clearing_merchant_sacco_id?: string | null;
  clearing_synced_at?: string | null;
  enable_reports?: boolean | null;
  enable_accounting?: boolean | null;
  enable_inventory?: boolean | null;
  enable_purchases?: boolean | null;
  purchases_require_po_approval?: boolean | null;
  purchases_require_bill_approval?: boolean | null;
  /** Platform: hotel automated room charges (check-in + night audit). */
  hotel_enable_smart_room_charges?: boolean | null;
  desktop_device_limit?: number | null;
  app_version?: string | null;
};

type Plan = { id: string; code: string; name: string; business_type_code?: string | null };
type SubRow = {
  id: string;
  organization_id: string;
  plan_id: string;
  status: string;
  period_start: string;
  period_end: string | null;
  subscription_plans: Plan | null;
};
type VslaWorkflow = "legacy" | "v1_2";

function plansMatchingBusinessType(plansList: Plan[], businessTypeCode: string): Plan[] {
  const bt = businessTypeCode || "hotel";
  return plansList.filter((p) => (p.business_type_code || "hotel") === bt);
}

type BusinessTypeRow = {
  id: string;
  code: string;
  name: string;
  is_active?: boolean | null;
  sort_order?: number | null;
  current_version?: string | null;
  available_versions?: string[] | null;
};

function slugify(s: string) {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}

async function ensureStandardSetup(organizationId: string, businessType: string): Promise<string | null> {
  const { error } = await supabase.rpc("ensure_organization_standard_setup", {
    p_organization_id: organizationId,
    p_business_type: businessType,
  });
  return error?.message ?? null;
}

/** Shareable filter for the platform orgs table (`?page=platform_organizations&org_q=…`). */
const ORG_SEARCH_URL_KEY = "org_q";

function readOrgSearchFromUrl(): string {
  if (typeof window === "undefined") return "";
  try {
    return new URLSearchParams(window.location.search).get(ORG_SEARCH_URL_KEY) ?? "";
  } catch {
    return "";
  }
}

function syncOrgSearchToUrl(value: string) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    const v = value.trim();
    if (v) url.searchParams.set(ORG_SEARCH_URL_KEY, v);
    else url.searchParams.delete(ORG_SEARCH_URL_KEY);
    window.history.replaceState({}, "", url.toString());
  } catch {
    /* ignore */
  }
}

async function getEdgeInvokeErrorMessage(error: unknown): Promise<string | null> {
  if (!(error instanceof Error)) return null;
  const maybeWithContext = error as Error & {
    context?: { json?: () => Promise<unknown>; text?: () => Promise<string> };
  };
  const context = maybeWithContext.context;
  if (!context) return error.message || null;
  try {
    if (typeof context.json === "function") {
      const payload = (await context.json()) as { message?: string; error?: string } | null;
      if (payload?.message) return payload.message;
      if (payload?.error) return payload.error;
    }
  } catch {
    // fall through to text parsing
  }
  try {
    if (typeof context.text === "function") {
      const raw = await context.text();
      if (!raw) return error.message || null;
      try {
        const payload = JSON.parse(raw) as { message?: string; error?: string };
        return payload.message || payload.error || error.message || null;
      } catch {
        return raw.slice(0, 300);
      }
    }
  } catch {
    // fall back to base error below
  }
  return error.message || null;
}

function formatSubscriptionRenewalInvokeError(message: string | null): string {
  const base = message?.trim() || "Could not mint renewal token.";
  const lower = base.toLowerCase();
  if (lower.includes("requested function was not found") || lower.includes("function not found")) {
    return `${base} From the BOAT repo root: npm run supabase -- link --project-ref <your-ref> then npm run supabase:deploy:subscription-renewal-token (uses npx; no global supabase install).`;
  }
  return base;
}

export function PlatformOrganizationsPage() {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [staffCounts, setStaffCounts] = useState<Record<string, number>>({});
  const [latestSub, setLatestSub] = useState<Record<string, SubRow>>({});
  const [plans, setPlans] = useState<Plan[]>([]);
  const [businessTypes, setBusinessTypes] = useState<BusinessTypeRow[]>([]);
  const [vslaWorkflows, setVslaWorkflows] = useState<Record<string, VslaWorkflow>>({});
  const [savingVslaWorkflow, setSavingVslaWorkflow] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<"add" | "sub" | "copy" | "renewal_token" | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newBiz, setNewBiz] = useState("hotel");
  const [newChartSource, setNewChartSource] = useState<"template" | "custom">("template");
  const [newChartAccounts, setNewChartAccounts] = useState<ChartAccountImport[]>([]);
  const [newSalesWorkflow, setNewSalesWorkflow] = useState<"invoice" | "quick_sale" | "both">("both");
  const [newPlanId, setNewPlanId] = useState("");
  const [createFirstAdmin, setCreateFirstAdmin] = useState(true);
  const [firstAdminName, setFirstAdminName] = useState("");
  const [firstAdminEmail, setFirstAdminEmail] = useState("");
  const [firstAdminPhone, setFirstAdminPhone] = useState("");
  const [firstAdminPassword, setFirstAdminPassword] = useState("");
  const [firstAdminConfirmPassword, setFirstAdminConfirmPassword] = useState("");

  const [editOrg, setEditOrg] = useState<Org | null>(null);
  const [editBiz, setEditBiz] = useState("hotel");
  const [editSalesWorkflow, setEditSalesWorkflow] = useState<"invoice" | "quick_sale" | "both">("both");
  const [subStatus, setSubStatus] = useState("active");
  const [subPlanId, setSubPlanId] = useState("");
  const [subStart, setSubStart] = useState("");
  const [subEnd, setSubEnd] = useState("");
  const [editOrgName, setEditOrgName] = useState("");
  const [editOrgSlug, setEditOrgSlug] = useState("");
  const [copySourceOrg, setCopySourceOrg] = useState<Org | null>(null);
  const [copyName, setCopyName] = useState("");
  const [copySlug, setCopySlug] = useState("");
  const [editEnableFixedAssets, setEditEnableFixedAssets] = useState(false);
  const [editEnableInsurance, setEditEnableInsurance] = useState(false);
  const [editEnableAssetVerification, setEditEnableAssetVerification] = useState(false);
  const [editSchoolReports, setEditSchoolReports] = useState(false);
  const [editSchoolFixedDeposit, setEditSchoolFixedDeposit] = useState(false);
  const [editSchoolAccounting, setEditSchoolAccounting] = useState(false);
  const [editSchoolInventory, setEditSchoolInventory] = useState(false);
  const [editSchoolPurchases, setEditSchoolPurchases] = useState(false);
  const [editEnableCommunications, setEditEnableCommunications] = useState(true);
  const [editEnableWallet, setEditEnableWallet] = useState(true);
  const [editEnablePayroll, setEditEnablePayroll] = useState(true);
  const [editEnableEfris, setEditEnableEfris] = useState(false);
  const [editEnableConvert, setEditEnableConvert] = useState(false);
  const [editEnableBusinessToolkit, setEditEnableBusinessToolkit] = useState(false);
  const [editEnableMarketplace, setEditEnableMarketplace] = useState(false);
  const [editEnableBudget, setEditEnableBudget] = useState(true);
  const [editEnableTreasury, setEditEnableTreasury] = useState(true);
  const [editEnableReconciliation, setEditEnableReconciliation] = useState(true);
  const [editEnableAgent, setEditEnableAgent] = useState(true);
  const [editEnableAssistant, setEditEnableAssistant] = useState(false);
  const [editEnableCashbookMode, setEditEnableCashbookMode] = useState(false);
  const [editSchoolLayoutMode, setEditSchoolLayoutMode] = useState<"legacy" | "standard" | "finance_workspace">("legacy");
  const [editEnableBoatConnect, setEditEnableBoatConnect] = useState(true);
  const [editEnableReports, setEditEnableReports] = useState(true);
  const [editEnableAccounting, setEditEnableAccounting] = useState(true);
  const [editEnableInventory, setEditEnableInventory] = useState(true);
  const [editEnablePurchases, setEditEnablePurchases] = useState(true);
  const [editPurchasesRequirePoApproval, setEditPurchasesRequirePoApproval] = useState(true);
  const [editPurchasesRequireBillApproval, setEditPurchasesRequireBillApproval] = useState(true);
  const [editHotelSmartRoomCharges, setEditHotelSmartRoomCharges] = useState(true);
  const [editEnableHotelAssessment, setEditEnableHotelAssessment] = useState(true);
  const [editEnableManufacturing, setEditEnableManufacturing] = useState(true);
  const [editDesktopDeviceLimit, setEditDesktopDeviceLimit] = useState(1);
  const [editAppVersion, setEditAppVersion] = useState("1.0");
  const [editVslaWorkflow, setEditVslaWorkflow] = useState<VslaWorkflow>("legacy");
  const [orgSearch, setOrgSearch] = useState(readOrgSearchFromUrl);
  const [clearingBusyByOrgId, setClearingBusyByOrgId] = useState<Record<string, boolean>>({});
  const [renewalOrg, setRenewalOrg] = useState<Org | null>(null);
  const [renewalDeskStatus, setRenewalDeskStatus] = useState("active");
  const [renewalPlanCode, setRenewalPlanCode] = useState("");
  const [renewalPeriodStart, setRenewalPeriodStart] = useState("");
  const [renewalPeriodEnd, setRenewalPeriodEnd] = useState("");
  const [renewalTokenValidDays, setRenewalTokenValidDays] = useState(90);
  const [renewalMintedToken, setRenewalMintedToken] = useState("");
  const [renewalTokenBusy, setRenewalTokenBusy] = useState(false);
  const [renewalCopied, setRenewalCopied] = useState(false);

  useEffect(() => {
    syncOrgSearchToUrl(orgSearch);
  }, [orgSearch]);

  const filteredOrgs = useMemo(() => {
    const q = orgSearch.trim().toLowerCase();
    if (!q) return orgs;
    const businessTypeLabels = Object.fromEntries(
      businessTypes.map((b) => [b.code, (b.name || b.code).toLowerCase()])
    );
    return orgs.filter((org) => {
      const sub = latestSub[org.id];
      const planName = sub?.subscription_plans?.name?.toLowerCase() ?? "";
      const planCode = sub?.subscription_plans?.code?.toLowerCase() ?? "";
      const status = (sub?.status ?? "").toLowerCase();
      const period = (sub?.period_end ?? "").toLowerCase();
      const btDisplay = businessTypeLabels[org.business_type] ?? org.business_type.toLowerCase();
      return (
        org.name.toLowerCase().includes(q) ||
        (org.slug ?? "").toLowerCase().includes(q) ||
        org.business_type.toLowerCase().includes(q) ||
        btDisplay.includes(q) ||
        org.id.toLowerCase().includes(q) ||
        planName.includes(q) ||
        planCode.includes(q) ||
        status.includes(q) ||
        period.includes(q)
      );
    });
  }, [orgs, latestSub, orgSearch, businessTypes]);

  const toggleOrgModule = async (
    orgId: string,
    key:
      | "enable_payroll"
      | "enable_efris"
      | "enable_marketplace"
      | "enable_budget"
      | "enable_treasury"
      | "enable_reconciliation"
      | "enable_agent"
      | "enable_assistant"
      | "enable_cashbook_mode"
      | "enable_boat_connect"
      | "enable_hotel_assessment"
      | "enable_manufacturing",
    nextValue: boolean
  ) => {
    setErr(null);
    const { error } = await supabase.from("organizations").update({ [key]: nextValue }).eq("id", orgId);
    if (error) {
      setErr(error.message);
      return;
    }
    setOrgs((prev) =>
      prev.map((o) =>
        o.id === orgId
          ? {
              ...o,
              [key]: nextValue,
            }
          : o
      )
    );
  };

  const toggleClearingActivation = async (org: Org, enabled: boolean) => {
    if (!(org.business_type === "sacco" || org.business_type === "vsla")) {
      setErr("Clearing activation is only supported for SACCO and VSLA organizations.");
      return;
    }

    setErr(null);
    setClearingBusyByOrgId((prev) => ({ ...prev, [org.id]: true }));
    try {
      const { data, error } = await supabase.functions.invoke("clearing-admin-org-activation", {
        body: {
          organization_id: org.id,
          enabled,
        },
      });
      if (error) throw error;
      const parsed = data as { ok?: boolean; error?: string; message?: string; data?: Partial<Org> } | null;
      if (!parsed?.ok) {
        throw new Error(parsed?.message || parsed?.error || "Failed to update clearing activation.");
      }
      const row = parsed.data;
      if (row) {
        setOrgs((prev) =>
          prev.map((o) =>
            o.id === org.id
              ? {
                  ...o,
                  clearing_enabled: row.clearing_enabled ?? o.clearing_enabled,
                  clearing_status: row.clearing_status ?? o.clearing_status,
                  clearing_org_sacco_id: row.clearing_org_sacco_id ?? o.clearing_org_sacco_id,
                  clearing_default_payer_sacco_id:
                    row.clearing_default_payer_sacco_id ?? o.clearing_default_payer_sacco_id,
                  clearing_merchant_sacco_id:
                    row.clearing_merchant_sacco_id ?? o.clearing_merchant_sacco_id,
                  clearing_synced_at: row.clearing_synced_at ?? o.clearing_synced_at,
                }
              : o
          )
        );
      } else {
        await load();
      }
    } catch (e) {
      const edgeMsg = await getEdgeInvokeErrorMessage(e);
      setErr(edgeMsg || "Failed to update clearing activation.");
    } finally {
      setClearingBusyByOrgId((prev) => ({ ...prev, [org.id]: false }));
    }
  };

  const setVslaWorkflow = async (organizationId: string, workflowVersion: VslaWorkflow) => {
    setErr(null);
    setSavingVslaWorkflow((value) => ({ ...value, [organizationId]: true }));
    const { error } = await supabase.rpc("set_vsla_workflow_version", {
      p_organization_id: organizationId,
      p_workflow_version: workflowVersion,
      p_reason: `Platform workflow selection: ${workflowVersion}`,
    });
    if (error) setErr(error.message);
    else setVslaWorkflows((value) => ({ ...value, [organizationId]: workflowVersion }));
    setSavingVslaWorkflow((value) => ({ ...value, [organizationId]: false }));
  };

  const openRenewalToken = (org: Org) => {
    const sub = latestSub[org.id];
    setRenewalOrg(org);
    setRenewalDeskStatus((sub?.status || "active").toLowerCase());
    setRenewalPlanCode(sub?.subscription_plans?.code?.trim() || "desktop-local");
    setRenewalPeriodStart(
      sub?.period_start ? String(sub.period_start).slice(0, 10) : new Date().toISOString().slice(0, 10)
    );
    setRenewalPeriodEnd(sub?.period_end ? String(sub.period_end).slice(0, 10) : "");
    setRenewalTokenValidDays(90);
    setRenewalMintedToken("");
    setRenewalCopied(false);
    setErr(null);
    setModal("renewal_token");
  };

  const mintDesktopRenewalToken = async () => {
    if (!renewalOrg) return;
    setRenewalTokenBusy(true);
    setErr(null);
    setRenewalCopied(false);
    try {
      const { data, error } = await supabase.functions.invoke("subscription-renewal-token", {
        body: {
          organization_id: renewalOrg.id,
          status: renewalDeskStatus,
          plan_code: renewalPlanCode.trim() || null,
          period_start: renewalPeriodStart.trim()
            ? `${renewalPeriodStart.trim()}T00:00:00.000Z`
            : null,
          period_end: renewalPeriodEnd.trim()
            ? `${renewalPeriodEnd.trim()}T23:59:59.999Z`
            : null,
          token_valid_days: renewalTokenValidDays,
        },
      });
      if (error) throw error;
      const parsed = data as {
        ok?: boolean;
        token?: string;
        error?: string;
        message?: string;
      } | null;
      if (!parsed?.ok || !parsed.token) {
        throw new Error(parsed?.message || parsed?.error || "Could not mint renewal token.");
      }
      setRenewalMintedToken(parsed.token);
    } catch (e) {
      const edgeMsg = await getEdgeInvokeErrorMessage(e);
      setErr(formatSubscriptionRenewalInvokeError(edgeMsg));
      setRenewalMintedToken("");
    } finally {
      setRenewalTokenBusy(false);
    }
  };

  const copyRenewalMintedToken = async () => {
    if (!renewalMintedToken.trim()) return;
    try {
      await navigator.clipboard.writeText(renewalMintedToken.trim());
      setRenewalCopied(true);
      window.setTimeout(() => setRenewalCopied(false), 2000);
    } catch {
      setErr("Clipboard copy failed. Select the token and copy manually.");
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    const { data: o } = await supabase.from("organizations").select("*").order("name");
    setOrgs((o as Org[]) || []);

    const { data: workflowRows } = await (supabase as any)
      .from("vsla_workflow_settings")
      .select("organization_id,workflow_version");
    setVslaWorkflows(Object.fromEntries(((workflowRows ?? []) as Array<{ organization_id: string; workflow_version: VslaWorkflow }>).map((row) => [row.organization_id, row.workflow_version])));

    const { data: staffRows } = await supabase.from("staff").select("organization_id");
    const counts: Record<string, number> = {};
    (staffRows || []).forEach((r: { organization_id: string | null }) => {
      if (r.organization_id) counts[r.organization_id] = (counts[r.organization_id] || 0) + 1;
    });
    setStaffCounts(counts);

    const { data: subs } = await supabase
      .from("organization_subscriptions")
      .select("*, subscription_plans(id,code,name,business_type_code)")
      .order("created_at", { ascending: false });

    const byOrg: Record<string, SubRow> = {};
    (subs as SubRow[] | null)?.forEach((s) => {
      if (!byOrg[s.organization_id]) byOrg[s.organization_id] = s;
    });
    setLatestSub(byOrg);

    const [pRes, btRes] = await Promise.all([
      supabase.from("subscription_plans").select("id,code,name,business_type_code").order("sort_order"),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any).from("business_types").select("id,code,name,is_active,sort_order,current_version,available_versions").eq("is_active", true).order("sort_order", { ascending: true }).order("name", { ascending: true }),
    ]);
    const plansData = (pRes.data as Plan[]) || [];
    setPlans(plansData);
    let btRows: BusinessTypeRow[] = [];
    if (!btRes.error && btRes.data?.length) {
      btRows = btRes.data as BusinessTypeRow[];
      setBusinessTypes(btRows);
    } else {
      // Graceful fallback if table missing: use current org values only.
      const codes = Array.from(new Set(((o as Org[]) || []).map((x) => x.business_type).filter(Boolean)));
      btRows = codes.map((code) => ({ id: code, code, name: code }));
      setBusinessTypes(btRows);
    }
    const firstBt = btRows[0]?.code || "hotel";
    const plansForFirst = plansMatchingBusinessType(plansData, firstBt);
    if (plansForFirst[0]) setNewPlanId(plansForFirst[0].id);
    else if (plansData[0]) setNewPlanId(plansData[0].id);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** When creating an org, keep the selected plan in sync with business type. */
  useEffect(() => {
    if (modal !== "add") return;
    const match = plansMatchingBusinessType(plans, newBiz);
    if (!match.length) return;
    setNewPlanId((prev) => (match.some((p) => p.id === prev) ? prev : match[0].id));
  }, [newBiz, modal, plans]);

  /** When editing subscription, changing business type limits plans to that type. */
  useEffect(() => {
    if (modal !== "sub") return;
    const match = plansMatchingBusinessType(plans, editBiz);
    if (!match.length) return;
    setSubPlanId((prev) => (match.some((p) => p.id === prev) ? prev : match[0].id));
  }, [editBiz, modal, plans]);

  const openAdd = () => {
    setErr(null);
    setNewName("");
    setNewSlug("");
    const bt = businessTypes[0]?.code || "hotel";
    setNewBiz(bt);
    setNewSalesWorkflow("both");
    const match = plansMatchingBusinessType(plans, bt);
    setNewPlanId(match[0]?.id ?? plans[0]?.id ?? "");
    setCreateFirstAdmin(true);
    setFirstAdminName("");
    setFirstAdminEmail("");
    setFirstAdminPhone("");
    setFirstAdminPassword("");
    setFirstAdminConfirmPassword("");
    setModal("add");
  };

  const saveOrg = async () => {
    if (!newName.trim()) {
      setErr("Name is required");
      return;
    }
    if (createFirstAdmin && (!firstAdminName.trim() || !firstAdminEmail.trim())) {
      setErr("First admin name and email are required.");
      return;
    }
    if (createFirstAdmin && firstAdminPassword.length < 6) {
      setErr("First admin password must be at least 6 characters.");
      return;
    }
    if (createFirstAdmin && firstAdminPassword !== firstAdminConfirmPassword) {
      setErr("First admin passwords do not match.");
      return;
    }
    setSaving(true);
    setErr(null);
    if (newChartSource === "custom" && !newChartAccounts.length) { setErr("Upload a chart of accounts before creating this organization."); setSaving(false); return; }
    const slug = newSlug.trim() || slugify(newName);
    const { data: inserted, error: e1 } = await supabase
      .from("organizations")
      .insert({
        name: newName.trim(),
        slug,
        business_type: newBiz,
        sales_workflow: newBiz === "general_business" ? newSalesWorkflow : "both",
        app_version: businessTypes.find((item) => item.code === newBiz)?.current_version || "1.1",
      })
      .select("id")
      .single();
    if (e1) {
      setErr(e1.message);
      setSaving(false);
      return;
    }
    let setupError: string | null = null;
    if (inserted?.id) {
      const chartResult = await supabase.rpc("configure_initial_chart_of_accounts", { p_organization_id: inserted.id, p_source: newChartSource, p_accounts: newChartSource === "custom" ? newChartAccounts : [] });
      setupError = chartResult.error?.message ?? null;
    }
    if (newPlanId && inserted?.id) {
      const { error: e2 } = await supabase.from("organization_subscriptions").insert({
        organization_id: inserted.id,
        plan_id: newPlanId,
        status: "trial",
        period_start: new Date().toISOString().slice(0, 10),
        period_end: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
      });
      if (e2) setErr(e2.message);
    }
    if (inserted?.id && createFirstAdmin) {
      const signupClient = createClient(
        import.meta.env.VITE_SUPABASE_URL,
        import.meta.env.VITE_SUPABASE_ANON_KEY,
        {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        }
      );
      const { data: signUpData, error: signUpErr } = await signupClient.auth.signUp({
        email: firstAdminEmail.trim(),
        password: firstAdminPassword,
        options: {
          data: {
            full_name: firstAdminName.trim(),
            role: "admin",
            phone: firstAdminPhone.trim() || "",
          },
        },
      });
      if (signUpErr) {
        setErr(`Organization created, but failed to create first admin login: ${signUpErr.message}`);
        setSaving(false);
        setModal(null);
        load();
        return;
      }
      const authUserId = signUpData.user?.id;
      if (!authUserId) {
        setErr("Organization created, but failed to create first admin login.");
        setSaving(false);
        setModal(null);
        load();
        return;
      }
      const firstAdminPayload = {
        id: authUserId,
        full_name: firstAdminName.trim(),
        email: firstAdminEmail.trim(),
        phone: firstAdminPhone.trim() || null,
        role: "admin",
        is_active: true,
        organization_id: inserted.id,
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: staffErr } = await (supabase as any).from("staff").insert(firstAdminPayload);
      if (staffErr) {
        setErr(`Organization created, but failed to create first admin: ${staffErr.message}`);
      }
    }
    if (setupError) setErr(`Organization created, but standard setup needs review: ${setupError}`);
    setSaving(false);
    setModal(null);
    load();
  };

  const openSubEdit = (org: Org) => {
    const sub = latestSub[org.id];
    const biz = org.business_type || "hotel";
    const candidates = plansMatchingBusinessType(plans, biz);
    let planId = sub?.plan_id || "";
    if (planId && !candidates.some((p) => p.id === planId)) {
      planId = candidates[0]?.id || planId;
    } else if (!planId) {
      planId = candidates[0]?.id || "";
    }
    setEditOrg(org);
    setEditOrgName(org.name);
    setEditOrgSlug(org.slug ?? "");
    setEditBiz(biz);
    setEditSalesWorkflow(org.sales_workflow || "both");
    setSubStatus(sub?.status || "active");
    setSubPlanId(planId);
    setSubStart(sub?.period_start || new Date().toISOString().slice(0, 10));
    setSubEnd(sub?.period_end || "");
    setEditEnableFixedAssets(!!org.enable_fixed_assets);
    setEditEnableInsurance(!!org.enable_insurance);
    setEditEnableAssetVerification(org.business_type === "accounting_practice" || !!org.enable_asset_verification);
    setEditSchoolReports(!!org.school_enable_reports);
    setEditSchoolFixedDeposit(!!org.school_enable_fixed_deposit);
    setEditSchoolAccounting(!!org.school_enable_accounting);
    setEditSchoolInventory(!!org.school_enable_inventory);
    setEditSchoolPurchases(!!org.school_enable_purchases);
    setEditEnableCommunications(org.enable_communications !== false);
    setEditEnableWallet(org.enable_wallet !== false);
    setEditEnablePayroll(org.enable_payroll !== false);
    setEditEnableEfris(org.enable_efris === true);
    setEditEnableConvert(org.enable_convert === true);
    setEditEnableBusinessToolkit(org.enable_business_toolkit === true);
    setEditEnableMarketplace(org.enable_marketplace === true);
    setEditEnableBudget(org.enable_budget !== false);
    setEditEnableTreasury(org.enable_treasury !== false);
    setEditEnableReconciliation(org.enable_reconciliation !== false);
    setEditEnableAgent(org.enable_agent !== false);
    setEditEnableAssistant(org.enable_assistant === true);
    setEditEnableCashbookMode(org.enable_cashbook_mode === true);
    setEditSchoolLayoutMode(org.school_layout_mode === "finance_workspace" ? "finance_workspace" : org.school_layout_mode === "standard" ? "standard" : "legacy");
    setEditEnableBoatConnect(org.enable_boat_connect !== false);
    setEditEnableReports(org.enable_reports !== false);
    setEditEnableAccounting(org.enable_accounting !== false);
    setEditEnableInventory(org.enable_inventory !== false);
    setEditEnablePurchases(org.enable_purchases !== false);
    setEditPurchasesRequirePoApproval(org.purchases_require_po_approval !== false);
    setEditPurchasesRequireBillApproval(org.purchases_require_bill_approval !== false);
    setEditHotelSmartRoomCharges(org.hotel_enable_smart_room_charges !== false);
    setEditEnableHotelAssessment(org.enable_hotel_assessment !== false);
    setEditEnableManufacturing(org.enable_manufacturing !== false);
    setEditDesktopDeviceLimit(Math.max(1, Number(org.desktop_device_limit ?? 1)));
    setEditAppVersion(org.app_version?.trim() || "1.0");
    setEditVslaWorkflow(vslaWorkflows[org.id] ?? "legacy");
    setErr(null);
    setModal("sub");
  };

  const saveSubscription = async () => {
    if (!editOrg) return;
    setSaving(true);
    setErr(null);
    if (!editOrgName.trim()) {
      setErr("Organization name is required.");
      setSaving(false);
      return;
    }
    if (!/^\d+(?:\.\d+){0,2}$/.test(editAppVersion.trim())) {
      setErr("BOAT application version must look like 1, 1.1, or 1.1.2.");
      setSaving(false);
      return;
    }
    const slugTrim = editOrgSlug.trim();
    const orgUpdate = await supabase
      .from("organizations")
      .update({
        name: editOrgName.trim(),
        ...(slugTrim ? { slug: slugify(slugTrim) } : { slug: null }),
        business_type: editBiz,
        sales_workflow: editBiz === "general_business" ? editSalesWorkflow : "both",
        enable_fixed_assets: editEnableFixedAssets,
        enable_insurance: editEnableInsurance,
        enable_asset_verification: editBiz === "accounting_practice" || editEnableAssetVerification,
        school_enable_reports: editSchoolReports,
        school_enable_fixed_deposit: editSchoolFixedDeposit,
        school_enable_accounting: editSchoolAccounting,
        school_enable_inventory: editSchoolInventory,
        school_enable_purchases: editSchoolPurchases,
        enable_communications: editEnableCommunications,
        enable_wallet: editEnableWallet,
        enable_payroll: editEnablePayroll,
        enable_efris: editEnableEfris,
        enable_convert: editEnableConvert,
        enable_business_toolkit: editEnableBusinessToolkit,
        enable_marketplace: editEnableMarketplace,
        enable_budget: editEnableBudget,
        enable_treasury: editEnableTreasury,
        enable_reconciliation: editEnableReconciliation,
        enable_agent: editEnableAgent,
        enable_assistant: editEnableAssistant,
        enable_cashbook_mode: editEnableCashbookMode,
        school_layout_mode: editBiz === "school" ? editSchoolLayoutMode : "legacy",
        enable_boat_connect: editEnableBoatConnect,
        enable_hotel_assessment: editEnableHotelAssessment,
        enable_manufacturing: editEnableManufacturing,
        enable_reports: editEnableReports,
        enable_accounting: editEnableAccounting,
        enable_inventory: editEnableInventory,
        enable_purchases: editEnablePurchases,
        purchases_require_po_approval: editPurchasesRequirePoApproval,
        purchases_require_bill_approval: editPurchasesRequireBillApproval,
        hotel_enable_smart_room_charges: editHotelSmartRoomCharges,
        desktop_device_limit: Math.max(1, Math.floor(editDesktopDeviceLimit || 1)),
        app_version: editAppVersion.trim(),
      })
      .eq("id", editOrg.id);
    if (orgUpdate.error) {
      setSaving(false);
      setErr(orgUpdate.error.message);
      return;
    }
    if (editBiz === "vsla" && editVslaWorkflow !== (vslaWorkflows[editOrg.id] ?? "legacy")) {
      const { error: workflowError } = await supabase.rpc("set_vsla_workflow_version", {
        p_organization_id: editOrg.id,
        p_workflow_version: editVslaWorkflow,
        p_reason: `Platform subscription workflow selection: ${editVslaWorkflow}`,
      });
      if (workflowError) {
        setSaving(false);
        setErr(`Organization settings were saved, but the VSLA workflow was not changed: ${workflowError.message}`);
        return;
      }
      setVslaWorkflows((value) => ({ ...value, [editOrg.id]: editVslaWorkflow }));
    }
    const setupError = await ensureStandardSetup(editOrg.id, editBiz);

    const sub = latestSub[editOrg.id];
    let error: { message: string } | null = null;
    if (sub) {
      if (!subPlanId) {
        setSaving(false);
        setModal(null);
        load();
        return;
      }
      const res = await supabase
        .from("organization_subscriptions")
        .update({
          plan_id: subPlanId,
          status: subStatus,
          period_start: subStart,
          period_end: subEnd || null,
        })
        .eq("id", sub.id);
      error = res.error;
    } else if (subPlanId) {
      const res = await supabase.from("organization_subscriptions").insert({
        organization_id: editOrg.id,
        plan_id: subPlanId,
        status: subStatus,
        period_start: subStart,
        period_end: subEnd || null,
      });
      error = res.error;
    }
    setSaving(false);
    if (error) setErr(error.message);
    else if (setupError) setErr(`Organization saved, but standard setup needs review: ${setupError}`);
    else {
      setModal(null);
      load();
    }
  };

  const openCopyTemplate = (org: Org) => {
    setErr(null);
    setCopySourceOrg(org);
    setCopyName(`${org.name} (copy)`);
    setCopySlug(`${(org.slug || slugify(org.name)).slice(0, 60)}-copy`);
    setModal("copy");
  };

  const runCopyTemplate = async () => {
    if (!copySourceOrg) return;
    if (!copyName.trim() || !copySlug.trim()) {
      setErr("New organization name and slug are required.");
      return;
    }
    setSaving(true);
    setErr(null);
    const { data: newOrganizationId, error } = await supabase.rpc("copy_organization_template", {
      p_source_organization_id: copySourceOrg.id,
      p_new_name: copyName.trim(),
      p_new_slug: slugify(copySlug.trim()),
    });
    setSaving(false);
    if (error) {
      setErr(error.message);
      return;
    }
    // The legacy template RPC predates BOAT Convert; keep this entitlement consistent
    // with the copied organization without broadening the RPC's write surface.
    if (typeof newOrganizationId === "string") {
      const { error: entitlementError } = await supabase
        .from("organizations")
        .update({ enable_convert: copySourceOrg.enable_convert === true })
        .eq("id", newOrganizationId);
      if (entitlementError) {
        setErr(`Organization copied, but BOAT Convert entitlement needs review: ${entitlementError.message}`);
        setSaving(false);
        return;
      }
    }
    setModal(null);
    setCopySourceOrg(null);
    load();
  };

  if (loading) {
    return <div className="p-8 text-slate-600">Loading organizations…</div>;
  }

  return (
    <div className="p-6 lg:p-8 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold text-slate-900">Organizations</h1>
          <PageNotes ariaLabel="Organizations help">
            <p>Tenants, staff count, and subscription status.</p>
          </PageNotes>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800"
        >
          <Plus className="w-4 h-4" />
          Add organization
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <label className="relative flex flex-1 min-w-[min(100%,280px)] max-w-xl">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" aria-hidden />
          <input
            type="search"
            value={orgSearch}
            onChange={(e) => setOrgSearch(e.target.value)}
            placeholder="Search name, slug, type, plan, status…"
            className="w-full border border-slate-300 rounded-lg pl-10 pr-10 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
            autoComplete="off"
            aria-label="Search organizations"
          />
          {orgSearch.trim() ? (
            <button
              type="button"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100"
              aria-label="Clear search"
              onClick={() => setOrgSearch("")}
            >
              <X className="w-4 h-4" aria-hidden />
            </button>
          ) : null}
        </label>
        {orgSearch.trim() ? (
          <>
            <span className="text-sm text-slate-600 tabular-nums">
              {filteredOrgs.length} of {orgs.length}
            </span>
            <button
              type="button"
              onClick={() => setOrgSearch("")}
              className="text-sm text-slate-600 hover:text-slate-900 underline-offset-2 hover:underline"
            >
              Clear
            </button>
          </>
        ) : null}
      </div>

      {err ? (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {err}
        </div>
      ) : null}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="text-left p-3 font-semibold text-slate-700">Name</th>
                <th className="text-left p-3 font-semibold text-slate-700">Business type</th>
                <th className="text-left p-3 font-semibold text-slate-700">BOAT version</th>
                <th className="text-left p-3 font-semibold text-slate-700">Staff</th>
                <th className="text-left p-3 font-semibold text-slate-700">Payroll</th>
                <th className="text-left p-3 font-semibold text-slate-700">EFRIS</th>
                <th className="text-left p-3 font-semibold text-slate-700">Marketplace</th>
                <th className="text-left p-3 font-semibold text-slate-700">Cashbook mode</th>
                <th className="text-left p-3 font-semibold text-slate-700">Assistant</th>
                <th className="text-left p-3 font-semibold text-slate-700">Treasury</th>
                <th className="text-left p-3 font-semibold text-slate-700">Budget</th>
                <th className="text-left p-3 font-semibold text-slate-700">BOAT Connect</th>
                <th className="text-left p-3 font-semibold text-slate-700">Agent Hub</th>
                <th className="text-left p-3 font-semibold text-slate-700">Assessment</th>
                <th className="text-left p-3 font-semibold text-slate-700">Manufacturing</th>
                <th className="text-left p-3 font-semibold text-slate-700">Clearing</th>
                <th className="text-left p-3 font-semibold text-slate-700">VSLA workflow</th>
                <th className="text-left p-3 font-semibold text-slate-700">Plan</th>
                <th className="text-left p-3 font-semibold text-slate-700">Status</th>
                <th className="text-left p-3 font-semibold text-slate-700">Period end</th>
                <th className="p-3 w-28"></th>
              </tr>
            </thead>
            <tbody>
              {filteredOrgs.length === 0 ? (
                <tr>
                  <td colSpan={21} className="p-8 text-center text-slate-600 text-sm">
                    {orgSearch.trim()
                      ? "No organizations match your search."
                      : "No organizations yet."}
                  </td>
                </tr>
              ) : null}
              {filteredOrgs.map((org) => {
                const sub = latestSub[org.id];
                return (
                  <tr key={org.id} className="border-b border-slate-100 hover:bg-slate-50/80">
                    <td className="p-3 font-medium text-slate-900">{org.name}</td>
                    <td className="p-3 text-slate-600 capitalize">{org.business_type}</td>
                    <td className="p-3 font-mono text-xs">v{org.app_version?.trim() || "1.0"}</td>
                    <td className="p-3 text-slate-600">{staffCounts[org.id] ?? 0}</td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_payroll === false
                              ? "bg-red-100 text-red-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {org.enable_payroll === false ? "Off" : "On"}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleOrgModule(org.id, "enable_payroll", !(org.enable_payroll !== false))}
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_payroll === false ? "Turn On" : "Turn Off"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_efris === true
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-red-100 text-red-800"
                          }`}
                        >
                          {org.enable_efris === true ? "On" : "Off"}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleOrgModule(org.id, "enable_efris", org.enable_efris !== true)}
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_efris === true ? "Turn Off" : "Turn On"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_marketplace === true
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-red-100 text-red-800"
                          }`}
                        >
                          {org.enable_marketplace === true ? "On" : "Off"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            toggleOrgModule(org.id, "enable_marketplace", org.enable_marketplace !== true)
                          }
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_marketplace === true ? "Turn Off" : "Turn On"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${org.enable_cashbook_mode === true ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
                          {org.enable_cashbook_mode === true ? "On" : "Off"}
                        </span>
                        <button type="button" onClick={() => toggleOrgModule(org.id, "enable_cashbook_mode", org.enable_cashbook_mode !== true)} className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50">
                          {org.enable_cashbook_mode === true ? "Turn Off" : "Turn On"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${org.enable_assistant === true ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
                          {org.enable_assistant === true ? "On" : "Off"}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleOrgModule(org.id, "enable_assistant", org.enable_assistant !== true)}
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_assistant === true ? "Turn Off" : "Turn On"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_treasury === false
                              ? "bg-red-100 text-red-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {org.enable_treasury === false ? "Off" : "On"}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleOrgModule(org.id, "enable_treasury", !(org.enable_treasury !== false))}
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_treasury === false ? "Turn On" : "Turn Off"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_budget === false
                              ? "bg-red-100 text-red-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {org.enable_budget === false ? "Off" : "On"}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleOrgModule(org.id, "enable_budget", !(org.enable_budget !== false))}
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_budget === false ? "Turn On" : "Turn Off"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_boat_connect === false
                              ? "bg-red-100 text-red-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {org.enable_boat_connect === false ? "Off" : "On"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            toggleOrgModule(org.id, "enable_boat_connect", !(org.enable_boat_connect !== false))
                          }
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_boat_connect === false ? "Turn On" : "Turn Off"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_agent === false ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {org.enable_agent === false ? "Off" : "On"}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleOrgModule(org.id, "enable_agent", !(org.enable_agent !== false))}
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_agent === false ? "Turn On" : "Turn Off"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_hotel_assessment === false
                              ? "bg-red-100 text-red-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {org.enable_hotel_assessment === false ? "Off" : "On"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            toggleOrgModule(
                              org.id,
                              "enable_hotel_assessment",
                              !(org.enable_hotel_assessment !== false)
                            )
                          }
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_hotel_assessment === false ? "Turn On" : "Turn Off"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                            org.enable_manufacturing === false
                              ? "bg-red-100 text-red-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {org.enable_manufacturing === false ? "Off" : "On"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            toggleOrgModule(
                              org.id,
                              "enable_manufacturing",
                              !(org.enable_manufacturing !== false)
                            )
                          }
                          className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
                        >
                          {org.enable_manufacturing === false ? "Turn On" : "Turn Off"}
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      {org.business_type === "sacco" || org.business_type === "vsla" ? (
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                              org.clearing_enabled && org.clearing_status === "active"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-red-100 text-red-800"
                            }`}
                          >
                            {org.clearing_enabled && org.clearing_status === "active" ? "Active" : "Inactive"}
                          </span>
                          <button
                            type="button"
                            disabled={!!clearingBusyByOrgId[org.id]}
                            onClick={() =>
                              void toggleClearingActivation(org, !(org.clearing_enabled && org.clearing_status === "active"))
                            }
                            className="text-xs px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {clearingBusyByOrgId[org.id]
                              ? "Saving…"
                              : org.clearing_enabled && org.clearing_status === "active"
                                ? "Deactivate"
                                : "Activate"}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">N/A</span>
                      )}
                    </td>
                    <td className="p-3">
                      {org.business_type === "vsla" ? (
                        <select
                          aria-label={`VSLA workflow for ${org.name}`}
                          value={vslaWorkflows[org.id] ?? "legacy"}
                          disabled={!!savingVslaWorkflow[org.id]}
                          onChange={(event) => void setVslaWorkflow(org.id, event.target.value as VslaWorkflow)}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-50"
                        >
                          <option value="legacy">Legacy</option>
                          <option value="v1_2">v1.2 controlled</option>
                        </select>
                      ) : <span className="text-xs text-slate-400">N/A</span>}
                    </td>
                    <td className="p-3 text-slate-600">
                      {sub?.subscription_plans?.name ?? "—"}
                    </td>
                    <td className="p-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                          sub?.status === "active"
                            ? "bg-emerald-100 text-emerald-800"
                            : sub?.status === "trial"
                              ? "bg-blue-100 text-blue-800"
                              : sub?.status === "past_due"
                                ? "bg-red-100 text-red-800"
                                : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {sub?.status ?? "none"}
                      </span>
                    </td>
                    <td className="p-3 text-slate-600">
                      {sub?.period_end ?? "—"}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openSubEdit(org)}
                          className="p-2 text-slate-600 hover:bg-slate-200 rounded-lg"
                          title="Edit name, subscription, and flags"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openRenewalToken(org)}
                          className="p-2 text-slate-600 hover:bg-slate-200 rounded-lg"
                          title="Mint desktop subscription renewal JWT (paste in Admin → Subscription renewal)"
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openCopyTemplate(org)}
                          className="p-2 text-slate-600 hover:bg-slate-200 rounded-lg"
                          title="Duplicate settings and chart of accounts only (no transactions or staff)"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {modal === "add" && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto overscroll-contain">
          <div
            role="dialog"
            aria-labelledby="org-add-title"
            className="bg-white rounded-xl max-w-md w-full max-h-[90vh] shadow-xl flex flex-col my-auto"
          >
            <div className="px-6 pt-6 pb-2 shrink-0 border-b border-slate-100">
              <h2 id="org-add-title" className="text-lg font-bold text-slate-900">
                New organization
              </h2>
            </div>
            <div className="px-6 py-4 overflow-y-auto overflow-x-hidden overscroll-contain max-h-[calc(90vh_-_10rem)] min-h-0">
            {err && <p className="text-red-600 text-sm mb-3">{err}</p>}
            <label className="block text-sm font-medium text-slate-700 mb-1">Name</label>
            <input
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <label className="block text-sm font-medium text-slate-700 mb-1">Slug (optional)</label>
            <input
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={newSlug}
              onChange={(e) => setNewSlug(e.target.value)}
              placeholder="auto from name"
            />
            <label className="block text-sm font-medium text-slate-700 mb-1">Business type</label>
            <select
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={newBiz}
              onChange={(e) => setNewBiz(e.target.value)}
            >
              {businessTypes.map((b) => (
                <option key={b.id} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
            <ChartSetupChoice source={newChartSource} onSourceChange={setNewChartSource} accounts={newChartAccounts} onAccountsChange={setNewChartAccounts} disabled={saving} />
            {newBiz === "general_business" && (
              <>
                <label className="block text-sm font-medium text-slate-700 mb-1">Sales workflow</label>
                <select
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
                  value={newSalesWorkflow}
                  onChange={(e) => setNewSalesWorkflow(e.target.value as "invoice" | "quick_sale" | "both")}
                >
                  <option value="invoice">Invoice-based sales</option>
                  <option value="quick_sale">Quick Sale (POS)</option>
                  <option value="both">Both invoicing and Quick Sale</option>
                </select>
              </>
            )}
            <label className="block text-sm font-medium text-slate-700 mb-1">Initial plan</label>
            <select
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-4"
              value={newPlanId}
              onChange={(e) => setNewPlanId(e.target.value)}
            >
              {plansMatchingBusinessType(plans, newBiz).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
            {plansMatchingBusinessType(plans, newBiz).length === 0 && (
              <p className="text-amber-700 text-xs mb-4">
                No subscription plans for this business type. Add plans under Subscription plans (superuser).
              </p>
            )}

            <div className="border border-slate-200 rounded-lg p-3 mb-4">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 mb-3">
                <input
                  type="checkbox"
                  checked={createFirstAdmin}
                  onChange={(e) => setCreateFirstAdmin(e.target.checked)}
                />
                Create first admin for this organization
              </label>
              {createFirstAdmin && (
                <div className="space-y-3">
                  <input
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    placeholder="First admin full name"
                    value={firstAdminName}
                    onChange={(e) => setFirstAdminName(e.target.value)}
                  />
                  <input
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    placeholder="First admin email"
                    value={firstAdminEmail}
                    onChange={(e) => setFirstAdminEmail(e.target.value)}
                  />
                  <input
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    placeholder="First admin phone (optional)"
                    value={firstAdminPhone}
                    onChange={(e) => setFirstAdminPhone(e.target.value)}
                  />
                  <input
                    type="password"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    placeholder="First admin password (min 6 chars)"
                    value={firstAdminPassword}
                    onChange={(e) => setFirstAdminPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                  <input
                    type="password"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    placeholder="Confirm first admin password"
                    value={firstAdminConfirmPassword}
                    onChange={(e) => setFirstAdminConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                  <p className="text-xs text-slate-500">
                    This creates both the login account and the initial staff admin record linked to the new organization.
                  </p>
                </div>
              )}
            </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex gap-2 justify-end shrink-0 bg-slate-50/80">
              <button
                type="button"
                className="px-4 py-2 text-slate-700 hover:bg-slate-100 rounded-lg"
                onClick={() => setModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                className="px-4 py-2 bg-brand-800 text-white rounded-lg disabled:opacity-50"
                onClick={saveOrg}
              >
                {saving ? "Saving…" : "Create"}
              </button>
            </div>
          </div>
        </div>
      )}

      {modal === "sub" && editOrg && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto overscroll-contain">
          <div
            role="dialog"
            aria-labelledby="org-sub-title"
            className="bg-white rounded-xl max-w-md w-full max-h-[90vh] shadow-xl flex flex-col my-auto"
          >
            <div className="px-6 pt-6 pb-2 shrink-0 border-b border-slate-100">
              <h2 id="org-sub-title" className="text-lg font-bold text-slate-900">
                Subscription
              </h2>
              <p className="text-sm text-slate-500 mt-1">{editOrg.name}</p>
            </div>
            <div className="px-6 py-4 overflow-y-auto overflow-x-hidden overscroll-contain max-h-[calc(90vh_-_10rem)] min-h-0">
            {err && <p className="text-red-600 text-sm mb-3">{err}</p>}
            <label className="block text-sm font-medium text-slate-700 mb-1">Organization name</label>
            <input
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={editOrgName}
              onChange={(e) => setEditOrgName(e.target.value)}
            />
            <label className="block text-sm font-medium text-slate-700 mb-1">Slug (optional, unique)</label>
            <input
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={editOrgSlug}
              onChange={(e) => setEditOrgSlug(e.target.value)}
              placeholder="url-safe identifier"
            />
            <label className="block text-sm font-medium text-slate-700 mb-1">Business type</label>
            <select
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={editBiz}
              onChange={(e) => setEditBiz(e.target.value)}
            >
              {businessTypes.map((b) => (
                <option key={b.id} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
            {editBiz === "general_business" && (
              <>
                <label className="block text-sm font-medium text-slate-700 mb-1">Sales workflow</label>
                <select
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
                  value={editSalesWorkflow}
                  onChange={(e) => setEditSalesWorkflow(e.target.value as "invoice" | "quick_sale" | "both")}
                >
                  <option value="invoice">Invoice-based sales</option>
                  <option value="quick_sale">Quick Sale (POS)</option>
                  <option value="both">Both invoicing and Quick Sale</option>
                </select>
              </>
            )}
            <label className="block text-sm font-medium text-slate-700 mb-1">Plan</label>
            <select
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={subPlanId}
              onChange={(e) => setSubPlanId(e.target.value)}
            >
              {plansMatchingBusinessType(plans, editBiz).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
            <label className="block text-sm font-medium text-slate-700 mb-1">Desktop device seats</label>
            <input
              type="number"
              min={1}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={editDesktopDeviceLimit}
              onChange={(e) => setEditDesktopDeviceLimit(Math.max(1, Number(e.target.value || 1)))}
            />
            <label className="block text-sm font-medium text-slate-700 mb-1">BOAT application release</label>
            <select
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-1"
              value={editAppVersion}
              onChange={(e) => setEditAppVersion(e.target.value)}
            >
              {Array.from(
                new Set([
                  "1.0",
                  ...(businessTypes.find((item) => item.code === editBiz)?.available_versions || []),
                  businessTypes.find((item) => item.code === editBiz)?.current_version || "1.1",
                  editAppVersion,
                ])
              )
                .filter(Boolean)
                .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
                .map((version) => (
                  <option key={version} value={version}>
                    Version {version}
                    {version === businessTypes.find((item) => item.code === editBiz)?.current_version
                      ? " (current)"
                      : ""}
                  </option>
                ))}
            </select>
            <p className="text-xs text-slate-500 mb-3">
              Current {businessTypes.find((item) => item.code === editBiz)?.name || editBiz} release: v
              {businessTypes.find((item) => item.code === editBiz)?.current_version || "1.1"}. This upgrades only this organization.
            </p>
            {editBiz === "vsla" && (
              <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                <label className="block text-sm font-semibold text-indigo-950 mb-1">VSLA financial workflow</label>
                <select
                  className="w-full border border-indigo-300 bg-white rounded-lg px-3 py-2"
                  value={editVslaWorkflow}
                  onChange={(e) => setEditVslaWorkflow(e.target.value as VslaWorkflow)}
                >
                  <option value="legacy">Legacy v1.0 / v1.1 workflow</option>
                  <option value="v1_2">v1.2 controlled workflow</option>
                </select>
                <p className="mt-2 text-xs text-indigo-900">
                  Select v1.2 to enable the controlled VSLA meeting, ledger, approvals, and BOAT Pay workflow. This is separate from the BOAT application release above.
                </p>
              </div>
            )}
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 mb-4 cursor-pointer">
              <input
                type="checkbox"
                checked={editEnableFixedAssets}
                onChange={(e) => setEditEnableFixedAssets(e.target.checked)}
              />
              Enable fixed assets module (standalone register, depreciation, GL)
            </label>
            <label className="flex items-start gap-2 text-sm text-slate-700 mb-4 cursor-pointer">
              <input type="checkbox" className="mt-0.5" checked={editEnableInsurance} onChange={(e) => setEditEnableInsurance(e.target.checked)} />
              <span><strong>Enable Insurance services</strong><span className="block text-xs text-slate-500">For licensed agents and brokers. Adds quotations, policies, renewals, claims and commissions without changing this organization’s primary business type.</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm text-slate-700 mb-4 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={editBiz === "accounting_practice" || editEnableAssetVerification}
                disabled={editBiz === "accounting_practice"}
                onChange={(e) => setEditEnableAssetVerification(e.target.checked)}
              />
              <span>
                Enable asset verification
                {editBiz === "accounting_practice" && (
                  <span className="block text-xs text-slate-500">Included automatically for accounting practices.</span>
                )}
              </span>
            </label>
            {(editBiz === "hotel" || editBiz === "mixed") && (
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 mb-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editHotelSmartRoomCharges}
                  onChange={(e) => setEditHotelSmartRoomCharges(e.target.checked)}
                />
                Hotel — automated room charges (first night at check-in + Run Daily Charges / scheduled night audit).
                When off, property staff post room revenue only via Billing → Add Charge.
              </label>
            )}
            {editBiz === "school" && <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 p-3"><label className="block text-xs font-semibold uppercase tracking-wide text-indigo-800">School module layout</label><select value={editSchoolLayoutMode} onChange={(e) => setEditSchoolLayoutMode(e.target.value as "legacy" | "standard" | "finance_workspace")} className="mt-2 w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm"><option value="legacy">Legacy mode — first BOAT school layout</option><option value="standard">Standard mode — workflow-based school layout</option><option value="finance_workspace">School Finance Workspace — streamlined school finance layout</option></select><p className="mt-1 text-xs text-indigo-700">Only the platform Super Admin can change this organization setting.</p></div>}
            {(editBiz === "hotel" || editBiz === "mixed") && (
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 mb-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableHotelAssessment}
                  onChange={(e) => setEditEnableHotelAssessment(e.target.checked)}
                />
                Hotel / mixed — Assessment & onboarding (prospect tooling and reports)
              </label>
            )}
            <div className="border border-slate-200 rounded-lg p-3 mb-4 space-y-2 bg-slate-50/80">
              <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">Core Modules (all org types)</p>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableAssistant}
                  onChange={(e) => setEditEnableAssistant(e.target.checked)}
                />
                BOAT Assistant (optional; users remain in control)
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input type="checkbox" checked={editEnableCashbookMode} onChange={(e) => setEditEnableCashbookMode(e.target.checked)} />
                General Business Cashbook mode
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnablePayroll}
                  onChange={(e) => setEditEnablePayroll(e.target.checked)}
                />
                Enable Payroll module
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableEfris}
                  onChange={(e) => setEditEnableEfris(e.target.checked)}
                />
                Enable EFRIS fiscalisation module
              </label>
              <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={editEnableConvert} onChange={(e) => setEditEnableConvert(e.target.checked)} />
                <span><strong>Enable BOAT Convert</strong><span className="block text-xs text-slate-500">Allows this organization to use document conversion. Desktop files stay local; online files are processed only when a user starts a conversion.</span></span>
              </label>
              <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={editEnableBusinessToolkit} onChange={(e) => setEditEnableBusinessToolkit(e.target.checked)} />
                <span><strong>Enable Business Toolkit</strong><span className="block text-xs text-slate-500">Allows this organization to open BOAT Toolkit workspaces. Individual underlying modules and approval controls remain enforced.</span></span>
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableMarketplace}
                  onChange={(e) => setEditEnableMarketplace(e.target.checked)}
                />
                Enable BOAT Market (buyer catalogue and merchant sales)
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableBudget}
                  onChange={(e) => setEditEnableBudget(e.target.checked)}
                />
                Enable Budget module
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableTreasury}
                  onChange={(e) => setEditEnableTreasury(e.target.checked)}
                />
                Enable Treasury module
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableReconciliation}
                  onChange={(e) => setEditEnableReconciliation(e.target.checked)}
                />
                Enable Cash & Float Reconciliation module
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableReports}
                  onChange={(e) => setEditEnableReports(e.target.checked)}
                />
                Enable Reports module
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableAccounting}
                  onChange={(e) => setEditEnableAccounting(e.target.checked)}
                />
                Enable Accounting module
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableInventory}
                  onChange={(e) => setEditEnableInventory(e.target.checked)}
                />
                Enable Inventory module
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnablePurchases}
                  onChange={(e) => setEditEnablePurchases(e.target.checked)}
                />
                Enable Purchases module
              </label>
              <div className="pl-6 space-y-2 border-l-2 border-slate-200 ml-1 py-1">
                <p className="text-xs font-medium text-slate-600">Purchase order → GRN/bill workflow</p>
                <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={editPurchasesRequirePoApproval}
                    onChange={(e) => setEditPurchasesRequirePoApproval(e.target.checked)}
                  />
                  <span>Require PO approval before convert to GRN/bill</span>
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={editPurchasesRequireBillApproval}
                    onChange={(e) => setEditPurchasesRequireBillApproval(e.target.checked)}
                  />
                  <span>Require GRN/bill approval after convert from PO</span>
                </label>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableManufacturing}
                  onChange={(e) => setEditEnableManufacturing(e.target.checked)}
                />
                Enable Manufacturing module (including Process Stock in General Business and Cashbook mode)
              </label>
            </div>
            <div className="border border-slate-200 rounded-lg p-3 mb-4 space-y-2 bg-slate-50/80">
              <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">Other Modules (all org types)</p>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableCommunications}
                  onChange={(e) => setEditEnableCommunications(e.target.checked)}
                />
                Communications (SMS / WhatsApp hub)
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableWallet}
                  onChange={(e) => setEditEnableWallet(e.target.checked)}
                />
                Wallet
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableAgent}
                  onChange={(e) => setEditEnableAgent(e.target.checked)}
                />
                Agent Hub
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editEnableBoatConnect}
                  onChange={(e) => setEditEnableBoatConnect(e.target.checked)}
                />
                BOAT Connect
              </label>
            </div>
            {editBiz === "school" && (
              <div className="border border-slate-200 rounded-lg p-3 mb-4 space-y-2 bg-slate-50/80">
                <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                  School — BOAT modules
                </p>
                <p className="text-xs text-slate-500 mb-2">
                  Turn linked areas on or off for this school. Core billing and fee tables are always available.
                </p>
                <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editSchoolReports}
                    onChange={(e) => setEditSchoolReports(e.target.checked)}
                  />
                  Reports
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editSchoolFixedDeposit}
                    onChange={(e) => setEditSchoolFixedDeposit(e.target.checked)}
                  />
                  Fixed deposits
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editSchoolAccounting}
                    onChange={(e) => setEditSchoolAccounting(e.target.checked)}
                  />
                  Accounting
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editSchoolInventory}
                    onChange={(e) => setEditSchoolInventory(e.target.checked)}
                  />
                  Inventory
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editSchoolPurchases}
                    onChange={(e) => setEditSchoolPurchases(e.target.checked)}
                  />
                  Purchases
                </label>
              </div>
            )}
            {plansMatchingBusinessType(plans, editBiz).length === 0 && (
              <p className="text-amber-700 text-xs mb-3">
                No plans for this business type. Create plans under Subscription plans.
              </p>
            )}
            <label className="block text-sm font-medium text-slate-700 mb-1">Status</label>
            <select
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={subStatus}
              onChange={(e) => setSubStatus(e.target.value)}
            >
              <option value="trial">trial</option>
              <option value="active">active</option>
              <option value="past_due">past_due</option>
              <option value="cancelled">cancelled</option>
              <option value="expired">expired</option>
            </select>
            <label className="block text-sm font-medium text-slate-700 mb-1">Period start</label>
            <input
              type="date"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
              value={subStart}
              onChange={(e) => setSubStart(e.target.value)}
            />
            <label className="block text-sm font-medium text-slate-700 mb-1">Period end</label>
            <input
              type="date"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-4"
              value={subEnd}
              onChange={(e) => setSubEnd(e.target.value)}
            />
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex gap-2 justify-end shrink-0 bg-slate-50/80">
              <button
                type="button"
                className="px-4 py-2 text-slate-700 hover:bg-slate-100 rounded-lg"
                onClick={() => setModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                className="px-4 py-2 bg-brand-800 text-white rounded-lg disabled:opacity-50"
                onClick={saveSubscription}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {modal === "renewal_token" && renewalOrg && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto overscroll-contain">
          <div
            role="dialog"
            aria-labelledby="org-renewal-token-title"
            className="bg-white rounded-xl max-w-lg w-full max-h-[90vh] shadow-xl flex flex-col my-auto"
          >
            <div className="px-6 pt-6 pb-2 shrink-0 border-b border-slate-100">
              <h2 id="org-renewal-token-title" className="text-lg font-bold text-slate-900">
                Desktop renewal token
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                {renewalOrg.name} — send the JWT to the customer. They paste it under Admin → Subscription renewal on
                the desktop build (same org ID, public key must match this project).
              </p>
              <p className="text-xs text-slate-400 mt-2 font-mono break-all">Org ID: {renewalOrg.id}</p>
            </div>
            <div className="px-6 py-4 overflow-y-auto overflow-x-hidden overscroll-contain max-h-[calc(90vh_-_10rem)] min-h-0">
              {err && <p className="text-red-600 text-sm mb-3">{err}</p>}
              <label className="block text-sm font-medium text-slate-700 mb-1">Subscription status (in token)</label>
              <select
                className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
                value={renewalDeskStatus}
                onChange={(e) => setRenewalDeskStatus(e.target.value)}
              >
                <option value="trial">trial</option>
                <option value="active">active</option>
                <option value="past_due">past_due</option>
                <option value="cancelled">cancelled</option>
                <option value="expired">expired</option>
                <option value="none">none</option>
              </select>
              <label className="block text-sm font-medium text-slate-700 mb-1">Plan code (in token)</label>
              <input
                className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3 font-mono text-sm"
                value={renewalPlanCode}
                onChange={(e) => setRenewalPlanCode(e.target.value)}
                placeholder="e.g. desktop-local"
              />
              <label className="block text-sm font-medium text-slate-700 mb-1">Period start (optional)</label>
              <input
                type="date"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
                value={renewalPeriodStart}
                onChange={(e) => setRenewalPeriodStart(e.target.value)}
              />
              <label className="block text-sm font-medium text-slate-700 mb-1">Period end (optional)</label>
              <input
                type="date"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
                value={renewalPeriodEnd}
                onChange={(e) => setRenewalPeriodEnd(e.target.value)}
              />
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Token may be pasted for (days)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
                value={renewalTokenValidDays}
                onChange={(e) => setRenewalTokenValidDays(Math.max(1, Math.min(365, Number(e.target.value) || 90)))}
              />
              <button
                type="button"
                disabled={renewalTokenBusy}
                className="w-full px-4 py-2 bg-brand-800 text-white rounded-lg disabled:opacity-50 mb-4"
                onClick={() => void mintDesktopRenewalToken()}
              >
                {renewalTokenBusy ? "Generating…" : "Generate token"}
              </button>
              {renewalMintedToken ? (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">JWT</label>
                  <textarea
                    readOnly
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono min-h-[120px] mb-2"
                    value={renewalMintedToken}
                  />
                  <button
                    type="button"
                    className="px-4 py-2 border border-slate-300 rounded-lg text-slate-800 hover:bg-slate-50"
                    onClick={() => void copyRenewalMintedToken()}
                  >
                    {renewalCopied ? "Copied" : "Copy to clipboard"}
                  </button>
                </div>
              ) : null}
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex gap-2 justify-end shrink-0 bg-slate-50/80">
              <button
                type="button"
                className="px-4 py-2 text-slate-700 hover:bg-slate-100 rounded-lg"
                onClick={() => {
                  setModal(null);
                  setRenewalOrg(null);
                  setRenewalMintedToken("");
                  setRenewalCopied(false);
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {modal === "copy" && copySourceOrg && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto overscroll-contain">
          <div
            role="dialog"
            aria-labelledby="org-copy-title"
            className="bg-white rounded-xl max-w-md w-full max-h-[90vh] shadow-xl flex flex-col my-auto"
          >
            <div className="px-6 pt-6 pb-2 shrink-0 border-b border-slate-100">
              <h2 id="org-copy-title" className="text-lg font-bold text-slate-900">
                Duplicate organization template
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Creates a new tenant with the same feature flags, latest subscription row, chart of accounts, journal
                defaults, role types, and payroll org settings. Does not copy staff, customers, invoices, inventory, or
                other transactional data.
              </p>
              <p className="text-sm text-slate-600 mt-2 font-medium">From: {copySourceOrg.name}</p>
            </div>
            <div className="px-6 py-4 overflow-y-auto overflow-x-hidden overscroll-contain max-h-[calc(90vh_-_10rem)] min-h-0">
              {err && <p className="text-red-600 text-sm mb-3">{err}</p>}
              <label className="block text-sm font-medium text-slate-700 mb-1">New organization name</label>
              <input
                className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
                value={copyName}
                onChange={(e) => setCopyName(e.target.value)}
              />
              <label className="block text-sm font-medium text-slate-700 mb-1">New slug (unique)</label>
              <input
                className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-3"
                value={copySlug}
                onChange={(e) => setCopySlug(e.target.value)}
                placeholder="e.g. acme-shop-2"
              />
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex gap-2 justify-end shrink-0 bg-slate-50/80">
              <button
                type="button"
                className="px-4 py-2 text-slate-700 hover:bg-slate-100 rounded-lg"
                onClick={() => {
                  setModal(null);
                  setCopySourceOrg(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                className="px-4 py-2 bg-brand-800 text-white rounded-lg disabled:opacity-50"
                onClick={() => void runCopyTemplate()}
              >
                {saving ? "Duplicating…" : "Create copy"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

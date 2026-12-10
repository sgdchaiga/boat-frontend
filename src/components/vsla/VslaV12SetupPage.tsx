import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import { getVslaOfflineDeviceId } from "@/lib/vslaOfflineQueue";

export function VslaV12SetupPage({ readOnly = false }: { readOnly?: boolean }) {
  const { user } = useAuth();
  const deviceId = getVslaOfflineDeviceId();
  const [share, setShare] = useState("2000");
  const [max, setMax] = useState("5");
  const [rate, setRate] = useState("10");
  const [term, setTerm] = useState("4");
  const [interestMethod, setInterestMethod] = useState<"flat" | "declining">("flat");
  const [extraInterestMonths, setExtraInterestMonths] = useState("0");
  const [extraInterestRate, setExtraInterestRate] = useState("0");
  const [variance, setVariance] = useState("0");
  const [schedule, setSchedule] = useState("");
  const [deviceName, setDeviceName] = useState("Meeting device");
  const [offlineDeviceReady, setOfflineDeviceReady] = useState(false);
  const [quorum, setQuorum] = useState("66.67");
  const [loanLimit, setLoanLimit] = useState("3");
  const [lateFine, setLateFine] = useState("0");
  const [socialContribution, setSocialContribution] = useState("0");
  const [socialPayoutLimit, setSocialPayoutLimit] = useState("0");
  const [sendReceipts, setSendReceipts] = useState(false);
  const [sendMeetingReminders, setSendMeetingReminders] = useState(false);
  const [sendLoanReminders, setSendLoanReminders] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [designating, setDesignating] = useState(false);

  useEffect(() => {
    void (async () => {
      if (!user?.organization_id) return;
      const [settings, controls, configuration, device, constitution] = await Promise.all([
        supabase.from("vsla_settings").select("share_value,max_shares_per_meeting").eq("organization_id", user.organization_id).maybeSingle(),
        (supabase as any).from("vsla_cash_reconciliation_controls").select("allowed_variance").eq("organization_id", user.organization_id).maybeSingle(),
        (supabase as any).from("vsla_v12_group_configuration").select("default_interest_rate,default_loan_term_meetings,meeting_schedule,interest_calculation_method,extra_interest_months,extra_interest_rate_percent").eq("organization_id", user.organization_id).maybeSingle(),
        supabase.rpc("vsla_v12_is_offline_device_designated", { p_device_id: deviceId }),
        (supabase as any).from("vsla_v12_group_constitutions").select("quorum_percent,loan_limit_multiple,fine_rules,social_fund_rules,reminder_preferences").eq("organization_id", user.organization_id).maybeSingle(),
      ]);
      if (settings.data) { setShare(String(settings.data.share_value)); setMax(String(settings.data.max_shares_per_meeting)); }
      if (controls.data) setVariance(String(controls.data.allowed_variance));
      if (configuration.data) { setRate(String(configuration.data.default_interest_rate)); setTerm(String(configuration.data.default_loan_term_meetings)); setSchedule(configuration.data.meeting_schedule ?? ""); setInterestMethod(configuration.data.interest_calculation_method === "declining" ? "declining" : "flat"); setExtraInterestMonths(String(configuration.data.extra_interest_months ?? 0)); setExtraInterestRate(String(configuration.data.extra_interest_rate_percent ?? 0)); }
      if (!device.error) setOfflineDeviceReady(device.data === true);
       if (constitution.data) {
         const rules = constitution.data.fine_rules as Array<{ type?: string; amount?: number }>;
         const social = constitution.data.social_fund_rules as { contribution_amount?: number; maximum_payout?: number };
         const preferences = constitution.data.reminder_preferences as { receipt?: boolean; meeting?: boolean; loan_due?: boolean };
         setQuorum(String(constitution.data.quorum_percent)); setLoanLimit(String(constitution.data.loan_limit_multiple));
         setLateFine(String(rules?.find((rule) => rule.type === "late_arrival")?.amount ?? 0));
         setSocialContribution(String(social?.contribution_amount ?? 0)); setSocialPayoutLimit(String(social?.maximum_payout ?? 0));
         setSendReceipts(preferences?.receipt === true); setSendMeetingReminders(preferences?.meeting === true); setSendLoanReminders(preferences?.loan_due === true);
       }
    })();
  }, [deviceId, user?.organization_id]);

  const save = async () => {
    setBusy(true); setError(null); setMessage(null);
    const { error: saveError } = await supabase.rpc("vsla_v12_update_configuration", { p_share_value: Number(share), p_max_shares: Number(max), p_interest_rate: Number(rate), p_loan_term: Number(term), p_allowed_variance: Number(variance), p_meeting_schedule: schedule, p_interest_method: interestMethod, p_extra_interest_months: Number(extraInterestMonths), p_extra_interest_rate: Number(extraInterestRate) });
    if (saveError) { setError(saveError.message); setBusy(false); return; }
    const { error: constitutionError } = await supabase.rpc("vsla_v12_save_constitution", {
      p_quorum_percent: Number(quorum), p_loan_limit_multiple: Number(loanLimit),
      p_fine_rules: [{ type: "late_arrival", amount: Number(lateFine) }],
      p_social_fund_rules: { contribution_amount: Number(socialContribution), maximum_payout: Number(socialPayoutLimit) },
      p_reminder_preferences: { receipt: sendReceipts, meeting: sendMeetingReminders, loan_due: sendLoanReminders },
    });
    if (constitutionError) setError(constitutionError.message); else setMessage("v1.2 operating rules and group constitution saved.");
    setBusy(false);
  };

  const designateOfflineDevice = async () => {
    setDesignating(true); setError(null); setMessage(null);
    const { error: designateError } = await supabase.rpc("vsla_v12_designate_offline_device", { p_device_id: deviceId, p_device_name: deviceName });
    if (designateError) setError(designateError.message);
    else { setOfflineDeviceReady(true); setMessage("This device is now the designated VSLA offline collection device. The previous device, if any, was revoked."); }
    setDesignating(false);
  };

  const numericFields: Array<{ label: string; value: string; setValue: (value: string) => void }> = [
    { label: "Share value", value: share, setValue: setShare },
    { label: "Maximum shares per meeting", value: max, setValue: setMax },
    { label: "Default loan interest %", value: rate, setValue: setRate },
    { label: "Default loan term (months)", value: term, setValue: setTerm },
    { label: "Allowed cash variance", value: variance, setValue: setVariance },
  ];

  return <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6 lg:p-8">
    <div><p className="text-xs font-bold uppercase tracking-wide text-indigo-700">VSLA v1.2 management</p><h1 className="text-2xl font-bold text-slate-900">Group setup</h1><p className="mt-1 text-sm text-slate-600">Set the operating rules before running a meeting.</p></div>
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {message && <p className="rounded bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">{numericFields.map((field) => <label key={field.label} className="text-sm text-slate-700">{field.label}<input type="number" min="0" value={field.value} onChange={(event) => field.setValue(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label>)}<label className="text-sm text-slate-700">Interest basis<select value={interestMethod} onChange={(event) => setInterestMethod(event.target.value as "flat" | "declining")} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2"><option value="flat">Flat — principal × rate × months</option><option value="declining">Declining — amortized monthly balance</option></select></label><label className="text-sm text-slate-700">Extra-interest months after term<input type="number" min="0" max="120" value={extraInterestMonths} onChange={(event) => setExtraInterestMonths(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label><label className="text-sm text-slate-700">Extra-interest rate per month (%)<input type="number" min="0" max="100" step="0.01" value={extraInterestRate} onChange={(event) => setExtraInterestRate(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label><label className="text-sm text-slate-700">Meeting schedule<input value={schedule} onChange={(event) => setSchedule(event.target.value)} placeholder="e.g. Every Saturday, 10:00" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label></div>
    <button type="button" onClick={() => void save()} disabled={readOnly || busy} className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save operating rules"}</button>
     <section className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-5"><h2 className="font-semibold text-slate-900">Group constitution & member communications</h2><p className="mt-1 text-sm text-slate-600">These rules make the group’s agreed limits visible in BOAT. Sending is opt-in; messages are never sent without a member telephone number and a staff review.</p><div className="mt-4 grid gap-4 sm:grid-cols-2"><label className="text-sm text-slate-700">Meeting quorum (%)<input type="number" min="1" max="100" step="0.01" value={quorum} onChange={(event) => setQuorum(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" /></label><label className="text-sm text-slate-700">Maximum loan (multiple of shares)<input type="number" min="0.01" step="0.01" value={loanLimit} onChange={(event) => setLoanLimit(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" /></label><label className="text-sm text-slate-700">Late-arrival fine<input type="number" min="0" value={lateFine} onChange={(event) => setLateFine(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" /></label><label className="text-sm text-slate-700">Social-fund contribution per meeting<input type="number" min="0" value={socialContribution} onChange={(event) => setSocialContribution(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" /></label><label className="text-sm text-slate-700">Maximum social-fund payout<input type="number" min="0" value={socialPayoutLimit} onChange={(event) => setSocialPayoutLimit(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" /></label></div><fieldset className="mt-5"><legend className="text-sm font-medium text-slate-800">Prepare member notifications</legend><div className="mt-2 space-y-2 text-sm text-slate-700"><label className="flex items-center gap-2"><input type="checkbox" checked={sendReceipts} onChange={(event) => setSendReceipts(event.target.checked)} /> Collection receipts</label><label className="flex items-center gap-2"><input type="checkbox" checked={sendMeetingReminders} onChange={(event) => setSendMeetingReminders(event.target.checked)} /> Meeting reminders</label><label className="flex items-center gap-2"><input type="checkbox" checked={sendLoanReminders} onChange={(event) => setSendLoanReminders(event.target.checked)} /> Loan due reminders</label></div></fieldset></section>
    <section className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-semibold text-amber-950">Offline meeting device</h2><p className="mt-1 text-sm text-amber-900">For the first rollout, only one device per group can queue routine collections offline. Designating this device revokes the previous one.</p><label className="mt-4 block text-sm text-slate-700">Device name<input value={deviceName} onChange={(event) => setDeviceName(event.target.value)} maxLength={80} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" /></label><p className="mt-2 text-xs text-slate-600">Status: {offlineDeviceReady ? "This device is designated" : "Not designated"}</p><button type="button" onClick={() => void designateOfflineDevice()} disabled={readOnly || designating} className="mt-4 rounded-lg border border-amber-700 bg-white px-4 py-2 text-sm font-semibold text-amber-950 disabled:opacity-50">{designating ? "Designating…" : offlineDeviceReady ? "Re-designate this device" : "Designate this device"}</button></section>
  </div>;
}

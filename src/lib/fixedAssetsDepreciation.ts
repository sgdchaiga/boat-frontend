/**
 * Depreciation math for fixed assets (straight-line, reducing balance, units of production).
 * Pro-rata: first period from in-service date through period end.
 */

export type DepreciationMethod = "straight_line" | "reducing_balance" | "units_of_production";
export type DepreciationFrequency = "monthly" | "yearly";

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map((x) => parseInt(x, 10));
  return new Date(y, m - 1, d);
}

/** Annual-rate fraction for a period. Whole calendar months stay exact (12 months = 1 year). */
function annualPeriodFraction(start: string, end: string): number {
  const startDate = parseLocalDate(start);
  const endDate = parseLocalDate(end);
  const isMonthStart = startDate.getDate() === 1;
  const isMonthEnd = endDate.getDate() === new Date(endDate.getFullYear(), endDate.getMonth() + 1, 0).getDate();
  if (isMonthStart && isMonthEnd) {
    const months = (endDate.getFullYear() - startDate.getFullYear()) * 12 + endDate.getMonth() - startDate.getMonth() + 1;
    return Math.max(0, months / 12);
  }
  // Partial months retain a day-level calculation.
  return Math.max(0, daysInclusive(start, end) / 365);
}

/** Inclusive calendar days between two ISO dates. */
export function daysInclusive(isoStart: string, isoEnd: string): number {
  const a = parseLocalDate(isoStart);
  const b = parseLocalDate(isoEnd);
  const diff = Math.floor((b.getTime() - a.getTime()) / 86400000);
  return diff + 1;
}

export function netBookValue(a: {
  cost: number;
  accumulated_depreciation: number;
  revaluation_adjustment: number;
  impairment_loss_accumulated: number;
}): number {
  return roundMoney(
    a.cost - a.accumulated_depreciation + a.revaluation_adjustment - a.impairment_loss_accumulated
  );
}

export interface AssetDepreciationInput {
  cost: number;
  residual_value: number;
  accumulated_depreciation: number;
  revaluation_adjustment: number;
  impairment_loss_accumulated: number;
  depreciation_method: DepreciationMethod;
  useful_life_months: number | null;
  reducing_balance_rate_percent: number | null;
  units_total: number | null;
  units_produced_to_date: number;
  depreciation_frequency: DepreciationFrequency;
  in_service_date: string | null;
  last_depreciation_period_end: string | null;
}

export type DepreciationComputeResult =
  | { ok: true; amount: number; note: string; proRataFactor: number | null }
  | { ok: false; error: string };

/**
 * One schedule slice for [periodStart, periodEnd]. Skips if already depreciated through periodEnd.
 */
export function computeDepreciationForPeriod(
  asset: AssetDepreciationInput,
  periodStart: string,
  periodEnd: string,
  unitsInPeriod: number | null | undefined
): DepreciationComputeResult {
  const nbv = netBookValue(asset);
  const depreciable = Math.max(0, roundMoney(nbv - asset.residual_value));
  if (depreciable <= 0) {
    return { ok: false, error: "Net book value is at or below residual value." };
  }

  if (asset.last_depreciation_period_end && asset.last_depreciation_period_end >= periodEnd) {
    return { ok: false, error: "Depreciation already recorded through this period." };
  }

  const svc = asset.in_service_date;
  if (!svc) {
    return { ok: false, error: "Set in-service date before running depreciation." };
  }

  if (svc > periodEnd) {
    return { ok: false, error: "Asset not yet in service for this period." };
  }

  const effectiveStart = svc > periodStart ? svc : periodStart;
  const periodDays = daysInclusive(periodStart, periodEnd);
  const effectiveDays = daysInclusive(effectiveStart, periodEnd);
  const proRataFactor = periodDays > 0 ? effectiveDays / periodDays : 1;

  if (asset.depreciation_method === "units_of_production") {
    const total = asset.units_total;
    if (total == null || total <= 0) {
      return { ok: false, error: "Units of production requires total estimated units." };
    }
    const u = unitsInPeriod ?? 0;
    if (u <= 0) {
      return { ok: false, error: "Enter units produced for this period." };
    }
    const remainingUnits = Math.max(0, total - asset.units_produced_to_date);
    const useUnits = Math.min(u, remainingUnits);
    const depPerUnit = (asset.cost - asset.residual_value) / total;
    const raw = depPerUnit * useUnits;
    const amount = roundMoney(Math.min(raw, depreciable));
    return {
      ok: true,
      amount,
      note: `UoP: ${useUnits} units × ${roundMoney(depPerUnit)} / unit`,
      proRataFactor: null,
    };
  }

  if (asset.depreciation_method === "reducing_balance") {
    const rate = asset.reducing_balance_rate_percent;
    if (rate == null || rate <= 0) {
      return { ok: false, error: "Reducing balance requires an annual rate %." };
    }
    const annualFactor = rate / 100;
    // Reducing-balance rates are annual. Apply them over the actual selected
    // period, expressed in months, so a three-month run receives 3/12 of the
    // annual charge even when the operator's schedule frequency is Yearly.
    // This also handles a partial first month through the effective start date.
    const chargeDays = Math.max(0, daysInclusive(effectiveStart, periodEnd));
    const periodFactor = annualFactor * annualPeriodFraction(effectiveStart, periodEnd);
    let amount = roundMoney(depreciable * periodFactor);
    amount = Math.min(amount, depreciable);
    return {
      ok: true,
      amount,
      note:
        asset.depreciation_frequency === "yearly"
        ? `RB ${rate}% p.a. prorated for ${chargeDays} day(s)`
        : `RB ${rate}% p.a. prorated for ${chargeDays} day(s)`,
      proRataFactor,
    };
  }

  // straight_line
  const life = asset.useful_life_months;
  if (life == null || life <= 0) {
    return { ok: false, error: "Straight-line requires useful life (months)." };
  }
  const depreciableBase = Math.max(0, asset.cost - asset.residual_value);
  const perMonth = depreciableBase / life;
  const perYear = depreciableBase / (life / 12);

  let baseAmount =
    asset.depreciation_frequency === "yearly"
      ? perYear
      : perMonth;

  baseAmount = roundMoney(baseAmount * proRataFactor);
  baseAmount = Math.min(baseAmount, depreciable);
  return {
    ok: true,
    amount: baseAmount,
    note:
      asset.depreciation_frequency === "yearly"
        ? `SL: (${depreciableBase}) / ${(life / 12).toFixed(2)} yr`
        : `SL: (${depreciableBase}) / ${life} mo`,
    proRataFactor,
  };
}

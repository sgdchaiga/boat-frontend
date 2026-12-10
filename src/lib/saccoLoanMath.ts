import type { Loan } from "@/types/saccoWorkspace";

export type AmortizationRow = {
  month: number;
  payment: number;
  principal: number;
  interest: number;
  balance: number;
};

export type InterestLifecycle = "normal" | "post_term" | "stopped";

export type InterestAccrual = {
  lifecycle: InterestLifecycle;
  effectiveAnnualRate: number;
  normalTermEndsOn: string | null;
  postTermEndsOn: string | null;
  accruedInterest: number;
  accruedDays: number;
};

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const parseIsoDate = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00Z`);
const addMonths = (date: Date, months: number) => {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() + months);
  return result;
};

/**
 * Accrues simple daily interest only within the configured lifecycle. The normal
 * loan rate applies through the contractual term, then the stamped post-term
 * rate for its capped months. After that point the rate is zero.
 */
export function calculateLoanInterestAccrual(
  loan: Pick<Loan, "balance" | "interestRate" | "term" | "postTermInterestMonths" | "postTermInterestRate" | "disbursementDate" | "lastPaymentDate">,
  asAt: string
): InterestAccrual {
  if (!loan.disbursementDate || loan.balance <= 0) {
    return { lifecycle: "normal", effectiveAnnualRate: 0, normalTermEndsOn: null, postTermEndsOn: null, accruedInterest: 0, accruedDays: 0 };
  }
  const start = parseIsoDate(loan.disbursementDate);
  const asAtDate = parseIsoDate(asAt);
  const normalEnd = addMonths(start, Math.max(0, Math.floor(loan.term)));
  const postEnd = addMonths(normalEnd, Math.max(0, Math.floor(loan.postTermInterestMonths)));
  const effectiveAnnualRate = asAtDate < normalEnd
    ? Math.max(0, loan.interestRate)
    : asAtDate < postEnd ? Math.max(0, loan.postTermInterestRate) : 0;
  const lifecycle: InterestLifecycle = asAtDate < normalEnd ? "normal" : asAtDate < postEnd ? "post_term" : "stopped";
  const paymentStart = loan.lastPaymentDate ? new Date(parseIsoDate(loan.lastPaymentDate).getTime() + 86_400_000) : start;
  const accrualStart = paymentStart > start ? paymentStart : start;
  const accrualEnd = asAtDate < postEnd ? asAtDate : postEnd;
  let accruedInterest = 0;
  let accruedDays = 0;
  for (let day = new Date(accrualStart); day < accrualEnd; day.setUTCDate(day.getUTCDate() + 1)) {
    const rate = day < normalEnd ? loan.interestRate : loan.postTermInterestRate;
    if (rate > 0) {
      accruedInterest += loan.balance * rate / 100 / 365;
      accruedDays += 1;
    }
  }
  return { lifecycle, effectiveAnnualRate, normalTermEndsOn: isoDate(normalEnd), postTermEndsOn: isoDate(postEnd), accruedInterest: Math.round(accruedInterest), accruedDays };
}

/** Monthly instalment (UGX, rounded). Flat = equal principal + equal interest each month. */
export function calculateMonthlyPayment(
  P: number,
  annualRate: number,
  n: number,
  basis: "flat" | "declining"
): number {
  if (n <= 0 || P <= 0) return 0;
  const r = annualRate / 100 / 12;
  if (basis === "flat") {
    const totalInterest = P * (annualRate / 100) * (n / 12);
    return Math.round((P + totalInterest) / n);
  }
  if (r === 0) return Math.round(P / n);
  return Math.round((P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
}

/**
 * Full amortization schedule. Flat rate: constant principal and constant interest every month
 * (total interest = P × annual% × tenor in years; each month pays P/n and (total interest)/n).
 * Declining: standard annuity using monthly payment on remaining balance.
 */
export function buildLoanAmortizationSchedule(
  loan: Pick<Loan, "amount" | "interestRate" | "term" | "interestBasis" | "monthlyPayment">
): AmortizationRow[] {
  const P = Math.max(0, loan.amount);
  const n = Math.max(0, Math.floor(loan.term));
  const basis = loan.interestBasis === "flat" ? "flat" : "declining";
  if (n <= 0 || P <= 0) return [];

  const schedule: AmortizationRow[] = [];

  if (basis === "flat") {
    const annual = loan.interestRate;
    const totalInterest = Math.round(P * (annual / 100) * (n / 12));
    const principalEach = Math.floor(P / n);
    const interestEach = Math.floor(totalInterest / n);
    let balance = P;
    for (let month = 1; month <= n; month++) {
      const isLast = month === n;
      const principal = isLast ? balance : principalEach;
      const interest = isLast ? totalInterest - interestEach * (n - 1) : interestEach;
      const payment = principal + interest;
      balance = Math.max(0, balance - principal);
      schedule.push({ month, payment, principal, interest, balance });
    }
    return schedule;
  }

  const annual = loan.interestRate;
  const r = annual / 100 / 12;
  const pmt =
    loan.monthlyPayment > 0
      ? Math.round(loan.monthlyPayment)
      : calculateMonthlyPayment(P, annual, n, "declining");
  let balance = P;

  for (let month = 1; month <= n; month++) {
    const interest = Math.round(balance * r);
    let principal = pmt - interest;
    if (month === n) {
      principal = balance;
    } else if (principal > balance) {
      principal = balance;
    }
    const actualPayment = principal + interest;
    balance = Math.max(0, balance - principal);
    schedule.push({
      month,
      payment: actualPayment,
      principal,
      interest,
      balance,
    });
  }

  return schedule;
}

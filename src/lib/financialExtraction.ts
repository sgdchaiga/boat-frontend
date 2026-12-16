export type FinancialRow = {
  sourceLine: string;
  date: string | null;
  description: string;
  reference: string | null;
  debit: number | null;
  credit: number | null;
  balance: number | null;
  confidence: "high" | "review";
  warning?: string;
};

export type FinancialAnalysis = { rows: FinancialRow[]; debitTotal: number; creditTotal: number; openingBalance: number | null; closingBalance: number | null; reconciliationDifference: number | null; warnings: string[] };
type Candidate = { sourceLine: string; date: string; description: string; reference: string | null; movement: number; balance: number | null; explicitDirection: "debit" | "credit" | null };

const datePattern = /\b(?:\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{4}[\/-]\d{1,2}[\/-]\d{1,2}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4})\b/;
const statementPeriodPattern = /^\s*\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\s*(?:-|to)\s*\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\s*$/i;
// Plain integers are deliberately excluded: in statements they are usually references or dates.
const amountPattern = /\(?\s*-?\s*(?:UGX|USD|KES|TZS|GBP|\$)?\s*(?:\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+\.\d{2})\s*\)?/gi;

function amount(value: string): number | null {
  const negative = /^\s*\(/.test(value) || /-/.test(value);
  const normalized = value.replace(/[A-Za-z$(),\s-]/g, "");
  const result = Number(normalized);
  return Number.isFinite(result) ? (negative ? -Math.abs(result) : result) : null;
}

function findReference(lineWithoutDate: string): string | null {
  const numeric = lineWithoutDate.match(/\b\d{5,}\b/)?.[0];
  if (numeric) return numeric;
  return lineWithoutDate.match(/\b[A-Z][A-Z0-9-]*\d[A-Z0-9-]*\b/)?.[0] || null;
}

function descriptionFrom(lineWithoutDate: string, reference: string | null): string {
  const withoutAmounts = lineWithoutDate.replace(amountPattern, " ");
  const withoutReference = reference ? withoutAmounts.replace(reference, " ") : withoutAmounts;
  return withoutReference.replace(/\s+/g, " ").trim().replace(/^[\-–—:/]+|[\-–—:/]+$/g, "");
}

function closeEnough(left: number, right: number) { return Math.abs(left - right) <= Math.max(0.01, Math.abs(right) * 0.002); }

export function analyseFinancialText(text: string): FinancialAnalysis {
  const candidates: Candidate[] = [];
  const warnings: string[] = [];
  for (const sourceLine of text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    if (statementPeriodPattern.test(sourceLine) || /\baccount\s+created\b/i.test(sourceLine)) continue;
    const date = sourceLine.match(datePattern)?.[0] || null;
    if (!date) continue;
    const lineWithoutDate = sourceLine.replace(date, " ");
    const values = [...lineWithoutDate.matchAll(amountPattern)].map((match) => amount(match[0])).filter((value): value is number => value !== null);
    if (!values.length) continue;
    const reference = findReference(lineWithoutDate);
    const description = descriptionFrom(lineWithoutDate, reference);
    const balance = values.length >= 2 ? values[values.length - 1] : null;
    const movement = Math.abs(values.length >= 2 ? values[values.length - 2] : values[0]);
    const hasDebit = /\b(debit|dr\.?|withdraw(?:al)?|payment|charge|transfer\s+out)\b/i.test(sourceLine);
    const hasCredit = /\b(credit|cr\.?|deposit|receipt|refund|transfer\s+in)\b/i.test(sourceLine);
    candidates.push({ sourceLine, date, description: description || "[Review description]", reference, movement, balance, explicitDirection: hasDebit === hasCredit ? null : hasDebit ? "debit" : "credit" });
  }

  const rows: FinancialRow[] = [];
  let previousBalance: number | null = null;
  for (const candidate of candidates) {
    let debit: number | null = candidate.explicitDirection === "debit" ? candidate.movement : null;
    let credit: number | null = candidate.explicitDirection === "credit" ? candidate.movement : null;
    let warning: string | undefined;
    if (!candidate.explicitDirection) {
      if (candidate.balance !== null && previousBalance !== null) {
        const difference = candidate.balance - previousBalance;
        if (difference !== 0 && closeEnough(Math.abs(difference), candidate.movement)) {
          if (difference < 0) debit = Math.abs(difference); else credit = difference;
        } else warning = "The movement does not reconcile to the preceding balance; verify direction and amount.";
      } else warning = candidate.balance === null ? "No closing balance was detected; direction is not inferred." : "No preceding balance is available; direction is not inferred.";
    }
    if (candidate.balance !== null) previousBalance = candidate.balance;
    const confident = candidate.description !== "[Review description]" && (debit !== null || credit !== null) && !warning;
    rows.push({ sourceLine: candidate.sourceLine, date: candidate.date, description: candidate.description, reference: candidate.reference, debit, credit, balance: candidate.balance, confidence: confident ? "high" : "review", warning });
  }

  const debitTotal = rows.reduce((sum, row) => sum + (row.debit || 0), 0);
  const creditTotal = rows.reduce((sum, row) => sum + (row.credit || 0), 0);
  const firstBalanceRow = rows.find((row) => row.balance !== null && (row.debit !== null || row.credit !== null));
  const balances = rows.map((row) => row.balance).filter((value): value is number => value !== null);
  const closingBalance = balances.length ? balances[balances.length - 1] : null;
  const openingBalance = !firstBalanceRow || firstBalanceRow.balance === null ? null : firstBalanceRow.balance - (firstBalanceRow.credit || 0) + (firstBalanceRow.debit || 0);
  const reconciliationDifference = openingBalance === null || closingBalance === null ? null : closingBalance - (openingBalance + creditTotal - debitTotal);
  if (!rows.length) warnings.push("No transaction rows with a date and monetary amount were recognized. Review the OCR text manually.");
  if (rows.some((row) => row.confidence === "review")) warnings.push("Some rows cannot be proven from the statement layout and are intentionally left for review rather than guessed.");
  return { rows, debitTotal, creditTotal, openingBalance, closingBalance, reconciliationDifference, warnings };
}

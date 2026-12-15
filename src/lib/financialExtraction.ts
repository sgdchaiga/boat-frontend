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

const datePattern = /\b(?:\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{4}[\/-]\d{1,2}[\/-]\d{1,2}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4})\b/;
const amountPattern = /(?:\(?-?\s*(?:UGX|USD|KES|TZS|GBP|\$)?\s*[\d,]+(?:\.\d{2})?\)?)/g;

function amount(value: string): number | null {
  const normalized = value.replace(/[A-Za-z$\s,]/g, "").replace(/^\((.*)\)$/, "-$1");
  const result = Number(normalized); return Number.isFinite(result) ? result : null;
}

export function analyseFinancialText(text: string): FinancialAnalysis {
  const rows: FinancialRow[] = []; const warnings: string[] = [];
  for (const sourceLine of text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    const date = sourceLine.match(datePattern)?.[0] || null;
    const lineWithoutDate = date ? sourceLine.replace(date, " ") : sourceLine;
    const numbers = [...lineWithoutDate.matchAll(amountPattern)].map((match) => amount(match[0])).filter((value): value is number => value !== null);
    if (!date || !numbers.length) continue;
    const remainder = sourceLine.replace(date, "").replace(amountPattern, " ").replace(/\s+/g, " ").trim();
    const balance = numbers.length >= 3 ? numbers[numbers.length - 1] : null;
    const movement = numbers.length >= 2 ? numbers[numbers.length - 2] : numbers[0];
    const hasDebit = /\b(debit|dr|withdraw|payment|charge)\b/i.test(sourceLine);
    const hasCredit = /\b(credit|cr|deposit|receipt|refund)\b/i.test(sourceLine);
    const review = !remainder || (!hasDebit && !hasCredit && numbers.length < 3);
    rows.push({ sourceLine, date, description: remainder || "[Review description]", reference: sourceLine.match(/\b[A-Z0-9]{6,}\b/)?.[0] || null, debit: hasDebit ? Math.abs(movement) : hasCredit ? null : null, credit: hasCredit ? Math.abs(movement) : hasDebit ? null : null, balance, confidence: review ? "review" : "high", warning: review ? "Direction or description could not be established automatically." : undefined });
  }
  const debitTotal = rows.reduce((sum, row) => sum + (row.debit || 0), 0); const creditTotal = rows.reduce((sum, row) => sum + (row.credit || 0), 0);
  const balances = rows.map((row) => row.balance).filter((value): value is number => value !== null);
  const closingBalance = balances.length ? balances[balances.length - 1] : null; const openingBalance = balances.length ? balances[0] - (rows[0].credit || 0) + (rows[0].debit || 0) : null;
  const reconciliationDifference = openingBalance === null || closingBalance === null ? null : closingBalance - (openingBalance + creditTotal - debitTotal);
  if (!rows.length) warnings.push("No date-and-amount transaction rows were recognized. Review the OCR text manually.");
  if (rows.some((row) => row.confidence === "review")) warnings.push("Some rows require review; uncertain directions are left blank rather than guessed.");
  return { rows, debitTotal, creditTotal, openingBalance, closingBalance, reconciliationDifference, warnings };
}

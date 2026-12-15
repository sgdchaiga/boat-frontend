export type TrialBalanceRow = { account: string; debit: number; credit: number; source: Record<string, string> };
export type TrialBalanceValidation = { debitTotal: number; creditTotal: number; variance: number; mappedAccounts: number; unmappedAccounts: number; errors: string[] };
export function parseAccountingNumber(value: string | undefined) { const number = Number(String(value ?? "").replace(/[^0-9.-]/g, "").replace(/(?!^)-/g, "")); return Number.isFinite(number) ? number : 0; }
export function validateTrialBalance(rows: TrialBalanceRow[], mappedAccounts: Set<string>): TrialBalanceValidation {
  const debitTotal = rows.reduce((sum, row) => sum + row.debit, 0); const creditTotal = rows.reduce((sum, row) => sum + row.credit, 0); const variance = debitTotal - creditTotal;
  const errors = rows.flatMap((row, index) => {
    const items: string[] = []; if (!row.account.trim()) items.push(`Row ${index + 1} has no account name.`); if (row.debit > 0 && row.credit > 0) items.push(`${row.account || `Row ${index + 1}`} has both debit and credit values.`); if (row.debit < 0 || row.credit < 0) items.push(`${row.account || `Row ${index + 1}`} has a negative balance.`); return items;
  });
  if (Math.abs(variance) > 0.005) errors.unshift("Trial balance debit and credit totals do not agree.");
  const mapped = rows.filter((row) => mappedAccounts.has(row.account)).length;
  return { debitTotal, creditTotal, variance, mappedAccounts: mapped, unmappedAccounts: rows.length - mapped, errors };
}

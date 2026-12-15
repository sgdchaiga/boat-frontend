export type VerificationRow = Record<string, string>;
export type VerificationException = { rowIndex: number; rule: string; risk: "low" | "medium" | "high"; reason: string };
export type VerificationConfig = { referenceColumn?: string; amountColumn?: string; descriptionColumn?: string; unusualAmountThreshold: number };
function text(value: string | undefined) { return String(value ?? "").trim(); }
function amount(value: string | undefined) { const parsed = Number(text(value).replace(/[^0-9.-]/g, "")); return Number.isFinite(parsed) ? Math.abs(parsed) : null; }
export function verifyTransactions(rows: VerificationRow[], config: VerificationConfig): VerificationException[] {
  const exceptions: VerificationException[] = []; const referenceRows = new Map<string, number[]>(); const amountRows = new Map<string, number[]>();
  rows.forEach((row, rowIndex) => { const reference = text(row[config.referenceColumn || ""]); const value = amount(row[config.amountColumn || ""]); if (!reference) exceptions.push({ rowIndex, rule: "Missing reference", risk: "medium", reason: "The configured transaction reference is blank." }); else referenceRows.set(reference.toLowerCase(), [...(referenceRows.get(reference.toLowerCase()) || []), rowIndex]); if (value !== null) { const key = `${value.toFixed(2)}|${text(row[config.descriptionColumn || ""]).toLowerCase()}`; amountRows.set(key, [...(amountRows.get(key) || []), rowIndex]); if (value >= config.unusualAmountThreshold) exceptions.push({ rowIndex, rule: "Unusual amount", risk: "medium", reason: `Amount meets or exceeds the configured review threshold of ${config.unusualAmountThreshold.toLocaleString()}.` }); if (value > 0 && value % 1000 === 0) exceptions.push({ rowIndex, rule: "Round-number transaction", risk: "low", reason: "Amount is an exact multiple of 1,000 and should be reviewed in context." }); } });
  referenceRows.forEach((indices, reference) => { if (indices.length > 1) indices.forEach((rowIndex) => exceptions.push({ rowIndex, rule: "Duplicate reference", risk: "high", reason: `Reference “${reference}” appears in ${indices.length} rows.` })); });
  amountRows.forEach((indices) => { if (indices.length > 1) indices.forEach((rowIndex) => exceptions.push({ rowIndex, rule: "Potential duplicate payment", risk: "high", reason: "Amount and configured description both repeat; confirm whether the transactions are valid separate events." })); });
  const riskOrder = { high: 0, medium: 1, low: 2 } as const;
  return exceptions.sort((a, b) => riskOrder[a.risk] - riskOrder[b.risk]);
}

export type ReconciliationRow = Record<string, string>;
export type MatchingMethod = "reference" | "amount" | "date_amount" | "description_amount";
export type MatchSuggestion = {
  leftIndex: number;
  rightIndex: number;
  confidence: "high" | "medium";
  score: number;
  explanation: string;
};
export type ReconciliationConfig = {
  referenceColumn?: string;
  amountColumn?: string;
  debitColumn?: string;
  creditColumn?: string;
  dateColumn?: string;
  descriptionColumn?: string;
  dateToleranceDays: number;
  amountTolerance: number;
  methods: MatchingMethod[];
};

export function reconciliationHeaders(rows: ReconciliationRow[]) { return [...new Set(rows.flatMap((row) => Object.keys(row)))]; }
export function parseReconciliationAmount(value: string | undefined) {
  const number = Number(String(value ?? "").replace(/[^0-9.-]/g, "").replace(/(?!^)-/g, ""));
  return Number.isFinite(number) ? number : null;
}
function mappedAmount(row: ReconciliationRow, config: ReconciliationConfig) {
  // A debit/credit pair is more faithful than an amount column when both are supplied.
  if (config.debitColumn || config.creditColumn) {
    const debit = parseReconciliationAmount(row[config.debitColumn || ""]);
    const credit = parseReconciliationAmount(row[config.creditColumn || ""]);
    if (debit !== null || credit !== null) return Math.abs(credit || 0) - Math.abs(debit || 0);
  }
  return parseReconciliationAmount(row[config.amountColumn || ""]);
}
function normalized(value: string | undefined) { return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function dateDistance(left: string | undefined, right: string | undefined) {
  const a = new Date(`${left || ""}T00:00:00`).getTime(); const b = new Date(`${right || ""}T00:00:00`).getTime();
  return Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) / 86_400_000 : null;
}
function descriptionSimilarity(left: string | undefined, right: string | undefined) {
  const a = new Set(normalized(left).split(" ").filter((word) => word.length > 2));
  const b = new Set(normalized(right).split(" ").filter((word) => word.length > 2));
  if (!a.size || !b.size) return 0;
  let shared = 0; a.forEach((word) => { if (b.has(word)) shared += 1; });
  return shared / Math.max(a.size, b.size);
}

export function suggestReconciliationMatches(leftRows: ReconciliationRow[], rightRows: ReconciliationRow[], config: ReconciliationConfig): MatchSuggestion[] {
  const usedRight = new Set<number>(); const suggestions: MatchSuggestion[] = [];
  leftRows.forEach((left, leftIndex) => {
    const candidates = rightRows.map((right, rightIndex) => {
      if (usedRight.has(rightIndex)) return null;
      const leftAmount = mappedAmount(left, config);
      const rightAmount = mappedAmount(right, config);
      const amountMatch = leftAmount !== null && rightAmount !== null && Math.abs(leftAmount - rightAmount) <= config.amountTolerance;
      const refLeft = normalized(left[config.referenceColumn || ""]); const refRight = normalized(right[config.referenceColumn || ""]);
      const referenceMatch = Boolean(refLeft && refRight && refLeft === refRight);
      const days = dateDistance(left[config.dateColumn || ""], right[config.dateColumn || ""]);
      const dateMatch = days !== null && days <= config.dateToleranceDays;
      const similarity = descriptionSimilarity(left[config.descriptionColumn || ""], right[config.descriptionColumn || ""]);
      const hits: Array<{ score: number; explanation: string }> = [];
      if (config.methods.includes("reference") && referenceMatch) hits.push({ score: 100, explanation: "Exact reference match" });
      if (config.methods.includes("amount") && amountMatch) hits.push({ score: 75, explanation: "Amount matches within configured tolerance" });
      if (config.methods.includes("date_amount") && amountMatch && dateMatch) hits.push({ score: 90, explanation: `Amount matches and dates are ${Math.round(days || 0)} day(s) apart` });
      if (config.methods.includes("description_amount") && amountMatch && similarity >= 0.5) hits.push({ score: Math.round(60 + similarity * 25), explanation: `Amount matches; description similarity is ${Math.round(similarity * 100)}%` });
      return hits.sort((a, b) => b.score - a.score)[0] ? { rightIndex, ...hits.sort((a, b) => b.score - a.score)[0] } : null;
    }).filter((candidate): candidate is { rightIndex: number; score: number; explanation: string } => Boolean(candidate)).sort((a, b) => b.score - a.score);
    const best = candidates[0]; if (!best) return;
    usedRight.add(best.rightIndex);
    suggestions.push({ leftIndex, rightIndex: best.rightIndex, score: best.score, confidence: best.score >= 90 ? "high" : "medium", explanation: best.explanation });
  });
  return suggestions;
}

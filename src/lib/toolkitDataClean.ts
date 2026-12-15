export type DatasetRow = Record<string, string>;
export type DataCleanOperation = "trim" | "uppercase" | "lowercase" | "remove_blank_rows" | "remove_duplicates" | "replace";

export type DataCleanStep = { operation: DataCleanOperation; column?: string; find?: string; replace?: string };

function normalized(value: unknown) { return String(value ?? ""); }

export function datasetHeaders(rows: DatasetRow[]): string[] {
  return [...new Set(rows.flatMap((row) => Object.keys(row)))];
}

export function runDataCleanStep(rows: DatasetRow[], step: DataCleanStep): DatasetRow[] {
  const headers = datasetHeaders(rows);
  if (step.operation === "remove_blank_rows") return rows.filter((row) => headers.some((header) => normalized(row[header]).trim() !== ""));
  if (step.operation === "remove_duplicates") {
    const seen = new Set<string>();
    return rows.filter((row) => {
      const key = headers.map((header) => normalized(row[header]).trim()).join("\u0001");
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  return rows.map((row) => {
    const next = { ...row };
    const targets = step.column ? [step.column] : headers;
    targets.forEach((column) => {
      const value = normalized(next[column]);
      if (step.operation === "trim") next[column] = value.trim().replace(/\s{2,}/g, " ");
      if (step.operation === "uppercase") next[column] = value.toUpperCase();
      if (step.operation === "lowercase") next[column] = value.toLowerCase();
      if (step.operation === "replace" && step.find) next[column] = value.split(step.find).join(step.replace ?? "");
    });
    return next;
  });
}

export function runDataCleanSteps(rows: DatasetRow[], steps: DataCleanStep[]) {
  return steps.reduce((current, step) => runDataCleanStep(current, step), rows);
}

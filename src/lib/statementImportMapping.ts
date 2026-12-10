export type StatementLine = {
  id: string;
  statement_date: string;
  description: string;
  reference: string | null;
  amount: number;
};

export type StatementFileRow = Record<string, string>;
export type StatementFilePageStat = { name: string; rowCount: number };
export type StatementColumnMapping = {
  date: string;
  description: string;
  reference: string;
  amount: string;
  debit: string;
  credit: string;
};

const normalizeHeader = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

function suggestColumn(headers: string[], patterns: RegExp[]): string {
  return headers.find((header) => patterns.some((pattern) => pattern.test(normalizeHeader(header)))) || "";
}

export function suggestStatementColumnMapping(headers: string[]): StatementColumnMapping {
  return {
    date: suggestColumn(headers, [/^(date|transactiondate|valuedate|postingdate)$/]),
    description: suggestColumn(headers, [/description|narration|details|particulars|memo/]),
    reference: suggestColumn(headers, [/reference|refno|transactionid|chequeno|receiptno/]),
    amount: suggestColumn(headers, [/^(amount|transactionamount|signedamount)$/]),
    debit: suggestColumn(headers, [/debit|withdrawal|moneyout|paidout/]),
    credit: suggestColumn(headers, [/credit|deposit|moneyin|paidin/]),
  };
}

function parseAmount(value: string): number {
  const clean = value.replace(/[^\d.,()-]/g, "").replace(/,/g, "").trim();
  if (!clean) return 0;
  const negative = clean.startsWith("(") && clean.endsWith(")");
  const parsed = Number(clean.replace(/[()]/g, ""));
  return Number.isFinite(parsed) ? (negative ? -Math.abs(parsed) : parsed) : 0;
}

function parseDate(value: string): string {
  const trimmed = value.trim();
  const iso = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const dmy = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

export function mapStatementFileRows(
  rows: StatementFileRow[],
  mapping: StatementColumnMapping
): { valid: Array<Omit<StatementLine, "id">>; invalidCount: number; invalidReasons: Record<string, number> } {
  const valid: Array<Omit<StatementLine, "id">> = [];
  let invalidCount = 0;
  const invalidReasons: Record<string, number> = {};
  for (const row of rows) {
    const statementDate = parseDate(row[mapping.date] || "");
    const amount = mapping.amount
      ? parseAmount(row[mapping.amount] || "")
      : Math.abs(parseAmount(row[mapping.credit] || "")) - Math.abs(parseAmount(row[mapping.debit] || ""));
    if (!statementDate || Math.abs(amount) < 0.005) {
      invalidCount += 1;
      const reason = !statementDate ? "Missing or unreadable date" : "Blank or zero amount";
      invalidReasons[reason] = (invalidReasons[reason] || 0) + 1;
      continue;
    }
    valid.push({ statement_date: statementDate, description: row[mapping.description] || "Bank statement line", reference: mapping.reference ? row[mapping.reference] || null : null, amount });
  }
  return { valid, invalidCount, invalidReasons };
}

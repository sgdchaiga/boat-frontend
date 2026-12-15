export type FinancialInputs = {
  revenue: number; costOfSales: number; operatingProfit: number; netProfit: number;
  currentAssets: number; inventory: number; currentLiabilities: number; totalAssets: number;
  totalEquity: number; totalDebt: number; financeCost: number; receivables: number; payables: number;
};
export type RatioResult = { id: string; label: string; value: number | null; format: "percent" | "number" | "days"; formula: string; source: string; note: string };
const divide = (numerator: number, denominator: number) => denominator === 0 ? null : numerator / denominator;
const percent = (numerator: number, denominator: number) => { const value = divide(numerator, denominator); return value === null ? null : value * 100; };

export function calculateFinancialRatios(input: FinancialInputs): RatioResult[] {
  return [
    { id: "gross_margin", label: "Gross profit margin", value: percent(input.revenue - input.costOfSales, input.revenue), format: "percent", formula: "(Revenue − Cost of sales) ÷ Revenue × 100", source: "Revenue, cost of sales", note: "Shows gross profitability before operating costs." },
    { id: "operating_margin", label: "Operating profit margin", value: percent(input.operatingProfit, input.revenue), format: "percent", formula: "Operating profit ÷ Revenue × 100", source: "Operating profit, revenue", note: "Shows operating profit earned from each unit of revenue." },
    { id: "net_margin", label: "Net profit margin", value: percent(input.netProfit, input.revenue), format: "percent", formula: "Net profit ÷ Revenue × 100", source: "Net profit, revenue", note: "Shows profit after all reported costs." },
    { id: "roa", label: "Return on assets", value: percent(input.netProfit, input.totalAssets), format: "percent", formula: "Net profit ÷ Total assets × 100", source: "Net profit, total assets", note: "Shows the return generated from reported assets." },
    { id: "roe", label: "Return on equity", value: percent(input.netProfit, input.totalEquity), format: "percent", formula: "Net profit ÷ Total equity × 100", source: "Net profit, total equity", note: "Shows the return attributable to equity." },
    { id: "current_ratio", label: "Current ratio", value: divide(input.currentAssets, input.currentLiabilities), format: "number", formula: "Current assets ÷ Current liabilities", source: "Current assets, current liabilities", note: "Measures short-term asset coverage of short-term obligations." },
    { id: "quick_ratio", label: "Quick ratio", value: divide(input.currentAssets - input.inventory, input.currentLiabilities), format: "number", formula: "(Current assets − Inventory) ÷ Current liabilities", source: "Current assets, inventory, current liabilities", note: "Measures liquidity excluding inventory." },
    { id: "debt_equity", label: "Debt-to-equity", value: divide(input.totalDebt, input.totalEquity), format: "number", formula: "Total debt ÷ Total equity", source: "Total debt, total equity", note: "Compares reported debt with equity." },
    { id: "interest_cover", label: "Interest coverage", value: divide(input.operatingProfit, input.financeCost), format: "number", formula: "Operating profit ÷ Finance cost", source: "Operating profit, finance cost", note: "Measures operating-profit coverage of finance costs." },
    { id: "receivable_days", label: "Receivable days", value: divide(input.receivables * 365, input.revenue), format: "days", formula: "Receivables ÷ Revenue × 365", source: "Receivables, revenue", note: "Estimated collection days based on the supplied period figures." },
    { id: "payable_days", label: "Payable days", value: divide(input.payables * 365, input.costOfSales), format: "days", formula: "Payables ÷ Cost of sales × 365", source: "Payables, cost of sales", note: "Estimated payment days based on the supplied period figures." },
  ];
}

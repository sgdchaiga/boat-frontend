import { supabase } from "./supabase";

export type FiscalDocumentType = "receipt" | "invoice" | "credit_note" | "debit_note";
export type FiscalLine = { productId?: string | null; description: string; quantity: number; unitPrice: number; discountAmount?: number; netAmount?: number; taxAmount?: number; grossAmount?: number; commodityCode?: string; goodsOrServiceId?: string; classification?: string; unitOfMeasureCode?: string; taxCategory?: string; vatRate?: number };
export type FiscalPayment = { paymentMethod: string; amount: number; reference?: string; paidAt?: string };
export type FiscalCustomer = { name?: string; tin?: string; address?: string; phone?: string; email?: string; buyerType?: "business" | "consumer" };

const toLine = (line: FiscalLine) => ({ product_id: line.productId ?? null, description: line.description, quantity: line.quantity, unit_price: line.unitPrice, discount_amount: line.discountAmount ?? 0, net_amount: line.netAmount ?? null, tax_amount: line.taxAmount ?? 0, gross_amount: line.grossAmount ?? null, commodity_code: line.commodityCode ?? null, goods_or_service_id: line.goodsOrServiceId ?? null, classification: line.classification ?? null, unit_of_measure_code: line.unitOfMeasureCode ?? null, tax_category: line.taxCategory ?? null, vat_rate: line.vatRate ?? null });

export async function evaluateFiscalisationRequirement(sourceModule: string, supplyEvent: string, documentType: FiscalDocumentType, eventDate?: string) {
  const { data, error } = await supabase.rpc("evaluate_fiscalisation_requirement", { p_source_module: sourceModule, p_supply_event: supplyEvent, p_document_type: documentType, p_event_date: eventDate ?? null });
  if (error) throw error;
  return data as { decision: "not_enabled" | "requires_review" | "required" | "not_required"; requires_fiscalisation: boolean | null; reason?: string; rule_id?: string };
}

export async function createFiscalDocumentDraft(args: { sourceModule: string; sourceTransactionId: string; documentType: FiscalDocumentType; supplyEvent: string; idempotencyKey: string; lines: FiscalLine[]; payments?: FiscalPayment[]; customer?: FiscalCustomer; currency?: string; exchangeRate?: number | null; hospitalityBranchId?: string | null; originalFiscalDocumentId?: string | null; snapshot?: Record<string, unknown> }) {
  const { data, error } = await supabase.rpc("create_fiscal_document_draft", {
    p_source_module: args.sourceModule, p_source_transaction_id: args.sourceTransactionId, p_document_type: args.documentType, p_supply_event: args.supplyEvent, p_idempotency_key: args.idempotencyKey,
    p_lines: args.lines.map(toLine), p_payments: (args.payments || []).map((payment) => ({ payment_method: payment.paymentMethod, amount: payment.amount, reference: payment.reference ?? null, paid_at: payment.paidAt ?? null })),
    p_customer: { name: args.customer?.name ?? null, tin: args.customer?.tin ?? null, address: args.customer?.address ?? null, phone: args.customer?.phone ?? null, email: args.customer?.email ?? null, buyer_type: args.customer?.buyerType ?? null },
    p_currency: args.currency ?? null, p_exchange_rate: args.exchangeRate ?? null, p_hospitality_branch_id: args.hospitalityBranchId ?? null, p_original_fiscal_document_id: args.originalFiscalDocumentId ?? null, p_snapshot: args.snapshot ?? {},
  });
  if (error) throw error;
  return data as string;
}

export async function queueFiscalDocument(fiscalDocumentId: string) {
  const { error } = await supabase.rpc("queue_fiscal_document", { p_fiscal_document_id: fiscalDocumentId });
  if (error) throw error;
}

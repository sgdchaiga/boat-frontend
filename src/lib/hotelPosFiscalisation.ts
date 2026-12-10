import { supabase } from "./supabase";

export type HotelPosFiscalisationResult = {
  decision: "not_enabled" | "requires_review" | "not_required" | "mapping_incomplete" | "queued";
  fiscal_document_id?: string;
  reason?: string;
};

/**
 * Creates an EFRIS draft/outbox record from a posted hotel POS order. The
 * caller chooses the supply event; this helper never treats payment itself as
 * the universal fiscalisation trigger.
 */
export async function finaliseHotelPosFiscalisation(args: {
  orderId: string;
  supplyEvent: string;
  documentType: "receipt" | "invoice";
  discountAmount?: number;
  customer?: { name?: string | null; tin?: string | null; address?: string | null; phone?: string | null; email?: string | null; buyerType?: "business" | "consumer" };
}): Promise<HotelPosFiscalisationResult> {
  const { data, error } = await supabase.rpc("finalize_hotel_pos_fiscalisation", {
    p_order_id: args.orderId,
    p_supply_event: args.supplyEvent,
    p_document_type: args.documentType,
    p_discount_amount: Math.max(0, Number(args.discountAmount || 0)),
    p_customer: {
      name: args.customer?.name ?? null,
      tin: args.customer?.tin ?? null,
      address: args.customer?.address ?? null,
      phone: args.customer?.phone ?? null,
      email: args.customer?.email ?? null,
      buyer_type: args.customer?.buyerType ?? "consumer",
    },
  });
  if (error) throw error;
  return data as HotelPosFiscalisationResult;
}

import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";

import { wakeJourneyWaits } from "./journeys";

/**
 * What a customer did with a campaign message, kept one row per action so the campaign report can show
 * it (the reply they wrote, the button they tapped, the link they opened, that they unsubscribed, the
 * form they filled in). Delivered / read / failed are timestamps on the recipient row itself.
 */
export type RecipientEventKind = "reply" | "button" | "link" | "opted_out" | "form" | "order";

export async function recordRecipientEvent(e: {
  teamId: string;
  campaignId: string;
  recipientId: string;
  kind: RecipientEventKind;
  detail?: string | null;
  /** Meta's id for the inbound message: the same delivery twice is stored once. */
  sourceId?: string | null;
}): Promise<void> {
  const detail = (e.detail ?? "").trim().slice(0, 500) || null;
  await getDb().execute(sql`
    insert into wa_recipient_events (team_id, campaign_id, recipient_id, kind, detail, source_id)
    values (${e.teamId}, ${e.campaignId}, ${e.recipientId}, ${e.kind}, ${detail}, ${e.sourceId ?? null})
    on conflict (recipient_id, kind, source_id) where source_id is not null do nothing
  `);
  // A journey may be waiting for exactly this reaction from this customer: wake it up.
  await wakeJourneyWaits({ teamId: e.teamId, recipientId: e.recipientId, kind: e.kind });
}

export type InboundOrder = {
  catalog_id?: string;
  text?: string;
  product_items?: { product_retailer_id?: string; quantity?: number | string; item_price?: number | string; currency?: string }[];
};

/**
 * One line describing the cart a customer sent from a catalog message: "3 items: sku_1 ×2, sku_2 ×1 · total QAR 45.00".
 * (Meta's `order` message: product_items[] with product_retailer_id, quantity, item_price, currency.)
 */
export function describeOrder(order: InboundOrder | undefined | null): string {
  const items = Array.isArray(order?.product_items) ? order!.product_items! : [];
  if (items.length === 0) return "Sent a cart";
  let total = 0;
  let priced = true;
  let currency = "";
  const parts = items.map((i) => {
    const qty = Number(i.quantity ?? 1) || 1;
    const price = Number(i.item_price);
    if (Number.isFinite(price)) total += price * qty;
    else priced = false;
    if (i.currency) currency = i.currency;
    return `${i.product_retailer_id ?? "item"} ×${qty}`;
  });
  const n = items.length;
  return `${n} item${n === 1 ? "" : "s"}: ${parts.join(", ")}${priced && currency ? ` · total ${currency} ${total.toFixed(2)}` : ""}${order?.text ? ` · note “${order.text}”` : ""}`;
}

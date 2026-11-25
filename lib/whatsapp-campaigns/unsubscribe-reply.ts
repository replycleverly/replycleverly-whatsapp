import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waSettings } from "@/lib/db/schema";

import { resolveWhatsAppConnection } from "./connection";
import { sendTextMessage } from "./meta-client";
import { pickUnsubscribeReply } from "./unsubscribe";

export type WaSettings = { unsubscribeReplyEnabled: boolean; unsubscribeReplyText: string | null };

/**
 * OFF by default: the business's AI agent already answers whatever a customer writes, STOP
 * included, so a second automatic message would usually be a double reply. Switch it on from
 * the Automations page for businesses that want a guaranteed, standard confirmation.
 */
export const DEFAULT_WA_SETTINGS: WaSettings = { unsubscribeReplyEnabled: false, unsubscribeReplyText: null };

export async function getWaSettings(teamId: string): Promise<WaSettings> {
  const [row] = await getDb().select().from(waSettings).where(eq(waSettings.teamId, teamId)).limit(1);
  return row
    ? { unsubscribeReplyEnabled: row.unsubscribeReplyEnabled, unsubscribeReplyText: row.unsubscribeReplyText }
    : DEFAULT_WA_SETTINGS;
}

/**
 * Confirm a STOP to the customer. Best effort and silent on failure: the customer is already
 * opted out, which is what matters, and a failed courtesy message must never break the
 * webhook. Called only when THIS delivery is what changed the contact to opted out, so
 * Meta redelivering the same webhook cannot send it twice.
 */
export async function sendUnsubscribeConfirmation(args: {
  teamId: string;
  connectionId: string;
  to: string;
  customerText: string;
}): Promise<"sent" | "disabled" | "failed"> {
  try {
    const s = await getWaSettings(args.teamId);
    if (!s.unsubscribeReplyEnabled) return "disabled";
    const resolved = await resolveWhatsAppConnection(args.teamId, args.connectionId);
    if (!resolved.ok) return "failed";
    const text = pickUnsubscribeReply(args.customerText, s.unsubscribeReplyText);
    const r = await sendTextMessage(resolved.connection.auth, resolved.connection.phoneNumberId, args.to, text);
    return r.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

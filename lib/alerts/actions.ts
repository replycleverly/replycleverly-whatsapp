"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { alerts } from "@/lib/db/schema";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { requireActionPermission } from "@/lib/access/route-guard";

export type ActionResult = { success: true } | { error: string };

type AlertType =
  | "TICKET_RAISED"
  | "HUMAN_REQUESTED"
  | "ANGRY_CUSTOMER"
  | "SLA_BREACH"
  | "NEW_REVIEW"
  | "OTHER"
  | "BOOKING_CONFIRMED"
  | "BOOKING_RESCHEDULED"
  | "BOOKING_CANCELLED";
type AlertSeverity = "INFO" | "WARNING" | "CRITICAL";

export async function markAlertReadAction(
  alertId: string,
): Promise<ActionResult> {
  const denied = await requireActionPermission("alerts.view");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  const db = getDb();
  await db
    .update(alerts)
    .set({ isRead: true, readAt: new Date() })
    .where(and(eq(alerts.id, alertId), eq(alerts.teamId, ctx.teamId)));
  // Layout revalidation refreshes the sidebar badge + header bell count.
  revalidatePath("/dashboard/alerts");
  revalidatePath("/dashboard", "layout");
  return { success: true };
}

export async function markAllAlertsReadAction(): Promise<ActionResult> {
  const denied = await requireActionPermission("alerts.view");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  const db = getDb();
  await db
    .update(alerts)
    .set({ isRead: true, readAt: new Date() })
    .where(and(eq(alerts.teamId, ctx.teamId), eq(alerts.isRead, false)));
  // Layout revalidation refreshes the sidebar badge + header bell count.
  revalidatePath("/dashboard/alerts");
  revalidatePath("/dashboard", "layout");
  return { success: true };
}

/**
 * Create an alert. Intended to be called by the AI/escalation pipeline
 * (e.g. when a conversation escalates, a human is requested, or anger is
 * detected) as well as from the UI for testing.
 */
export async function createAlertAction(input: {
  type: AlertType;
  title: string;
  body?: string | null;
  severity?: AlertSeverity;
  conversationId?: string | null;
  ticketId?: string | null;
  contactId?: string | null;
}): Promise<ActionResult> {
  const denied = await requireActionPermission("alerts.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  if (!input.title?.trim()) return { error: "Title is required." };

  const db = getDb();
  await db.insert(alerts).values({
    teamId: ctx.teamId,
    type: input.type,
    severity: input.severity ?? "INFO",
    title: input.title.trim(),
    body: input.body?.trim() || null,
    conversationId: input.conversationId ?? null,
    ticketId: input.ticketId ?? null,
    contactId: input.contactId ?? null,
  });
  // Layout revalidation refreshes the sidebar badge + header bell count.
  revalidatePath("/dashboard/alerts");
  revalidatePath("/dashboard", "layout");
  return { success: true };
}

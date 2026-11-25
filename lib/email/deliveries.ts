import "server-only";

import { and, desc, eq, inArray, like } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { emailDeliveries, type EmailDeliveryRow } from "@/lib/db/schema";

/**
 * The email delivery log: one row per email the product sends or was asked to
 * send (table email_deliveries). Every sender records its calls — sendTeamEmail
 * (the business's own SMTP), sendAccountEmail / sendSupportNotification
 * (ReplyCleverly's Resend / Web3Forms mail) and the widget worker's
 * no-agent notice — so this is the full history: what went out, what failed
 * and why, and what was never attempted. Read here for the Bookings page; the
 * rates and charts live in the separate admin app, which reads the same table.
 */

export const EMAIL_KINDS = [
  "ticket_alert",
  "ticket_created",
  "ticket_closed",
  "csat_request",
  "no_response",
  "escalation_alert",
  "smtp_test",
  "booking_confirmed",
  "booking_rescheduled",
  "booking_cancelled",
  // Personal questionnaire link after a ticket closes (lib/questionnaires/invitations.ts).
  "questionnaire_request",
  // Written by rc-widget-websocket (sendAgentWaitTimeoutEmail).
  "agent_wait_timeout",
  // ReplyCleverly's own mail (lib/support/notify.ts).
  "welcome",
  "billing_notice",
  "billing_receipt",
  "contact_form",
  "support_ticket",
  // Staff notification (rc-email-sender worker).
  "whatsapp_onboarding_request",
  "other",
] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

export type EmailDeliveryStatus = "sent" | "failed" | "not_sent";

/**
 * team_smtp = the business's own SMTP; resend / web3forms = platform mail;
 * cloudflare_email = staff notifications via the rc-email-sender worker.
 */
export type EmailProvider =
  | "team_smtp"
  | "resend"
  | "web3forms"
  | "cloudflare_email";

/** Which application sent the email. This app writes and reads "dashboard". */
export type EmailPlatform = "dashboard" | "admin";

/** What a send was about, so the log can say it. Every field optional. */
export type EmailDeliveryContext = {
  kind?: EmailKind;
  ticketId?: string | null;
  conversationId?: string | null;
  appointmentId?: string | null;
};

/**
 * Record one outcome. Best-effort: a log row is never worth failing (or
 * delaying the result of) an email, so errors are logged and swallowed.
 */
export async function recordEmailDelivery(input: {
  /** The business it was sent for; null for account / support-inbox mail. */
  teamId: string | null;
  organizationId?: string | null;
  provider?: EmailProvider;
  /** Defaults to "dashboard". */
  platform?: EmailPlatform;
  status: EmailDeliveryStatus;
  recipient?: string | null;
  subject?: string | null;
  error?: string | null;
  context?: EmailDeliveryContext;
}): Promise<void> {
  if (!isDbConfigured()) return;
  try {
    await getDb()
      .insert(emailDeliveries)
      .values({
        teamId: input.teamId,
        organizationId: input.organizationId ?? null,
        provider: input.provider ?? "team_smtp",
        platform: input.platform ?? "dashboard",
        kind: input.context?.kind ?? "other",
        status: input.status,
        recipient: input.recipient?.trim() || null,
        subject: input.subject?.trim().slice(0, 500) || null,
        error: input.error?.trim().slice(0, 1000) || null,
        ticketId: input.context?.ticketId ?? null,
        conversationId: input.context?.conversationId ?? null,
        appointmentId: input.context?.appointmentId ?? null,
      });
  } catch (error) {
    console.error("[email-deliveries] record failed", {
      teamId: input.teamId,
      organizationId: input.organizationId ?? null,
      kind: input.context?.kind ?? "other",
      status: input.status,
      error,
    });
  }
}

/**
 * The latest booking-notification email per appointment, for the Bookings
 * page. Keyed by appointment id; appointments with no email are absent.
 */
export async function getLatestBookingEmails(
  teamId: string,
  appointmentIds: string[],
): Promise<Map<string, EmailDeliveryRow>> {
  const latest = new Map<string, EmailDeliveryRow>();
  if (!isDbConfigured() || appointmentIds.length === 0) return latest;
  const rows = await getDb()
    .select()
    .from(emailDeliveries)
    .where(
      and(
        eq(emailDeliveries.teamId, teamId),
        eq(emailDeliveries.platform, "dashboard"),
        inArray(emailDeliveries.appointmentId, appointmentIds),
        like(emailDeliveries.kind, "booking_%"),
      ),
    )
    .orderBy(desc(emailDeliveries.id));
  for (const row of rows) {
    if (row.appointmentId && !latest.has(row.appointmentId)) {
      latest.set(row.appointmentId, row);
    }
  }
  return latest;
}

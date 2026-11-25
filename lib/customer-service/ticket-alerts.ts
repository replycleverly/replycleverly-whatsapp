import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { contacts, conversations, teams, tickets } from "@/lib/db/schema";
import { loadTeamSmtpSettings } from "@/lib/email/config";
import { sendTeamEmail } from "@/lib/email/send";

import {
  mergeEmailTemplates,
  renderEmailTemplate,
  templateBodyToHtml,
  templateFirstName,
} from "./email-templates";
import { mergeCustomerServiceConfig } from "./queries";

/**
 * Everything that should happen by email when a ticket is auto-created by the
 * AI: the internal team alert (Customer Service → Triggers & Alerts) and the
 * customer's "Ticket Created" confirmation (Customer Service → Email
 * Templates).
 *
 * Session-less on purpose: the only caller is the internal API route the chat
 * worker posts to, so there is no user context to scope by. Every input is
 * re-derived from the DB — recipients, toggles, templates and SMTP are read
 * here, never taken from the request body, and the ticket must belong to the
 * team. Both sends go over the business's OWN SMTP (`sendTeamEmail`); no SMTP
 * means no email, which is why the wizard disables those sections.
 *
 * Idempotent: each send stamps the ticket metadata (`teamAlertSentAt` /
 * `ticketCreatedEmailSentAt`) and is skipped if already stamped, so a webhook
 * retry that re-creates the same notification cannot double-mail anyone.
 */

type TeamAlertOutcome =
  | { sent: number; failed: number; recipients: number }
  | {
      skipped:
        | "alerts_disabled"
        | "no_recipients"
        | "smtp_not_configured"
        | "already_sent";
    };

type CustomerEmailOutcome =
  | { sent: true }
  | { sent: false; error: string }
  | {
      skipped:
        | "template_disabled"
        | "no_recipient"
        | "smtp_not_configured"
        | "already_sent";
    };

export type TicketRaisedNotifyResult =
  | { skipped: "db_unavailable" | "ticket_not_found" }
  | { team: TeamAlertOutcome; customer: CustomerEmailOutcome };

function appUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "https://app.replycleverly.com"
  );
}

/** Unique, non-empty, lowercase-deduped recipient list (input order kept). */
function normalizeRecipients(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = (raw ?? "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function dispatchTicketRaisedNotifications(input: {
  teamId: string;
  ticketId: string;
}): Promise<TicketRaisedNotifyResult> {
  if (!isDbConfigured()) return { skipped: "db_unavailable" };

  const db = getDb();

  // The ticket is the authorization check: a mismatched team_id means the
  // caller is asking us to email a team about someone else's ticket.
  const [row] = await db
    .select({
      reference: tickets.reference,
      subject: tickets.subject,
      description: tickets.description,
      channel: tickets.channel,
      priority: tickets.priority,
      metadata: tickets.metadata,
      contactName: contacts.name,
      contactEmail: contacts.email,
      guestEmail: conversations.guestEmail,
      teamName: teams.name,
      customerServiceConfig: teams.customerServiceConfig,
      storedEmailTemplates: teams.emailTemplates,
    })
    .from(tickets)
    .innerJoin(teams, eq(teams.id, tickets.teamId))
    .leftJoin(contacts, eq(contacts.id, tickets.contactId))
    .leftJoin(conversations, eq(conversations.id, tickets.conversationId))
    .where(
      and(
        eq(tickets.id, input.ticketId),
        eq(tickets.teamId, input.teamId),
        eq(tickets.isDeleted, false),
      ),
    )
    .limit(1);

  if (!row) return { skipped: "ticket_not_found" };

  const config = mergeCustomerServiceConfig(
    row.customerServiceConfig,
    row.storedEmailTemplates,
  );
  const templates = mergeEmailTemplates(
    row.storedEmailTemplates,
    row.customerServiceConfig,
  );
  const metadata = asRecord(row.metadata);
  const reference = row.reference ?? input.ticketId;
  const teamName = row.teamName ?? "your team";

  // One SMTP read serves both sends.
  const smtp = await loadTeamSmtpSettings(input.teamId);
  const smtpConfigured = Boolean(smtp.enabled && smtp.host && smtp.fromEmail);

  const team = await sendTeamAlert();
  const customer = await sendCustomerConfirmation();

  // Stamp whatever actually went out, in one write.
  const stamps: Record<string, unknown> = {};
  if ("sent" in team && team.sent > 0) {
    stamps.teamAlertSentAt = new Date().toISOString();
  }
  if ("sent" in customer && customer.sent === true) {
    stamps.ticketCreatedEmailSentAt = new Date().toISOString();
  }
  if (Object.keys(stamps).length > 0) {
    await db
      .update(tickets)
      .set({ metadata: { ...metadata, ...stamps } })
      .where(
        and(eq(tickets.id, input.ticketId), eq(tickets.teamId, input.teamId)),
      );
  }

  return { team, customer };

  /** Internal alert to the configured recipients. Not templated: it carries
   *  operational fields (priority, channel, reason, dashboard link) rather than
   *  customer-facing copy, and the config has no template for it. */
  async function sendTeamAlert(): Promise<TeamAlertOutcome> {
    if (typeof metadata.teamAlertSentAt === "string") {
      return { skipped: "already_sent" };
    }
    if (!config.triggersAlerts.emailAlertsEnabled) {
      return { skipped: "alerts_disabled" };
    }

    const recipients = normalizeRecipients(
      config.triggersAlerts.alertRecipients,
    );
    if (recipients.length === 0) return { skipped: "no_recipients" };
    if (!smtpConfigured) return { skipped: "smtp_not_configured" };

    const subject = `New ticket ${reference} — ${row.subject}`;
    const text = [
      `A new support ticket was created automatically by your AI agent.`,
      ``,
      `Ticket:   ${reference}`,
      `Priority: ${row.priority}`,
      `Channel:  ${row.channel ?? "web"}`,
      `Customer: ${row.contactName?.trim() || row.contactEmail?.trim() || "Unknown"}`,
      ``,
      `Summary:`,
      row.subject,
      ``,
      `Why it was raised:`,
      row.description?.trim() || "No reason recorded.",
      ``,
      `Open it in your ${teamName} dashboard:`,
      `${appUrl()}/dashboard/tickets?q=${encodeURIComponent(reference)}`,
      ``,
      `Only a human can close this ticket.`,
    ].join("\n");

    // One send per recipient so a single bad address never suppresses the rest.
    const results = await Promise.all(
      recipients.map((to) =>
        sendTeamEmail(
          input.teamId,
          { to, subject, text, html: templateBodyToHtml(text) },
          { kind: "ticket_alert", ticketId: input.ticketId },
        ),
      ),
    );

    const sent = results.filter((result) => result.sent).length;
    return { sent, failed: results.length - sent, recipients: recipients.length };
  }

  /** The owner's "Ticket Created" template, sent to the customer. */
  async function sendCustomerConfirmation(): Promise<CustomerEmailOutcome> {
    if (typeof metadata.ticketCreatedEmailSentAt === "string") {
      return { skipped: "already_sent" };
    }

    const template = templates.ticketCreated;
    if (!template.enabled) return { skipped: "template_disabled" };

    // Same precedence as the no-response cron: the linked contact, then the
    // conversation's guest email, then the address the widget captured.
    const metaGuestEmail =
      typeof metadata.guestEmail === "string" ? metadata.guestEmail : null;
    const recipient =
      row.contactEmail?.trim() ||
      row.guestEmail?.trim() ||
      metaGuestEmail?.trim() ||
      "";
    if (!recipient) return { skipped: "no_recipient" };
    if (!smtpConfigured) return { skipped: "smtp_not_configured" };

    const vars = {
      ticketId: reference,
      customerName: templateFirstName(row.contactName),
      supportTeamName: row.teamName ?? "Support Team",
      resolutionNote: "",
    };
    const body = renderEmailTemplate(template.body, vars);
    const result = await sendTeamEmail(
      input.teamId,
      {
        to: recipient,
        subject: renderEmailTemplate(template.subject, vars),
        text: body,
        html: templateBodyToHtml(body),
      },
      { kind: "ticket_created", ticketId: input.ticketId },
    );

    return result.sent
      ? { sent: true }
      : { sent: false, error: result.error ?? "Send failed." };
  }
}

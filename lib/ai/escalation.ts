import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { alerts, conversations, tickets } from "@/lib/db/schema";
import { hasAvailableAgent } from "@/lib/live-agents/assignment";
import { enqueueConversationForClaim } from "@/lib/conversations/do-messages";
import { resolveGroupForConversation } from "@/lib/agent-groups/routing";
import { sendTeamEmail } from "@/lib/email/send";
import type { SmtpSettings } from "@/lib/email/config";
import { dispatchWebhookEventByTeam } from "@/lib/integrations/dispatch";
import {
  findOpenTicketForConversation,
  isOneOpenTicketConflict,
} from "@/lib/tickets/open-ticket";

/** Internal alerts are always sent from this address. */
export const ALERT_FROM = "alert@replycleverly.com";

/**
 * Notification preferences applied when a ticket is auto-created. Sourced from
 * the business's Customer Service config and passed in by the caller (the AI
 * runtime), so the side-effects of raising a ticket — dashboard alert, team
 * email, customer confirmation email — all happen in one place regardless of
 * which channel or trigger caused the escalation.
 */
export type EscalationNotify = {
  /** Business / support team name, used in templates and from-name. */
  teamName?: string;
  /** The business's own SMTP settings (password-free). No SMTP enabled = no email is ever sent. */
  smtp?: SmtpSettings;
  /** Pop a dashboard bell notification (Customer Service → dashboardAlerts). */
  dashboardAlert?: boolean;
  /** Email the support team/owner (Customer Service → emailAlerts). */
  emailTeam?: boolean;
  /** Internal recipients for the team alert email. */
  teamRecipients?: string[];
  /** Email the customer a "ticket created" confirmation (template toggle). */
  emailCustomer?: boolean;
  /** The customer's email address (when known). */
  customerEmail?: string | null;
  /** The customer's name (when known). */
  customerName?: string | null;
  /** Customer "Ticket Created" template (subject + body with {variables}). */
  customerTemplate?: { subject: string; body: string };
};

export type EscalationResult =
  /** Handed to the team's human queue; waiting for an agent to claim it. */
  | { mode: "queued" }
  | {
      mode: "ticket";
      ticketId: string;
      reference: string | null;
      /** True when the customer confirmation email was actually sent. */
      customerEmailed: boolean;
    }
  | { mode: "none" };

/** Replace {variable} tokens in a template string. */
function fillTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? `{${key}}`);
}

/**
 * When the AI cannot resolve a conversation: hand it to the team's human queue
 * when at least one agent is available to claim it; otherwise immediately create
 * a ticket and raise an internal alert (from alert@replycleverly.com). This is
 * the core Customer Service guarantee — a customer who asked for a person is
 * never left with nothing.
 *
 * Conversations are never pushed onto an agent: queueing marks the conversation
 * as needing a human (it appears in the Unassigned inbox) and an agent claims it.
 */
export async function escalateConversation(input: {
  teamId: string;
  conversationId?: string | null;
  contactId?: string | null;
  reason: string;
  subject?: string;
  customerName?: string | null;
  /** Ticket-creation notification preferences (dashboard / team / customer). */
  notify?: EscalationNotify;
}): Promise<EscalationResult> {
  if (!isDbConfigured()) return { mode: "none" };
  const db = getDb();

  // 1) Admission gate: only queue when somebody can actually claim it.
  // Channel/label criteria may route to an agent group first; if that group has
  // nobody available the escalation spills over to the whole team pool.
  const groupId = input.conversationId
    ? await resolveGroupForConversation(input.teamId, input.conversationId)
    : null;
  let agentWaiting = await hasAvailableAgent(input.teamId, groupId);
  if (!agentWaiting && groupId) {
    agentWaiting = await hasAvailableAgent(input.teamId);
  }
  if (agentWaiting && input.conversationId) {
    // Custody moves to the humans: 'queued' takes the conversation out of the
    // AI Handled inbox and into Unassigned, and silences the bot in the chat
    // worker until an agent claims it.
    // Conditional on the AI still holding it: a conversation an agent has
    // already claimed must not be dragged back into the queue, and a second
    // request for a human must not produce a second waiting entry and a second
    // alert. Same guard the chat worker applies
    // (workers/rc-widget-websocket/utils/escalation.ts).
    const queued = await db
      .update(conversations)
      .set({
        assignmentStatus: "queued",
        escalationReason: input.reason,
        escalatedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, input.conversationId),
          isNull(conversations.assignedAgentId),
          eq(conversations.assignmentStatus, "none"),
        ),
      )
      .returning({ id: conversations.id });

    // Hand it to the chat worker's waiting queue: that starts the wait window
    // that ends in a ticket if nobody claims it, and alerts the team's agents.
    // Skipped when nothing moved — the conversation is already waiting or owned.
    if (queued[0]) {
      await enqueueConversationForClaim(
        input.teamId,
        input.conversationId,
        input.reason,
      );
    }
    return { mode: "queued" };
  }

  // 2) No agent available → create a ticket immediately + internal alert.
  // The reference and the "created by AI" timeline event are produced by DB
  // triggers (trg_tickets_set_reference / trg_tickets_log_creation).
  //
  // One open ticket per conversation, whoever raised it: when the conversation
  // already has one, that ticket IS the outcome — no second row, alert or email.
  const reuse = async (): Promise<EscalationResult | null> => {
    if (!input.conversationId) return null;
    const open = await findOpenTicketForConversation(
      input.teamId,
      input.conversationId,
    );
    return open
      ? {
          mode: "ticket",
          ticketId: open.id,
          reference: open.reference,
          customerEmailed: false,
        }
      : null;
  };
  const existing = await reuse();
  if (existing) return existing;

  let ticket: { id: string; reference: string | null } | undefined;
  try {
    [ticket] = await db
      .insert(tickets)
      .values({
        teamId: input.teamId,
        contactId: input.contactId ?? null,
        conversationId: input.conversationId ?? null,
        subject: input.subject ?? "AI could not resolve customer request",
        description: input.reason,
        status: "OPEN",
        priority: "HIGH",
        source: "ai_escalation",
        metadata: { createdByAi: true },
      })
      .returning({ id: tickets.id, reference: tickets.reference });
  } catch (error) {
    // Another writer opened a ticket for this conversation between the lookup
    // and the insert; the unique index refused ours. Use theirs.
    if (isOneOpenTicketConflict(error)) {
      const winner = await reuse();
      if (winner) return winner;
    }
    throw error;
  }
  const reference = ticket?.reference ?? "";

  // Fire ticket.created webhook (fire-and-forget; never blocks escalation).
  void dispatchWebhookEventByTeam(input.teamId, "ticket.created", {
    ticketId: ticket?.id ?? null,
    reference,
    subject: input.subject ?? null,
    status: "OPEN",
    priority: "HIGH",
    source: "ai_escalation",
    conversationId: input.conversationId ?? null,
    contactId: input.contactId ?? null,
  });

  const notify = input.notify ?? {};

  // a) Dashboard notification (bell + Alerts page). On by default unless the
  //    business has explicitly turned dashboard alerts off.
  if (notify.dashboardAlert !== false) {
    await db.insert(alerts).values({
      teamId: input.teamId,
      type: "TICKET_RAISED",
      severity: "WARNING",
      title: `New ticket ${reference}: ${input.subject ?? "AI raised a ticket"}`,
      body: input.reason,
      conversationId: input.conversationId ?? null,
      ticketId: ticket?.id ?? null,
      contactId: input.contactId ?? null,
      metadata: { from: ALERT_FROM, customerName: input.customerName ?? null },
    });
  }

  // b) Team / owner email alert (Customer Service → emailAlerts). Sent via the
  //    business's own SMTP to the configured recipients.
  const recipients = (notify.teamRecipients ?? []).filter((r) => r.trim());
  if (notify.emailTeam && notify.smtp?.enabled && recipients.length > 0) {
    const teamName = notify.teamName || "your team";
    const subject = `New ticket ${reference} — ${input.subject ?? "AI raised a ticket"}`;
    const lines = [
      `A new support ticket has been created automatically.`,
      ``,
      `Ticket: ${reference}`,
      `Customer: ${input.customerName ?? "Unknown"}`,
      `Reason: ${input.reason}`,
      ``,
      `Open your ${teamName} dashboard to respond.`,
    ];
    // Send to each recipient (independent failures never block the others).
    await Promise.all(
      recipients.map((to) =>
        sendTeamEmail(
          input.teamId,
          { to, subject, text: lines.join("\n") },
          { kind: "escalation_alert", ticketId: ticket?.id ?? null, conversationId: input.conversationId ?? null },
        ),
      ),
    );
  }

  // c) Customer confirmation email (Ticket Created template toggle). Tells the
  //    customer their ticket number, via the business's own SMTP.
  let customerEmailed = false;
  if (
    notify.emailCustomer &&
    notify.smtp?.enabled &&
    notify.customerEmail &&
    notify.customerTemplate
  ) {
    const vars: Record<string, string> = {
      ticket_id: reference,
      customer_name: notify.customerName ?? "there",
      support_team_name: notify.teamName ?? "our team",
      resolution_note: "",
    };
    const result = await sendTeamEmail(
      input.teamId,
      {
        to: notify.customerEmail,
        subject: fillTemplate(notify.customerTemplate.subject, vars),
        text: fillTemplate(notify.customerTemplate.body, vars),
      },
      { kind: "ticket_created", ticketId: ticket?.id ?? null, conversationId: input.conversationId ?? null },
    );
    customerEmailed = result.sent;
  }

  return {
    mode: "ticket",
    ticketId: ticket?.id ?? "",
    reference,
    customerEmailed,
  };
}

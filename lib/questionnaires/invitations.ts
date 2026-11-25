import "server-only";

import { randomBytes } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  contacts,
  conversations,
  questionnaireAutomations,
  questionnaireInvitations,
  questionnaires,
  teams,
  tickets,
  type QuestionnaireAutomationRow,
  type QuestionnaireInvitationRow,
  type QuestionnaireRow,
} from "@/lib/db/schema";
import { postTrustedConversationMessage } from "@/lib/conversations/do-messages";
import {
  templateBodyToHtml,
  templateFirstName,
} from "@/lib/customer-service/email-templates";
import { loadTeamSmtpSettings } from "@/lib/email/config";
import { sendTeamEmail } from "@/lib/email/send";

import {
  DEFAULT_CHAT_MESSAGE,
  DEFAULT_EMAIL_MESSAGE,
  DEFAULT_EMAIL_SUBJECT,
  publicQuestionnairePath,
  type AutomationTrigger,
  type InvitationChannel,
  type InvitationTrigger,
} from "./definitions";
import { checkQuestionnaireGate } from "./gate";

/**
 * Personal questionnaire links ("invitations") and the automatic sends.
 *
 * An invitation is ONE send to ONE customer. Its token is the link they get,
 * so the answer comes back tied to the conversation / ticket / contact it was
 * sent for, and it can only be answered once.
 *
 * Every send here is best-effort and never throws: the automatic ones run
 * after a resolve or a ticket close has already committed, and a questionnaire
 * that couldn't go out must never undo or block that.
 */

function appUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "https://app.replycleverly.com"
  ).replace(/\/+$/, "");
}

export function invitationUrl(token: string): string {
  return `${appUrl()}${publicQuestionnairePath(token)}`;
}

function newToken(): string {
  return randomBytes(18).toString("base64url");
}

type TemplateVars = {
  customerName: string;
  businessName: string;
  questionnaire: string;
  ticketId: string;
};

/** Fill the single-brace placeholders (same style as the ticket templates). */
export function renderQuestionnaireTemplate(
  text: string,
  vars: TemplateVars,
): string {
  return text
    .split("{customer_name}")
    .join(vars.customerName)
    .split("{business_name}")
    .join(vars.businessName)
    .split("{questionnaire}")
    .join(vars.questionnaire)
    .split("{ticket_id}")
    .join(vars.ticketId)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The chat message: the business's words, then the link on its own line. */
export function buildChatInvitationMessage(
  message: string | null | undefined,
  vars: TemplateVars,
  url: string,
): string {
  const intro = renderQuestionnaireTemplate(
    message?.trim() || DEFAULT_CHAT_MESSAGE,
    vars,
  );
  return `${intro}\n${url}`;
}

/** A questionnaire that may be sent right now: live and published. */
async function loadSendableQuestionnaire(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireRow | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(questionnaires)
    .where(
      and(
        eq(questionnaires.id, questionnaireId),
        eq(questionnaires.teamId, teamId),
        eq(questionnaires.isDeleted, false),
        eq(questionnaires.status, "published"),
      ),
    )
    .limit(1);
  return row ?? null;
}

type NewInvitation = {
  questionnaireId: string;
  teamId: string;
  channel: InvitationChannel;
  trigger: InvitationTrigger;
  conversationId?: string | null;
  ticketId?: string | null;
  contactId?: string | null;
  recipientEmail?: string | null;
  sentBy?: string | null;
};

/**
 * Insert an invitation. For automatic triggers a second insert for the same
 * conversation / ticket hits a partial unique index and inserts nothing — that
 * index, not a read-then-write, is what makes the automations send once.
 * Returns null when nothing was inserted.
 */
export async function insertInvitation(
  input: NewInvitation,
): Promise<QuestionnaireInvitationRow | null> {
  const db = getDb();
  const rows = await db
    .insert(questionnaireInvitations)
    .values({
      questionnaireId: input.questionnaireId,
      teamId: input.teamId,
      token: newToken(),
      channel: input.channel,
      trigger: input.trigger,
      conversationId: input.conversationId ?? null,
      ticketId: input.ticketId ?? null,
      contactId: input.contactId ?? null,
      recipientEmail: input.recipientEmail ?? null,
      sentBy: input.sentBy ?? null,
      status: "pending",
    })
    .onConflictDoNothing()
    .returning();
  return rows[0] ?? null;
}

export async function markInvitationSent(
  invitationId: string,
  teamId: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(questionnaireInvitations)
    .set({ status: "sent", sentAt: new Date(), error: null })
    .where(
      and(
        eq(questionnaireInvitations.id, invitationId),
        eq(questionnaireInvitations.teamId, teamId),
      ),
    );
}

export async function markInvitationFailed(
  invitationId: string,
  teamId: string,
  error: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(questionnaireInvitations)
    .set({ status: "failed", error: error.slice(0, 500) })
    .where(
      and(
        eq(questionnaireInvitations.id, invitationId),
        eq(questionnaireInvitations.teamId, teamId),
      ),
    );
}

/** The configured automation for a trigger, when it is switched on. */
async function loadEnabledAutomation(
  teamId: string,
  trigger: AutomationTrigger,
): Promise<QuestionnaireAutomationRow | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(questionnaireAutomations)
    .where(
      and(
        eq(questionnaireAutomations.teamId, teamId),
        eq(questionnaireAutomations.trigger, trigger),
      ),
    )
    .limit(1);
  if (!row || !row.isEnabled || !row.questionnaireId) return null;
  return row;
}

export type AutoSendOutcome =
  | { sent: true }
  | {
      sent: false;
      skipped:
        | "db_unavailable"
        | "not_configured"
        | "feature_off"
        | "questionnaire_unavailable"
        | "not_found"
        | "not_a_chat"
        | "already_sent"
        | "no_recipient"
        | "smtp_not_configured"
        | "send_failed"
        | "error";
    };

export type PreparedChatSend =
  | { ok: true; invitationId: string; message: string }
  | { ok: false; skipped: Exclude<AutoSendOutcome, { sent: true }>["skipped"] };

/**
 * THE rule for the "conversation ended" questionnaire, shared by both ways a
 * chat ends:
 *
 *   • an agent presses Resolve in the dashboard
 *     (sendQuestionnaireAfterConversationResolved, below), and
 *   • a chat the AI handled alone winds down in the chat worker, which asks
 *     through POST /api/internal/questionnaires/conversation-ended and posts
 *     the message from inside the conversation itself.
 *
 * Checks the automation is on, both questionnaires switches are on, the chosen
 * questionnaire is published, and the conversation is a private chat (never a
 * public comment). Then creates the personal link — at most one per
 * conversation for this trigger, enforced by a partial unique index, so a chat
 * the AI wound down and an agent later resolved still gets it once — and
 * returns the message text. The caller delivers it and settles the outcome.
 */
export async function prepareConversationEndedQuestionnaire(
  teamId: string,
  conversationId: string,
): Promise<PreparedChatSend> {
  if (!isDbConfigured()) return { ok: false, skipped: "db_unavailable" };

  try {
    const automation = await loadEnabledAutomation(
      teamId,
      "conversation_resolved",
    );
    if (!automation?.questionnaireId) {
      return { ok: false, skipped: "not_configured" };
    }

    const gate = await checkQuestionnaireGate(teamId);
    if (!gate.allowed) return { ok: false, skipped: "feature_off" };

    const questionnaire = await loadSendableQuestionnaire(
      teamId,
      automation.questionnaireId,
    );
    if (!questionnaire) {
      return { ok: false, skipped: "questionnaire_unavailable" };
    }

    const db = getDb();
    const [conversation] = await db
      .select({
        id: conversations.id,
        kind: conversations.kind,
        contactId: conversations.contactId,
        contactName: contacts.name,
        teamName: teams.name,
      })
      .from(conversations)
      .innerJoin(teams, eq(teams.id, conversations.teamId))
      .leftJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.teamId, teamId),
        ),
      )
      .limit(1);
    if (!conversation) return { ok: false, skipped: "not_found" };
    if (conversation.kind !== "message") {
      return { ok: false, skipped: "not_a_chat" };
    }

    const invitation = await insertInvitation({
      questionnaireId: questionnaire.id,
      teamId,
      channel: "chat",
      trigger: "conversation_resolved",
      conversationId: conversation.id,
      contactId: conversation.contactId,
    });
    if (!invitation) return { ok: false, skipped: "already_sent" };

    return {
      ok: true,
      invitationId: invitation.id,
      message: buildChatInvitationMessage(
        automation.message,
        {
          customerName: templateFirstName(conversation.contactName),
          businessName: conversation.teamName ?? "us",
          questionnaire: questionnaire.title,
          ticketId: "",
        },
        invitationUrl(invitation.token),
      ),
    };
  } catch (error) {
    console.error("[questionnaires] prepare conversation-ended send failed", error);
    return { ok: false, skipped: "error" };
  }
}

/**
 * Record whether a prepared "conversation ended" send was delivered. Only a
 * still-pending automatic invitation of this business can be settled, so a
 * repeated or forged call changes nothing.
 */
export async function settleConversationEndedInvitation(
  teamId: string,
  invitationId: string,
  delivered: boolean,
  error?: string | null,
): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(questionnaireInvitations)
    .set(
      delivered
        ? { status: "sent", sentAt: new Date(), error: null }
        : {
            status: "failed",
            error: (error?.trim() || "The message could not be delivered.").slice(0, 500),
          },
    )
    .where(
      and(
        eq(questionnaireInvitations.id, invitationId),
        eq(questionnaireInvitations.teamId, teamId),
        eq(questionnaireInvitations.trigger, "conversation_resolved"),
        eq(questionnaireInvitations.status, "pending"),
      ),
    )
    .returning({ id: questionnaireInvitations.id });
  return rows.length > 0;
}

/**
 * After an agent resolves a conversation in the dashboard: post the configured
 * questionnaire link in the chat. Called BEFORE the CSAT question is posted,
 * so CSAT stays the last message and the customer's next reply is still read
 * as the rating.
 */
export async function sendQuestionnaireAfterConversationResolved(
  teamId: string,
  conversationId: string,
): Promise<AutoSendOutcome> {
  const prepared = await prepareConversationEndedQuestionnaire(
    teamId,
    conversationId,
  );
  if (!prepared.ok) return { sent: false, skipped: prepared.skipped };

  try {
    // Through the chat worker, so the customer actually receives it on their
    // channel. No direct-insert fallback (unlike CSAT): a link the customer
    // never saw is recorded as failed rather than as sent.
    const messageId = await postTrustedConversationMessage(
      teamId,
      conversationId,
      prepared.message,
      "bot",
    );
    await settleConversationEndedInvitation(
      teamId,
      prepared.invitationId,
      Boolean(messageId),
      messageId ? null : "The chat service could not deliver the message.",
    );
    return messageId ? { sent: true } : { sent: false, skipped: "send_failed" };
  } catch (error) {
    console.error("[questionnaires] send after resolve failed", error);
    return { sent: false, skipped: "error" };
  }
}

/**
 * After a ticket first becomes RESOLVED or CLOSED: email the configured
 * questionnaire link to the customer through the business's SMTP. Sent
 * alongside the ticket CSAT email, never instead of it.
 */
export async function sendQuestionnaireAfterTicketClosed(
  teamId: string,
  ticketId: string,
): Promise<AutoSendOutcome> {
  if (!isDbConfigured()) return { sent: false, skipped: "db_unavailable" };

  try {
    const automation = await loadEnabledAutomation(teamId, "ticket_closed");
    if (!automation?.questionnaireId) {
      return { sent: false, skipped: "not_configured" };
    }

    const gate = await checkQuestionnaireGate(teamId);
    if (!gate.allowed) return { sent: false, skipped: "feature_off" };

    const questionnaire = await loadSendableQuestionnaire(
      teamId,
      automation.questionnaireId,
    );
    if (!questionnaire) {
      return { sent: false, skipped: "questionnaire_unavailable" };
    }

    const db = getDb();
    const [ticket] = await db
      .select({
        id: tickets.id,
        reference: tickets.reference,
        contactId: tickets.contactId,
        conversationId: tickets.conversationId,
        contactEmail: contacts.email,
        contactName: contacts.name,
        guestEmail: conversations.guestEmail,
        teamName: teams.name,
      })
      .from(tickets)
      .innerJoin(teams, eq(teams.id, tickets.teamId))
      .leftJoin(contacts, eq(contacts.id, tickets.contactId))
      .leftJoin(conversations, eq(conversations.id, tickets.conversationId))
      .where(
        and(
          eq(tickets.id, ticketId),
          eq(tickets.teamId, teamId),
          eq(tickets.isDeleted, false),
        ),
      )
      .limit(1);
    if (!ticket) return { sent: false, skipped: "not_found" };

    const recipient =
      ticket.contactEmail?.trim() || ticket.guestEmail?.trim() || "";
    if (!recipient) return { sent: false, skipped: "no_recipient" };

    const smtp = await loadTeamSmtpSettings(teamId);
    if (!(smtp.enabled && smtp.host && smtp.fromEmail)) {
      return { sent: false, skipped: "smtp_not_configured" };
    }

    const invitation = await insertInvitation({
      questionnaireId: questionnaire.id,
      teamId,
      channel: "email",
      trigger: "ticket_closed",
      ticketId: ticket.id,
      conversationId: ticket.conversationId,
      contactId: ticket.contactId,
      recipientEmail: recipient,
    });
    if (!invitation) return { sent: false, skipped: "already_sent" };

    const vars: TemplateVars = {
      customerName: templateFirstName(ticket.contactName),
      businessName: ticket.teamName ?? "our team",
      questionnaire: questionnaire.title,
      ticketId: ticket.reference ?? ticket.id,
    };
    const url = invitationUrl(invitation.token);
    const subject = renderQuestionnaireTemplate(
      automation.subject?.trim() || DEFAULT_EMAIL_SUBJECT,
      vars,
    );
    const body = renderQuestionnaireTemplate(
      automation.message?.trim() || DEFAULT_EMAIL_MESSAGE,
      vars,
    );
    const button = `<div style="margin-top:20px"><a href="${url}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#111827;color:#ffffff;font-weight:600;text-decoration:none">Answer the questions</a></div><p style="margin-top:12px;font-size:12px;color:#6b7280">Or open this link: ${url}</p>`;

    const result = await sendTeamEmail(
      teamId,
      {
        to: recipient,
        subject,
        html: `${templateBodyToHtml(body)}${button}`,
        text: `${body}\n\n${url}`,
      },
      {
        kind: "questionnaire_request",
        ticketId: ticket.id,
        conversationId: ticket.conversationId,
      },
    );

    if (!result.sent) {
      await markInvitationFailed(
        invitation.id,
        teamId,
        result.error ?? "The email could not be sent.",
      );
      return { sent: false, skipped: "send_failed" };
    }

    await markInvitationSent(invitation.id, teamId);
    return { sent: true };
  } catch (error) {
    console.error("[questionnaires] send after ticket close failed", error);
    return { sent: false, skipped: "error" };
  }
}

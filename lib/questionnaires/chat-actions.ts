"use server";

import { and, asc, eq } from "drizzle-orm";

import { requireActionPermission } from "@/lib/access/route-guard";
import { getDb, isDbConfigured } from "@/lib/db";
import {
  contacts,
  conversations,
  questionnaireInvitations,
  questionnaires,
  teams,
} from "@/lib/db/schema";
import { templateFirstName } from "@/lib/customer-service/email-templates";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { checkQuestionnaireGate } from "./gate";
import {
  buildChatInvitationMessage,
  insertInvitation,
  invitationUrl,
  markInvitationFailed,
  markInvitationSent,
} from "./invitations";

/**
 * "Send questionnaire" from the conversation composer.
 *
 * Three steps, because the message itself goes out through the same path as
 * any agent reply (the browser posts it to the chat worker, which is what
 * enforces that only the conversation's owner may reply):
 *
 *   1. prepareChatQuestionnaire — checks everything, creates the personal link
 *      (status pending) and returns the message text.
 *   2. the composer sends that text as the agent.
 *   3. confirmChatQuestionnaireSent / failChatQuestionnaire records the result.
 *
 * Gated on conversations.manage (it is a reply to a customer), NOT on
 * questionnaire.* — an agent can send a questionnaire the business published
 * without being allowed to edit questionnaires.
 */

const SEND_DENIED = "You do not have permission to reply to conversations.";

export type SendableQuestionnaire = { id: string; title: string };

export type SendableQuestionnairesResult =
  | { ok: true; questionnaires: SendableQuestionnaire[] }
  | { ok: false; message: string };

type AgentScope = { teamId: string; agentId: string };

async function resolveAgentScope(
  teamId: string,
): Promise<AgentScope | { error: string }> {
  if (!isDbConfigured()) return { error: "Database is not configured." };

  const denied = await requireActionPermission("conversations.manage");
  if (denied) return { error: SEND_DENIED };

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return { error: teamScope.error };

  return { teamId: teamScope.teamId, agentId: teamScope.profileUserId };
}

/** Published questionnaires an agent may send in this business. */
export async function fetchSendableQuestionnaires(
  teamId: string,
): Promise<SendableQuestionnairesResult> {
  const scope = await resolveAgentScope(teamId);
  if ("error" in scope) return { ok: false, message: scope.error };

  const gate = await checkQuestionnaireGate(scope.teamId);
  if (!gate.allowed) return { ok: false, message: gate.reason };

  const db = getDb();
  const rows = await db
    .select({ id: questionnaires.id, title: questionnaires.title })
    .from(questionnaires)
    .where(
      and(
        eq(questionnaires.teamId, scope.teamId),
        eq(questionnaires.isDeleted, false),
        eq(questionnaires.status, "published"),
      ),
    )
    .orderBy(asc(questionnaires.title))
    .limit(100);

  return { ok: true, questionnaires: rows };
}

export type PrepareChatQuestionnaireResult =
  | { ok: true; invitationId: string; message: string }
  | { ok: false; message: string };

export async function prepareChatQuestionnaire(
  teamId: string,
  conversationId: string,
  questionnaireId: string,
): Promise<PrepareChatQuestionnaireResult> {
  const scope = await resolveAgentScope(teamId);
  if ("error" in scope) return { ok: false, message: scope.error };

  const gate = await checkQuestionnaireGate(scope.teamId);
  if (!gate.allowed) return { ok: false, message: gate.reason };

  const db = getDb();
  const [questionnaire] = await db
    .select({
      id: questionnaires.id,
      title: questionnaires.title,
      status: questionnaires.status,
    })
    .from(questionnaires)
    .where(
      and(
        eq(questionnaires.id, questionnaireId),
        eq(questionnaires.teamId, scope.teamId),
        eq(questionnaires.isDeleted, false),
      ),
    )
    .limit(1);
  if (!questionnaire) {
    return { ok: false, message: "That questionnaire no longer exists." };
  }
  if (questionnaire.status !== "published") {
    return {
      ok: false,
      message:
        "That questionnaire isn't accepting responses. Publish it in Questionnaires first.",
    };
  }

  const [conversation] = await db
    .select({
      id: conversations.id,
      kind: conversations.kind,
      status: conversations.status,
      assignedAgentId: conversations.assignedAgentId,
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
        eq(conversations.teamId, scope.teamId),
      ),
    )
    .limit(1);
  if (!conversation) {
    return { ok: false, message: "Conversation not found." };
  }
  // A comment is public: a personal link would be posted for everyone to see.
  if (conversation.kind !== "message") {
    return {
      ok: false,
      message: "Questionnaires can't be sent in a public comment thread.",
    };
  }
  if (conversation.status === "resolved") {
    return {
      ok: false,
      message: "This conversation is resolved, so nothing more can be sent in it.",
    };
  }
  // Same rule the chat worker applies to every reply; checked here too so the
  // link isn't created for a message that would be refused.
  if (conversation.assignedAgentId !== scope.agentId) {
    return {
      ok: false,
      message: "Claim this conversation before sending a questionnaire.",
    };
  }

  const invitation = await insertInvitation({
    questionnaireId: questionnaire.id,
    teamId: scope.teamId,
    channel: "chat",
    trigger: "manual",
    conversationId: conversation.id,
    contactId: conversation.contactId,
    sentBy: scope.agentId,
  });
  if (!invitation) {
    return { ok: false, message: "Couldn't create the link. Please try again." };
  }

  return {
    ok: true,
    invitationId: invitation.id,
    message: buildChatInvitationMessage(
      null,
      {
        customerName: templateFirstName(conversation.contactName),
        businessName: conversation.teamName ?? "us",
        questionnaire: questionnaire.title,
        ticketId: "",
      },
      invitationUrl(invitation.token),
    ),
  };
}

/** Only the agent who prepared a pending invitation may settle it. */
async function loadOwnPendingInvitation(scope: AgentScope, invitationId: string) {
  const db = getDb();
  const [row] = await db
    .select({ id: questionnaireInvitations.id })
    .from(questionnaireInvitations)
    .where(
      and(
        eq(questionnaireInvitations.id, invitationId),
        eq(questionnaireInvitations.teamId, scope.teamId),
        eq(questionnaireInvitations.sentBy, scope.agentId),
        eq(questionnaireInvitations.status, "pending"),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function confirmChatQuestionnaireSent(
  teamId: string,
  invitationId: string,
): Promise<{ ok: boolean }> {
  const scope = await resolveAgentScope(teamId);
  if ("error" in scope) return { ok: false };
  const row = await loadOwnPendingInvitation(scope, invitationId);
  if (!row) return { ok: false };
  await markInvitationSent(row.id, scope.teamId);
  return { ok: true };
}

export async function failChatQuestionnaire(
  teamId: string,
  invitationId: string,
  reason: string,
): Promise<{ ok: boolean }> {
  const scope = await resolveAgentScope(teamId);
  if ("error" in scope) return { ok: false };
  const row = await loadOwnPendingInvitation(scope, invitationId);
  if (!row) return { ok: false };
  await markInvitationFailed(
    row.id,
    scope.teamId,
    typeof reason === "string" && reason ? reason : "The message was not sent.",
  );
  return { ok: true };
}

"use server";

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  questionnaireInvitations,
  questionnaireResponses,
} from "@/lib/db/schema";

import { checkQuestionnaireGate } from "./gate";
import { getQuestionnaireByToken } from "./queries";
import { collectQuestions, isPastCloseDate, splitStored } from "./settings";
import type { PublicSubmitResult } from "./types";
import { normalizeSubmission } from "./validation";

const NOT_ACCEPTING =
  "This questionnaire is not accepting responses right now.";

const ALREADY_ANSWERED =
  "This link has already been used to answer. Thank you!";

/** Postgres unique_violation — the one-response-per-invitation index. */
function isUniqueViolation(error: unknown): boolean {
  const code =
    (error as { code?: string })?.code ??
    (error as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

/**
 * Submit an answer to a public questionnaire. Unauthenticated by design — the
 * unguessable token in the link is the only credential — so everything is
 * re-checked here: the questionnaire is published, both switches are on, and
 * every answer matches the CURRENT questions (not whatever the browser sent).
 *
 * A personal link (invitation) attributes the response to the conversation /
 * ticket / contact it was sent for, and can be answered once: the unique index
 * on questionnaire_responses.invitation_id decides a race, not a prior read.
 *
 * `website` is a honeypot: a field hidden from people, which simple bots fill
 * in. A filled honeypot is answered with a normal success and nothing stored,
 * so the bot learns nothing.
 */
export async function submitQuestionnaireResponse(
  token: string,
  answers: unknown,
  website?: string,
): Promise<PublicSubmitResult> {
  if (typeof token !== "string") {
    return { ok: false, error: NOT_ACCEPTING };
  }

  const found = await getQuestionnaireByToken(token);
  if (!found || found.row.status !== "published") {
    return { ok: false, error: NOT_ACCEPTING };
  }

  const { row, invitation } = found;
  if (invitation?.respondedAt) {
    return { ok: false, error: ALREADY_ANSWERED };
  }

  if (typeof website === "string" && website.trim() !== "") {
    return { ok: true, thankYouMessage: row.thankYouMessage };
  }

  const gate = await checkQuestionnaireGate(row.teamId);
  if (!gate.allowed) {
    return { ok: false, error: NOT_ACCEPTING };
  }

  const { questions: formQuestions, settings } = splitStored(row.questions);
  if (isPastCloseDate(settings)) {
    return { ok: false, error: NOT_ACCEPTING };
  }

  // The contact details the form asks for are validated and stored like any
  // other answer, under c_<field id>, ahead of the questions.
  const questions = [...collectQuestions(settings), ...formQuestions];
  const result = normalizeSubmission(questions, answers);
  if ("error" in result) {
    return { ok: false, error: result.error, fieldErrors: result.fieldErrors };
  }

  try {
    const db = getDb();
    await db.transaction(async (tx) => {
      await tx.insert(questionnaireResponses).values({
        questionnaireId: row.id,
        teamId: row.teamId,
        answers: result.answers,
        questionsSnapshot: questions,
        source: invitation?.channel ?? "link",
        invitationId: invitation?.id ?? null,
        conversationId: invitation?.conversationId ?? null,
        ticketId: invitation?.ticketId ?? null,
        contactId: invitation?.contactId ?? null,
      });

      if (invitation) {
        await tx
          .update(questionnaireInvitations)
          .set({ respondedAt: new Date() })
          .where(
            and(
              eq(questionnaireInvitations.id, invitation.id),
              isNull(questionnaireInvitations.respondedAt),
            ),
          );
      }
    });
  } catch (error) {
    if (invitation && isUniqueViolation(error)) {
      return { ok: false, error: ALREADY_ANSWERED };
    }
    console.error("[questionnaires] response insert failed", error);
    return {
      ok: false,
      error: "Your answers couldn't be sent. Please try again.",
    };
  }

  return { ok: true, thankYouMessage: row.thankYouMessage };
}

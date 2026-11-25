import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { questionnaireAutomations, questionnaires } from "@/lib/db/schema";
import { loadTeamSmtpSettings } from "@/lib/email/config";

import { AUTOMATION_TRIGGERS } from "./definitions";
import {
  isAccessError,
  resolveQuestionnaireAccess,
} from "./queries";
import type {
  QuestionnaireAutomationsData,
  QuestionnaireAutomationView,
  QuestionnairePageError,
} from "./types";

/**
 * The Automatic sending card: one row per trigger (missing row = off), the
 * published questionnaires it can point at, and whether the business can send
 * email at all — the ticket automation silently has nothing to send through
 * without SMTP, so the page says so instead.
 */
export async function getQuestionnaireAutomationsData(
  teamId: string,
): Promise<QuestionnaireAutomationsData | QuestionnairePageError> {
  const access = await resolveQuestionnaireAccess(teamId);
  if (isAccessError(access)) return access;

  const db = getDb();
  const [rows, all, smtp] = await Promise.all([
    db
      .select()
      .from(questionnaireAutomations)
      .where(eq(questionnaireAutomations.teamId, access.teamId)),
    db
      .select({
        id: questionnaires.id,
        title: questionnaires.title,
        status: questionnaires.status,
      })
      .from(questionnaires)
      .where(
        and(
          eq(questionnaires.teamId, access.teamId),
          eq(questionnaires.isDeleted, false),
        ),
      )
      .orderBy(asc(questionnaires.title)),
    loadTeamSmtpSettings(access.teamId).catch(() => null),
  ]);

  const byId = new Map(all.map((q) => [q.id, q]));
  const automations: QuestionnaireAutomationView[] = AUTOMATION_TRIGGERS.map(
    (trigger) => {
      const row = rows.find((r) => r.trigger === trigger);
      const chosen = row?.questionnaireId ? byId.get(row.questionnaireId) : undefined;
      return {
        trigger,
        isEnabled: row?.isEnabled ?? false,
        // A soft-deleted questionnaire reads as "none chosen".
        questionnaireId: chosen ? chosen.id : null,
        questionnaireTitle: chosen?.title ?? null,
        questionnairePublished: chosen?.status === "published",
        message: row?.message ?? null,
        subject: row?.subject ?? null,
      };
    },
  );

  return {
    canManage: access.canManage,
    automations,
    options: all
      .filter((q) => q.status === "published")
      .map((q) => ({ id: q.id, title: q.title })),
    emailReady: Boolean(smtp?.enabled && smtp.host && smtp.fromEmail),
  };
}

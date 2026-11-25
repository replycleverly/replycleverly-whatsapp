"use server";

import { randomBytes } from "node:crypto";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  questionnaireAutomations,
  questionnaires,
  teams,
} from "@/lib/db/schema";
import { loadBusinessAccessContext } from "@/lib/business/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  answerableQuestions,
  AUTOMATION_LIMITS,
  AUTOMATION_TRIGGERS,
  defaultSettings,
  QUESTIONNAIRE_LIMITS,
  type AutomationTrigger,
} from "./definitions";
import { buildTemplate } from "./library";
import { joinStored, splitStored } from "./settings";
import { getQuestionnaireAutomationsData } from "./automations";
import { checkQuestionnaireGate, getQuestionnairePlanAccess } from "./gate";
import { canManageQuestionnaires, MANAGE_DENIED_REASON } from "./permissions";
import {
  getQuestionnaireEditorData,
  getQuestionnaireCustomersPage,
  getQuestionnaireReportData,
  getQuestionnaireResponsesData,
  getQuestionnaireRow,
  getQuestionnairesPageData,
} from "./queries";
import type {
  QuestionnaireAutomationInput,
  QuestionnaireMutationResult,
  QuestionnaireSaveInput,
} from "./types";
import { normalizeQuestionnaireContent } from "./validation";

const QUESTIONNAIRES_PATH = "/dashboard/questionnaires";

/* ── Read passthroughs (client components call these) ───────────────────── */

export async function fetchQuestionnairesPageData(
  teamId: string,
  page = 1,
  search = "",
) {
  return getQuestionnairesPageData(teamId, { page, search });
}

export async function fetchQuestionnaireEditorData(
  teamId: string,
  questionnaireId: string,
) {
  return getQuestionnaireEditorData(teamId, questionnaireId);
}

export async function fetchQuestionnaireResponsesData(
  teamId: string,
  questionnaireId: string,
  page = 1,
) {
  return getQuestionnaireResponsesData(teamId, questionnaireId, page);
}

export async function fetchQuestionnaireReport(
  teamId: string,
  questionnaireId: string,
) {
  return getQuestionnaireReportData(teamId, questionnaireId);
}

export async function fetchQuestionnaireCustomers(
  teamId: string,
  questionnaireId: string,
  query: { page?: number; search?: string; band?: "all" | "hi" | "mid" | "lo" },
) {
  return getQuestionnaireCustomersPage(teamId, questionnaireId, query);
}

export async function fetchQuestionnaireAutomations(teamId: string) {
  return getQuestionnaireAutomationsData(teamId);
}

/* ── Shared scope + permission resolution ──────────────────────────────── */

type ManageContext = { teamId: string; userId: string };

/**
 * Every mutation re-derives scope and permission from the session. A server
 * action is a public HTTP endpoint: the disabled buttons in the UI explain the
 * rule, and this is the rule.
 */
async function resolveManageContext(
  teamId: string,
): Promise<ManageContext | QuestionnaireMutationResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error };
  }

  const access = await loadBusinessAccessContext({
    profileUserId: teamScope.profileUserId,
    profileOrgId: teamScope.orgId,
    isOrgLevel: teamScope.isOrgLevel,
    isTeamLevel: !teamScope.isOrgLevel,
  });

  if (!canManageQuestionnaires(access)) {
    return { error: MANAGE_DENIED_REASON };
  }

  return { teamId: teamScope.teamId, userId: teamScope.profileUserId };
}

function isManageError(
  value: ManageContext | QuestionnaireMutationResult,
): value is QuestionnaireMutationResult {
  return "error" in value;
}

function newPublicToken(): string {
  return randomBytes(18).toString("base64url");
}

function revalidateQuestionnaires(questionnaireId?: string) {
  revalidatePath(QUESTIONNAIRES_PATH);
  if (questionnaireId) {
    revalidatePath(`${QUESTIONNAIRES_PATH}/${questionnaireId}`);
  }
}

const NOT_FOUND = "This questionnaire doesn't exist in the selected business.";

/* ── The business switch ───────────────────────────────────────────────── */

/**
 * Turn questionnaires on or off for this business. Off stops creating,
 * publishing and new answers on every public link at once; nothing is
 * deleted and every published questionnaire keeps its status, so switching
 * back on resumes exactly where it was.
 */
export async function setQuestionnairesEnabled(
  teamId: string,
  enabled: boolean,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  // Plan gate: turning questionnaires ON needs the plan. Turning them OFF is
  // always allowed, so a downgraded business can still close things down.
  if (enabled === true) {
    const plan = await getQuestionnairePlanAccess(ctx.teamId);
    if (!plan.included) {
      return {
        error: `Questionnaires are available on the ${plan.minPlanLabel} plan. Upgrade to turn them on.`,
      };
    }
  }

  const db = getDb();
  await db
    .update(teams)
    .set({ isQuestionnairesEnabled: enabled === true })
    .where(eq(teams.id, ctx.teamId));

  revalidateQuestionnaires();
  return {
    success: enabled ? "Questionnaires are on." : "Questionnaires are off.",
  };
}

/* ── Create / edit ─────────────────────────────────────────────────────── */

export async function createQuestionnaire(
  teamId: string,
  title: string,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const gate = await checkQuestionnaireGate(ctx.teamId);
  if (!gate.allowed) return { error: gate.reason };

  const normalized = normalizeQuestionnaireContent({
    title,
    questions: [],
  });
  if ("error" in normalized) return normalized;

  const db = getDb();
  const [row] = await db
    .insert(questionnaires)
    .values({
      teamId: ctx.teamId,
      title: normalized.title,
      questions: joinStored([], defaultSettings()),
      status: "draft",
      publicToken: newPublicToken(),
      createdBy: ctx.userId,
    })
    .returning({ id: questionnaires.id });

  revalidateQuestionnaires();
  return { success: "Questionnaire created.", id: row?.id };
}

/**
 * Save the whole form. Allowed while the feature is switched off — fixing a
 * typo is not "adding" anything — and on a published form, whose existing
 * answers keep the questions they were given (questions_snapshot).
 */
export async function saveQuestionnaire(
  teamId: string,
  questionnaireId: string,
  input: QuestionnaireSaveInput,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const normalized = normalizeQuestionnaireContent(input);
  if ("error" in normalized) return normalized;

  const existing = await getQuestionnaireRow(ctx.teamId, questionnaireId);
  if (!existing) return { error: NOT_FOUND };

  if (
    existing.status === "published" &&
    answerableQuestions(normalized.questions).length === 0
  ) {
    return {
      error:
        "A questionnaire that is accepting responses needs at least one question. Close it first to remove them all.",
    };
  }

  const db = getDb();
  await db
    .update(questionnaires)
    .set({
      title: normalized.title,
      description: normalized.description,
      thankYouMessage: normalized.thankYouMessage,
      questions: joinStored(normalized.questions, normalized.settings),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(questionnaires.id, existing.id),
        eq(questionnaires.teamId, ctx.teamId),
      ),
    );

  revalidateQuestionnaires(existing.id);
  return { success: "Questionnaire saved.", id: existing.id };
}

/** A new questionnaire from one of the starter templates (see library.ts). */
export async function createQuestionnaireFromTemplate(
  teamId: string,
  templateKey: string,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const gate = await checkQuestionnaireGate(ctx.teamId);
  if (!gate.allowed) return { error: gate.reason };

  const db = getDb();
  const [team] = await db
    .select({ name: teams.name })
    .from(teams)
    .where(eq(teams.id, ctx.teamId))
    .limit(1);

  const built = buildTemplate(
    typeof templateKey === "string" ? templateKey : "",
    team?.name ?? "",
  );
  if (!built) return { error: "That template doesn't exist." };

  const normalized = normalizeQuestionnaireContent({
    title: built.title,
    questions: built.questions,
    settings: built.settings,
  });
  if ("error" in normalized) return normalized;

  const [row] = await db
    .insert(questionnaires)
    .values({
      teamId: ctx.teamId,
      title: normalized.title,
      questions: joinStored(normalized.questions, normalized.settings),
      status: "draft",
      publicToken: newPublicToken(),
      createdBy: ctx.userId,
    })
    .returning({ id: questionnaires.id });

  revalidateQuestionnaires();
  return { success: "Questionnaire created from the template.", id: row?.id };
}

/** Copy a questionnaire (questions and settings, never responses) as a new draft. */
export async function duplicateQuestionnaire(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const gate = await checkQuestionnaireGate(ctx.teamId);
  if (!gate.allowed) return { error: gate.reason };

  const existing = await getQuestionnaireRow(ctx.teamId, questionnaireId);
  if (!existing) return { error: NOT_FOUND };

  const title = `${existing.title} (copy)`.slice(0, QUESTIONNAIRE_LIMITS.titleMax);
  const db = getDb();
  const [row] = await db
    .insert(questionnaires)
    .values({
      teamId: ctx.teamId,
      title,
      description: existing.description,
      thankYouMessage: existing.thankYouMessage,
      questions: existing.questions ?? [],
      status: "draft",
      publicToken: newPublicToken(),
      createdBy: ctx.userId,
    })
    .returning({ id: questionnaires.id });

  revalidateQuestionnaires();
  return { success: "Duplicated. The copy is a draft.", id: row?.id };
}

/** Change only the name. Does not touch the questions. */
export async function renameQuestionnaire(
  teamId: string,
  questionnaireId: string,
  title: string,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const normalized = normalizeQuestionnaireContent({ title, questions: [] });
  if ("error" in normalized) return normalized;

  const existing = await getQuestionnaireRow(ctx.teamId, questionnaireId);
  if (!existing) return { error: NOT_FOUND };

  const db = getDb();
  await db
    .update(questionnaires)
    .set({ title: normalized.title, updatedAt: new Date() })
    .where(
      and(
        eq(questionnaires.id, existing.id),
        eq(questionnaires.teamId, ctx.teamId),
      ),
    );

  revalidateQuestionnaires(existing.id);
  return { success: "Renamed.", id: existing.id };
}

/* ── Status ────────────────────────────────────────────────────────────── */

/** Start (or resume) accepting responses on the public link. */
export async function publishQuestionnaire(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const gate = await checkQuestionnaireGate(ctx.teamId);
  if (!gate.allowed) return { error: gate.reason };

  const existing = await getQuestionnaireRow(ctx.teamId, questionnaireId);
  if (!existing) return { error: NOT_FOUND };

  const stored = answerableQuestions(splitStored(existing.questions).questions);
  if (stored.length === 0) {
    return { error: "Add at least one question before publishing." };
  }
  if (stored.length > QUESTIONNAIRE_LIMITS.questionsMax) {
    return {
      error: `A questionnaire can have at most ${QUESTIONNAIRE_LIMITS.questionsMax} questions.`,
    };
  }

  const db = getDb();
  await db
    .update(questionnaires)
    .set({
      status: "published",
      publishedAt: existing.publishedAt ?? new Date(),
    })
    .where(eq(questionnaires.id, existing.id));

  revalidateQuestionnaires(existing.id);
  return {
    success: "Published. The link is now accepting responses.",
    id: existing.id,
  };
}

/** Stop accepting responses. Not gated: closing never adds anything. */
export async function closeQuestionnaire(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const existing = await getQuestionnaireRow(ctx.teamId, questionnaireId);
  if (!existing) return { error: NOT_FOUND };
  if (existing.status !== "published") {
    return { error: "Only a questionnaire that is accepting responses can be closed." };
  }

  const db = getDb();
  await db
    .update(questionnaires)
    .set({ status: "closed" })
    .where(eq(questionnaires.id, existing.id));

  revalidateQuestionnaires(existing.id);
  return { success: "Closed. The link no longer accepts responses.", id: existing.id };
}

/**
 * Issue a new public link. The old one stops working at once — the way to
 * cut off a link that was shared somewhere it shouldn't have been.
 */
export async function regenerateQuestionnaireLink(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const existing = await getQuestionnaireRow(ctx.teamId, questionnaireId);
  if (!existing) return { error: NOT_FOUND };

  const db = getDb();
  await db
    .update(questionnaires)
    .set({ publicToken: newPublicToken() })
    .where(eq(questionnaires.id, existing.id));

  revalidateQuestionnaires(existing.id);
  return { success: "New link created. The old link no longer works.", id: existing.id };
}

/** Soft delete. Responses are kept with the row, so the removal is reversible. */
export async function deleteQuestionnaire(
  teamId: string,
  questionnaireId: string,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const existing = await getQuestionnaireRow(ctx.teamId, questionnaireId);
  if (!existing) return { error: NOT_FOUND };

  const db = getDb();
  await db
    .update(questionnaires)
    .set({ isDeleted: true, deletedAt: new Date(), status: "closed" })
    .where(eq(questionnaires.id, existing.id));

  revalidateQuestionnaires();
  return { success: "Questionnaire deleted." };
}

/* ── Automatic sending ─────────────────────────────────────────────────── */

const AUTOMATION_SAVED: Record<AutomationTrigger, [string, string]> = {
  conversation_resolved: [
    "A questionnaire will be sent when a conversation ends.",
    "Questionnaires won't be sent when conversations end.",
  ],
  ticket_closed: [
    "A questionnaire will be emailed when a ticket is closed.",
    "Questionnaires won't be emailed when tickets are closed.",
  ],
};

/**
 * Configure one automatic send. Saving while the feature switch is off is
 * allowed (it is a setting, not a send); nothing goes out until both
 * questionnaire switches are on. Turning an automation ON requires a
 * published questionnaire, so the setting can't promise a send that would
 * always be skipped.
 */
export async function saveQuestionnaireAutomation(
  teamId: string,
  trigger: AutomationTrigger,
  input: QuestionnaireAutomationInput,
): Promise<QuestionnaireMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  if (!AUTOMATION_TRIGGERS.includes(trigger)) {
    return { error: "Unknown automatic send." };
  }

  const isEnabled = input.isEnabled === true;
  const questionnaireId =
    typeof input.questionnaireId === "string" && input.questionnaireId
      ? input.questionnaireId
      : null;

  const message =
    typeof input.message === "string" ? input.message.trim() || null : null;
  if (message && message.length > AUTOMATION_LIMITS.messageMax) {
    return {
      error: `The message must be ${AUTOMATION_LIMITS.messageMax} characters or fewer.`,
    };
  }
  const subject =
    trigger === "ticket_closed" && typeof input.subject === "string"
      ? input.subject.trim() || null
      : null;
  if (subject && subject.length > AUTOMATION_LIMITS.subjectMax) {
    return {
      error: `The subject must be ${AUTOMATION_LIMITS.subjectMax} characters or fewer.`,
    };
  }

  if (questionnaireId) {
    const row = await getQuestionnaireRow(ctx.teamId, questionnaireId);
    if (!row) return { error: NOT_FOUND };
    if (isEnabled && row.status !== "published") {
      return {
        error:
          "Choose a questionnaire that is accepting responses. Publish it first.",
      };
    }
  } else if (isEnabled) {
    return { error: "Choose which questionnaire to send." };
  }

  const db = getDb();
  await db
    .insert(questionnaireAutomations)
    .values({
      teamId: ctx.teamId,
      trigger,
      questionnaireId,
      isEnabled,
      message,
      subject,
      updatedBy: ctx.userId,
    })
    .onConflictDoUpdate({
      target: [questionnaireAutomations.teamId, questionnaireAutomations.trigger],
      set: {
        questionnaireId,
        isEnabled,
        message,
        subject,
        updatedBy: ctx.userId,
      },
    });

  revalidateQuestionnaires();
  return { success: AUTOMATION_SAVED[trigger][isEnabled ? 0 : 1] };
}

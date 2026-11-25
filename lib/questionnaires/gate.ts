import "server-only";

import { eq } from "drizzle-orm";

import { APP_CONFIG_KEYS, getAppConfigFlag } from "@/lib/app-config";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations, teams } from "@/lib/db/schema";
import {
  fetchFeatureMinPlans,
  fetchPlanFeaturesFromDb,
} from "@/lib/plans/limits";

/**
 * THE rule for whether a business may run questionnaires right now. Three
 * things must all hold:
 *
 *   • the plan includes questionnaires (`questionnaires_enabled`,
 *     features.questionnaires).
 *   • `teams.is_questionnaires_enabled` — this business (opt-in, default off).
 *   • app_config `questionnaires.enabled` — every business at once.
 *
 * It gates ADDING: creating a questionnaire, publishing one, and taking a new
 * answer on a public link. Reading, editing, closing, deleting and exporting
 * stay available while the gate is shut — a business that switched the
 * feature off must still be able to get at what it already collected.
 *
 * The platform flag fails OPEN (getAppConfigFlag's rule). The business's own
 * flag fails CLOSED: if its row cannot be read we cannot tell whether the
 * business opted in, and taking answers on a form the owner switched off is
 * the worse mistake.
 */

export type QuestionnaireGate =
  | { allowed: true }
  | {
      allowed: false;
      reason: string;
      code:
        | "plan_not_included"
        | "team_disabled"
        | "platform_disabled"
        | "unavailable";
    };

/** Shown to the business when its own switch is off. */
export const TEAM_DISABLED_REASON =
  "Questionnaires are turned off for this business. Turn them on from the Questionnaires page to create, publish or collect responses.";

/** Shown to the business while the platform switch is off. */
export const PLATFORM_DISABLED_REASON =
  "Questionnaires are temporarily unavailable while we carry out maintenance. Your questionnaires and responses are safe.";

/**
 * The plan does not include questionnaires. Customer-facing (public links, chat),
 * so it never mentions plans or upgrades; the dashboard shows those separately.
 */
export const PLAN_NOT_INCLUDED_REASON =
  "Questionnaires are not available for this business right now.";

const UNAVAILABLE_REASON =
  "Questionnaires can't be changed right now. Please try again in a moment.";

/**
 * Whether the plan of the org that owns `teamId` includes questionnaires, plus
 * the lowest plan that does (title-cased, for upgrade copy). Throws if the team
 * cannot be read, so callers inside a fail-closed path stay closed. A plan read
 * that errors inside fetchPlanFeaturesFromDb fails open, like the rest of the
 * plan layer.
 */
export async function getQuestionnairePlanAccess(
  teamId: string,
): Promise<{ included: boolean; minPlanLabel: string }> {
  const [row] = await getDb()
    .select({ planId: organizations.orgPlanId })
    .from(teams)
    .innerJoin(organizations, eq(organizations.id, teams.orgId))
    .where(eq(teams.id, teamId))
    .limit(1);
  if (!row) throw new Error("team not found");

  const [features, minPlans] = await Promise.all([
    fetchPlanFeaturesFromDb(row.planId ?? "free"),
    fetchFeatureMinPlans(),
  ]);
  const minPlan = minPlans.questionnaires;
  return {
    included: features.questionnaires,
    minPlanLabel: minPlan
      ? minPlan.charAt(0).toUpperCase() + minPlan.slice(1)
      : "a higher",
  };
}

export async function checkQuestionnaireGate(
  teamId: string,
): Promise<QuestionnaireGate> {
  if (!isDbConfigured()) {
    return { allowed: false, reason: UNAVAILABLE_REASON, code: "unavailable" };
  }

  try {
    // Plan first: a downgraded business can still have its own switch on, and
    // "turned off for this business" would then point at the wrong remedy.
    const plan = await getQuestionnairePlanAccess(teamId);
    if (!plan.included) {
      return {
        allowed: false,
        reason: PLAN_NOT_INCLUDED_REASON,
        code: "plan_not_included",
      };
    }

    const db = getDb();
    const [team] = await db
      .select({ enabled: teams.isQuestionnairesEnabled })
      .from(teams)
      .where(eq(teams.id, teamId))
      .limit(1);

    if (!team) {
      return { allowed: false, reason: UNAVAILABLE_REASON, code: "unavailable" };
    }

    // The business's own switch first: its message stays true after any
    // maintenance ends.
    if (!team.enabled) {
      return {
        allowed: false,
        reason: TEAM_DISABLED_REASON,
        code: "team_disabled",
      };
    }

    if (!(await isQuestionnairesEnabledPlatformWide())) {
      return {
        allowed: false,
        reason: PLATFORM_DISABLED_REASON,
        code: "platform_disabled",
      };
    }

    return { allowed: true };
  } catch (error) {
    console.error("[questionnaires] gate failed closed", error);
    return { allowed: false, reason: UNAVAILABLE_REASON, code: "unavailable" };
  }
}

/** Whether the platform switch alone is on (for the page's banner). */
export async function isQuestionnairesEnabledPlatformWide(): Promise<boolean> {
  return getAppConfigFlag(APP_CONFIG_KEYS.QUESTIONNAIRES_ENABLED);
}

import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { reviewSources, teams, type ReviewSourceRow } from "@/lib/db/schema";
import {
  defaultReviewsConfig,
  type ReviewsConfig,
  type ReviewStarTemplate,
} from "@/lib/ai-setup/types";
import { validateRequestedTeamId } from "@/lib/team/validation";

export type ReviewsConfigLoad =
  | {
      ok: true;
      config: ReviewsConfig;
      sources: ReviewSourceRow[];
    }
  | { ok: false; error: string; denied?: boolean };

const STAR_KEYS = ["1", "2", "3", "4", "5"] as const;

/**
 * Deep-merge a persisted (possibly partial / legacy) reviews config over the
 * canonical defaults so the wizard always receives a fully-populated object.
 */
export function mergeReviewsConfig(raw: unknown): ReviewsConfig {
  const defaults = defaultReviewsConfig();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaults;
  }
  const value = raw as Partial<ReviewsConfig>;

  const templates = { ...defaults.templates };
  if (value.templates && typeof value.templates === "object") {
    for (const star of STAR_KEYS) {
      const incoming = (value.templates as Record<string, unknown>)[star];
      if (incoming && typeof incoming === "object") {
        const t = incoming as Partial<ReviewStarTemplate>;
        templates[star] = {
          aiGuide:
            typeof t.aiGuide === "string"
              ? t.aiGuide
              : defaults.templates[star].aiGuide,
          savedReply:
            typeof t.savedReply === "string"
              ? t.savedReply
              : defaults.templates[star].savedReply,
        };
      }
    }
  }

  return {
    replyMode: value.replyMode === "saved" ? "saved" : "ai",
    escalation: {
      ticketFor1Star:
        value.escalation?.ticketFor1Star ??
        defaults.escalation.ticketFor1Star,
      ticketFor2Star:
        value.escalation?.ticketFor2Star ??
        defaults.escalation.ticketFor2Star,
      triggerWords: Array.isArray(value.escalation?.triggerWords)
        ? value.escalation!.triggerWords.filter(
            (w): w is string => typeof w === "string",
          )
        : defaults.escalation.triggerWords,
    },
    approvalWorkflow:
      value.approvalWorkflow === "auto" ||
      value.approvalWorkflow === "all" ||
      value.approvalWorkflow === "below3"
        ? value.approvalWorkflow
        : defaults.approvalWorkflow,
    behaviour: {
      autoTranslate:
        value.behaviour?.autoTranslate ?? defaults.behaviour.autoTranslate,
      skipAnonymous:
        value.behaviour?.skipAnonymous ?? defaults.behaviour.skipAnonymous,
      includeBusinessName:
        value.behaviour?.includeBusinessName ??
        defaults.behaviour.includeBusinessName,
      replyDelayMinutes:
        typeof value.behaviour?.replyDelayMinutes === "number"
          ? value.behaviour.replyDelayMinutes
          : defaults.behaviour.replyDelayMinutes,
      replyLength:
        value.behaviour?.replyLength === "short" ||
        value.behaviour?.replyLength === "long" ||
        value.behaviour?.replyLength === "medium"
          ? value.behaviour.replyLength
          : defaults.behaviour.replyLength,
    },
    useKnowledgeBase: value.useKnowledgeBase ?? defaults.useKnowledgeBase,
    templates,
  };
}

/** Load the reviews config + connected sources for a team, merged over defaults. */
export async function getReviewsConfig(
  teamId: string,
): Promise<ReviewsConfigLoad> {
  if (!isDbConfigured()) {
    return { ok: false, error: "Database is not configured." };
  }

  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) {
    return { ok: false, error: scope.error, denied: true };
  }

  const db = getDb();
  const [team] = await db
    .select({ reviewsConfig: teams.reviewsConfig })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, scope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!team) {
    return { ok: false, error: "Business not found." };
  }

  const sources = await db
    .select()
    .from(reviewSources)
    .where(eq(reviewSources.teamId, teamId));

  return {
    ok: true,
    config: mergeReviewsConfig(team.reviewsConfig),
    sources,
  };
}

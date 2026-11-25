import "server-only";

import { and, eq, gte, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { creditUsage, organizations } from "@/lib/db/schema";
import { fetchPlanLimits } from "@/lib/plans/limits";

/**
 * Credit metering: 1 credit = 1 AI response (org-pooled across all businesses).
 * Cached answers are still logged (fromCache=true) for analytics.
 *
 * Token fields record what the producing model call consumed (audit trail per
 * model/family, and the basis for future token-based credit pricing).
 * total_tokens is a DB-generated column — never written from here.
 */
export async function logCreditUsage(input: {
  orgId: string;
  teamId?: string | null;
  /** Names the exact call purpose (never a generic bucket). The worker and
      Cloud Run pipelines add 'intent_preprocess' / 'knowledge_extraction'. */
  action?:
    | "chat_reply"
    | "voice_reply"
    | "review_reply"
    | "intent_preprocess"
    | "knowledge_extraction";
  conversationId?: string | null;
  reviewId?: string | null;
  fromCache?: boolean;
  credits?: number;
  inputTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
  aiModel?: string | null;
  aiFamily?: string | null;
}): Promise<void> {
  if (!isDbConfigured()) return;
  const db = getDb();
  await db.insert(creditUsage).values({
    orgId: input.orgId,
    teamId: input.teamId ?? null,
    action: input.action ?? "chat_reply",
    credits: input.credits ?? 1,
    conversationId: input.conversationId ?? null,
    reviewId: input.reviewId ?? null,
    fromCache: input.fromCache ?? false,
    inputTokens: input.inputTokens ?? 0,
    outputTokens: input.outputTokens ?? 0,
    thinkingTokens: input.thinkingTokens ?? 0,
    aiModel: input.aiModel ?? null,
    aiFamily: input.aiFamily ?? null,
  });
}

/** Credits consumed by the org in the current billing month. */
export async function getCreditsUsedThisMonth(orgId: string): Promise<number> {
  if (!isDbConfigured()) return 0;
  const db = getDb();
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${creditUsage.credits}), 0)` })
    .from(creditUsage)
    .where(
      and(eq(creditUsage.orgId, orgId), gte(creditUsage.createdAt, start)),
    );
  return Number(row?.total ?? 0);
}

/**
 * Whether the org still has credits for another AI response.
 * Unlimited plans (limit -1) always pass.
 */
export async function hasCreditsRemaining(orgId: string): Promise<boolean> {
  if (!isDbConfigured()) return true;
  const db = getDb();
  const [org] = await db
    .select({
      planId: organizations.orgPlanId,
      purchasedCredits: organizations.purchasedCredits,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  // Monthly allowance from plan_permissions (ai_credits_per_month) — the
  // same DB-driven source the dashboard meter and the worker's usage DO read.
  const planLimit = (await fetchPlanLimits(org?.planId ?? "free")).credits;
  if (planLimit < 0) return true; // unlimited
  // Effective allowance = plan credits + purchased credit-pack credits.
  const purchased = Math.max(0, Number(org?.purchasedCredits ?? 0));
  const limit = planLimit + purchased;
  const used = await getCreditsUsedThisMonth(orgId);
  return used < limit;
}

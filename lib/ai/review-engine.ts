import "server-only";

import { eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { alerts, reviews, teams, tickets } from "@/lib/db/schema";
import {
  defaultReviewsConfig,
  type ReviewsConfig,
} from "@/lib/ai-setup/types";
import { MASTER_PROMPT } from "@/lib/ai-setup/master-prompt";
import {
  resolveIndustryLabel,
  type BusinessIndustry,
} from "@/lib/ai-agent/types";
import { hasAiKeys, type ChatMessage } from "./providers";
import { routeChat } from "./router";
import { NO_EM_DASH_RULE, stripEmDashes } from "./text-style";
import { retrieveKnowledge } from "./retrieval";
import { logCreditUsage } from "./credits";
import { ALERT_FROM } from "./escalation";
import {
  isLiveReviewSource,
  pushReplyToProvider,
} from "@/lib/reviews/sync";

/**
 * Best-effort publish of an auto-posted reply to the live platform (Google,
 * Trustpilot). Automation must not stall on a provider hiccup, so failures
 * are logged and the reply stays recorded locally — the next sync reconciles.
 */
async function pushReplyLive(
  review: {
    teamId: string;
    source: string;
    externalId: string | null;
    metadata: unknown;
  },
  text: string,
): Promise<void> {
  if (!isLiveReviewSource(review.source) || !review.externalId) return;
  try {
    await pushReplyToProvider(
      review as Parameters<typeof pushReplyToProvider>[0],
      text,
    );
  } catch (err) {
    console.error("[reviews] auto-reply push failed:", err);
  }
}

function mergeReviews(raw: unknown): ReviewsConfig {
  const d = defaultReviewsConfig();
  if (!raw || typeof raw !== "object") return d;
  return { ...d, ...(raw as Partial<ReviewsConfig>) };
}

const LENGTH_HINT: Record<ReviewsConfig["behaviour"]["replyLength"], string> = {
  short: "Keep it to 1–2 sentences.",
  medium: "Keep it to 3–4 sentences.",
  long: "A short paragraph is fine.",
};

export interface ReviewReplyResult {
  status: "POSTED" | "PENDING_APPROVAL" | "SKIPPED";
  text: string | null;
  source: "ai" | "saved" | null;
}

/**
 * Generate (or post) a reply for a single review per the business's Reviews
 * config. Saved-reply mode posts directly; AI mode routes through the approval
 * workflow. AI replies may use the KB (per useKnowledgeBase) for accuracy.
 */
export async function generateReviewReply(
  reviewId: string,
): Promise<ReviewReplyResult> {
  if (!isDbConfigured()) return { status: "SKIPPED", text: null, source: null };
  const db = getDb();

  const [review] = await db
    .select({
      id: reviews.id,
      teamId: reviews.teamId,
      source: reviews.source,
      externalId: reviews.externalId,
      metadata: reviews.metadata,
      rating: reviews.rating,
      body: reviews.body,
      authorName: reviews.authorName,
    })
    .from(reviews)
    .where(eq(reviews.id, reviewId))
    .limit(1);
  if (!review) return { status: "SKIPPED", text: null, source: null };

  const [team] = await db
    .select({
      id: teams.id,
      orgId: teams.orgId,
      name: teams.name,
      industry: teams.businessIndustry,
      reviewsConfig: teams.reviewsConfig,
    })
    .from(teams)
    .where(eq(teams.id, review.teamId))
    .limit(1);
  if (!team) return { status: "SKIPPED", text: null, source: null };

  const cfg = mergeReviews(team.reviewsConfig);
  const rating = (review.rating ?? 0) as number;
  const starKey = String(Math.min(5, Math.max(1, rating || 5))) as
    | "1"
    | "2"
    | "3"
    | "4"
    | "5";

  // Behaviour: skip anonymous reviewers if configured.
  if (cfg.behaviour.skipAnonymous && !review.authorName?.trim()) {
    return { status: "SKIPPED", text: null, source: null };
  }

  // 1★ / 2★ / trigger-word ticketing.
  await maybeCreateReviewTicket(team.id, review, cfg);

  const tpl = cfg.templates[starKey];

  // ── Saved-reply mode: post directly, no approval ──
  if (cfg.replyMode === "saved") {
    const text = tpl?.savedReply?.trim();
    if (!text) return { status: "SKIPPED", text: null, source: null };
    await db
      .update(reviews)
      .set({
        replyText: text,
        replySource: "saved",
        replyStatus: "POSTED",
        isReplied: true,
        repliedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(reviews.id, review.id));
    await logCreditUsage({
      orgId: team.orgId,
      teamId: team.id,
      action: "review_reply",
      reviewId: review.id,
    });
    await pushReplyLive(review, text);
    return { status: "POSTED", text, source: "saved" };
  }

  // ── AI mode ──
  const needsApproval =
    cfg.approvalWorkflow === "all" ||
    (cfg.approvalWorkflow === "below3" && rating > 0 && rating < 3);

  let draft: string;
  let usage: ReviewReplyUsage | null = null;
  if (!hasAiKeys()) {
    draft =
      tpl?.aiGuide?.trim()
        ? `Thank you for your feedback.${cfg.behaviour.includeBusinessName ? ` Best regards, ${team.name}` : ""}`
        : "Thank you for taking the time to share your feedback.";
  } else {
    const composed = await composeAiReviewReply(
      team,
      review,
      cfg,
      tpl?.aiGuide ?? "",
    );
    draft = composed.text;
    usage = composed.usage;
  }

  await logCreditUsage({
    orgId: team.orgId,
    teamId: team.id,
    action: "review_reply",
    reviewId: review.id,
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    aiModel: usage?.model ?? null,
    aiFamily: usage?.provider ?? null,
  });

  if (needsApproval) {
    await db
      .update(reviews)
      .set({
        replyDraft: draft,
        replySource: "ai",
        replyStatus: "PENDING_APPROVAL",
        updatedAt: new Date(),
      })
      .where(eq(reviews.id, review.id));
    return { status: "PENDING_APPROVAL", text: draft, source: "ai" };
  }

  await db
    .update(reviews)
    .set({
      replyText: draft,
      replyDraft: draft,
      replySource: "ai",
      replyStatus: "POSTED",
      isReplied: true,
      repliedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(reviews.id, review.id));
  await pushReplyLive(review, draft);
  return { status: "POSTED", text: draft, source: "ai" };
}

type ReviewReplyUsage = {
  inputTokens: number;
  outputTokens: number;
  model: string;
  provider: string;
};

async function composeAiReviewReply(
  team: { id: string; name: string; industry: BusinessIndustry | null },
  review: { rating: number | null; body: string | null; authorName: string | null },
  cfg: ReviewsConfig,
  guide: string,
): Promise<{ text: string; usage: ReviewReplyUsage | null }> {
  let kbContext = "";
  if (cfg.useKnowledgeBase && review.body) {
    // Keyword-only retrieval — the dashboard can't embed into the bge-m3(1024)
    // KB space (no Workers AI binding); see retrieveKnowledge's note.
    const { chunks } = await retrieveKnowledge(team.id, review.body, {
      topK: 4,
    });
    if (chunks.length) {
      kbContext =
        "\n\nVerified business knowledge you may use to respond accurately (do not invent beyond this):\n" +
        chunks.map((c, i) => `[${i + 1}] ${c.content}`).join("\n");
    }
  }

  const industryLabel = resolveIndustryLabel(team.industry);
  const system =
    MASTER_PROMPT +
    `\n\nTASK: Write a public reply to a ${review.rating ?? "?"}-star review for ${team.name}.` +
    (industryLabel ? ` Industry: ${industryLabel}.` : "") +
    `\nGUIDE FOR THIS RATING: ${guide || "Be professional, empathetic, and on-brand."}` +
    `\n${LENGTH_HINT[cfg.behaviour.replyLength]}` +
    (cfg.behaviour.includeBusinessName
      ? ` Include the business name naturally.`
      : "") +
    (cfg.behaviour.autoTranslate
      ? ` Reply in the same language as the review.`
      : "") +
    ` Never invent facts, offers, or commitments not in the knowledge base.` +
    ` ${NO_EM_DASH_RULE}` +
    kbContext;

  const messages: ChatMessage[] = [
    { role: "system", content: system },
    {
      role: "user",
      content: `Reviewer: ${review.authorName ?? "Anonymous"}\nRating: ${review.rating ?? "?"}/5\nReview: ${review.body ?? "(no text)"}`,
    },
  ];
  try {
    const r = await routeChat(messages, { temperature: 0.4 });
    return {
      text: stripEmDashes(r.text),
      usage: {
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        model: r.model,
        provider: r.provider,
      },
    };
  } catch {
    return {
      text: "Thank you for your feedback. We truly appreciate you taking the time to share it.",
      usage: null,
    };
  }
}

async function maybeCreateReviewTicket(
  teamId: string,
  review: { id: string; rating: number | null; body: string | null },
  cfg: ReviewsConfig,
): Promise<void> {
  const db = getDb();
  const rating = review.rating ?? 0;
  const body = (review.body ?? "").toLowerCase();
  const matched = cfg.escalation.triggerWords.find((w) =>
    body.includes(w.toLowerCase()),
  );
  const byStar =
    (rating === 1 && cfg.escalation.ticketFor1Star) ||
    (rating === 2 && cfg.escalation.ticketFor2Star);
  if (!byStar && !matched) return;

  // Reference + created timeline event come from the tickets DB triggers.
  const [ticket] = await db
    .insert(tickets)
    .values({
      teamId,
      subject: `Negative review (${rating}★) needs attention`,
      description: review.body ?? "",
      status: "OPEN",
      priority: rating === 1 ? "HIGH" : "MEDIUM",
      source: "review_escalation",
      metadata: { reviewId: review.id, matchedWord: matched ?? null },
    })
    .returning({ id: tickets.id });

  await db.insert(alerts).values({
    teamId,
    type: "NEW_REVIEW",
    severity: rating === 1 ? "CRITICAL" : "WARNING",
    title: `New ${rating}★ review needs attention`,
    body: review.body ?? "",
    ticketId: ticket?.id ?? null,
    metadata: { from: ALERT_FROM, reviewId: review.id },
  });
}

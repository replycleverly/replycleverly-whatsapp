"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { reviews } from "@/lib/db/schema";
import { resolveResourceTeamId } from "@/lib/team/validation";
import { generateReviewReply } from "@/lib/ai/review-engine";
import { requireActionPermission } from "@/lib/access/route-guard";
import {
  isLiveReviewSource,
  pushReplyToProvider,
} from "@/lib/reviews/sync";

export type ApprovalActionResult = { success: true } | { error: string };

export type GenerateReplyActionResult =
  | { success: true; status: "POSTED" | "PENDING_APPROVAL" | "SKIPPED"; message: string }
  | { error: string };

/**
 * Run the Customer Reviews AI for a single review. The engine reads the team's
 * reviewsConfig (reply mode, approval workflow, per-star templates, tone/length,
 * KB use) and persists the result itself: saved-reply mode posts directly, AI
 * mode either posts or drops a draft into the approval queue
 * (replyStatus = PENDING_APPROVAL). It may also open a ticket for low-star
 * reviews. This action only resolves/authorizes the team, confirms the review
 * belongs to it, invokes the engine, then revalidates the inbox.
 */
export async function generateReviewReplyAction(
  reviewId: string,
): Promise<GenerateReplyActionResult> {
  const denied = await requireActionPermission("reviews.manage");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const scope = await resolveResourceTeamId();
  if (!scope.ok) return { error: scope.error };

  const db = getDb();
  const [review] = await db
    .select({ id: reviews.id })
    .from(reviews)
    .where(
      and(
        eq(reviews.id, reviewId),
        eq(reviews.teamId, scope.teamId),
        eq(reviews.isDeleted, false),
      ),
    )
    .limit(1);

  if (!review) return { error: "Review not found." };

  const result = await generateReviewReply(reviewId);

  revalidatePath("/dashboard/reviews");

  if (result.status === "PENDING_APPROVAL") {
    return {
      success: true,
      status: "PENDING_APPROVAL",
      message: "AI reply drafted and sent for approval.",
    };
  }
  if (result.status === "POSTED") {
    return {
      success: true,
      status: "POSTED",
      message: "AI reply generated and posted.",
    };
  }
  return {
    success: true,
    status: "SKIPPED",
    message:
      "No reply was generated — check your Reviews settings (e.g. a saved reply for this rating, or skip-anonymous).",
  };
}

/**
 * Approve an AI reply draft. For live-integrated platforms (Google,
 * Trustpilot) the reply is published on the platform first — approval fails
 * (and the draft stays pending) if the push fails. The final text is then
 * copied into replyText, the approver recorded, and the lifecycle flipped to
 * POSTED.
 */
export async function approveReviewReplyAction(
  reviewId: string,
  editedText?: string,
): Promise<ApprovalActionResult> {
  const denied = await requireActionPermission("reviews.manage");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const scope = await resolveResourceTeamId();
  if (!scope.ok) return { error: scope.error };

  const db = getDb();
  const [review] = await db
    .select({
      id: reviews.id,
      teamId: reviews.teamId,
      source: reviews.source,
      externalId: reviews.externalId,
      metadata: reviews.metadata,
      replyDraft: reviews.replyDraft,
      replyStatus: reviews.replyStatus,
    })
    .from(reviews)
    .where(
      and(
        eq(reviews.id, reviewId),
        eq(reviews.teamId, scope.teamId),
        eq(reviews.isDeleted, false),
      ),
    )
    .limit(1);

  if (!review) return { error: "Review not found." };
  if (review.replyStatus !== "PENDING_APPROVAL") {
    return { error: "This reply is not awaiting approval." };
  }

  const finalText = (editedText ?? review.replyDraft ?? "").trim();
  if (!finalText) return { error: "Reply text cannot be empty." };

  if (isLiveReviewSource(review.source) && review.externalId) {
    try {
      const push = await pushReplyToProvider(review, finalText);
      if (!push.pushed && !push.fallbackLocal) return { error: push.reason };
    } catch (err) {
      console.error("[reviews] reply push failed on approval:", err);
      return {
        error:
          "Could not post the reply to the review platform — the draft is still pending. Check the connection and try again.",
      };
    }
  }

  const now = new Date();
  const updated = await db
    .update(reviews)
    .set({
      replyText: finalText,
      replyDraft: finalText,
      replyStatus: "POSTED",
      replyApprovedBy: scope.profileUserId,
      replyApprovedAt: now,
      isReplied: true,
      repliedAt: now,
      updatedAt: now,
    })
    .where(and(eq(reviews.id, reviewId), eq(reviews.teamId, scope.teamId)))
    .returning({ id: reviews.id });

  if (updated.length === 0) return { error: "Failed to approve reply." };

  revalidatePath("/dashboard/reviews");
  return { success: true };
}

/** Reject an AI reply draft — sets the lifecycle to REJECTED, keeps it unreplied. */
export async function rejectReviewReplyAction(
  reviewId: string,
): Promise<ApprovalActionResult> {
  const denied = await requireActionPermission("reviews.manage");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const scope = await resolveResourceTeamId();
  if (!scope.ok) return { error: scope.error };

  const db = getDb();
  const updated = await db
    .update(reviews)
    .set({
      replyStatus: "REJECTED",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reviews.id, reviewId),
        eq(reviews.teamId, scope.teamId),
        eq(reviews.replyStatus, "PENDING_APPROVAL"),
      ),
    )
    .returning({ id: reviews.id });

  if (updated.length === 0) {
    return { error: "This reply is not awaiting approval." };
  }

  revalidatePath("/dashboard/reviews");
  return { success: true };
}

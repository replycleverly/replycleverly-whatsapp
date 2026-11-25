import "server-only";

import { and, asc, eq, gt, isNull } from "drizzle-orm";

import { getDbRead } from "@/lib/db";
import { knowledgeDocuments } from "@/lib/db/schema";

import { triggerCloudRunIndex } from "./cloud-run";

/**
 * Daily REFLINK re-crawl.
 *
 * A "ref link" is a knowledge URL the customer added (doc_tag=REFLINK). At add
 * time the dashboard inserts one ANCHOR row (uploaded_content.title = the URL,
 * file_ref_id = NULL) and hands it to Cloud Run, which crawls the page and
 * writes one or more CHILD chunk rows (file_ref_id = anchor id). Websites change
 * — prices, branches, policies — so this re-runs that same crawl on a schedule
 * to keep the extracted knowledge current.
 *
 * We re-trigger only the ANCHOR rows (file_ref_id IS NULL): the child chunks
 * carry no URL in uploaded_content, so re-indexing them is meaningless. Cloud
 * Run's chunk upsert is idempotent on (file_ref_id, chunk_index), so a re-crawl
 * replaces an anchor's children in place — a link whose source is unchanged
 * simply rewrites the same chunks.
 *
 * Selection is exactly the live set: is_deleted = false AND is_active = true
 * AND is_admin_approved = true. Soft-deleted, deactivated, and platform-
 * suppressed links are skipped.
 *
 * Batched by anchor id for the Cloudflare cron worker: each call re-triggers at
 * most `limit` anchors and returns the last id as `nextCursor`; the worker loops
 * with `?cursor=` until `done: true`. The actual crawl/extract runs on Cloud Run
 * (fired best-effort via `triggerCloudRunIndex`), so a batch returns as soon as
 * its hand-offs are queued rather than waiting on the crawls themselves.
 */

export type ReflinkRefreshBatch = {
  /** Anchor rows re-triggered in this batch. */
  triggered: number;
  /** Last anchor id processed; pass back as the cursor for the next batch. */
  nextCursor: string | null;
  /** True when no more anchors remain after this batch. */
  done: boolean;
};

export async function refreshReflinkBatch(
  opts: { limit: number; cursor?: string } = { limit: 50 },
): Promise<ReflinkRefreshBatch> {
  const limit = Math.min(Math.max(Math.floor(opts.limit) || 0, 1), 500);
  const cursor = opts.cursor?.trim() || undefined;

  const db = getDbRead();
  const anchors = await db
    .select({ id: knowledgeDocuments.id })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.docTag, "REFLINK"),
        isNull(knowledgeDocuments.fileRefId),
        eq(knowledgeDocuments.isDeleted, false),
        eq(knowledgeDocuments.isActive, true),
        // Links the platform has switched off answer nobody, so a nightly
        // re-crawl of one is extraction credits spent on unservable content.
        eq(knowledgeDocuments.isAdminApproved, true),
        cursor ? gt(knowledgeDocuments.id, cursor) : undefined,
      ),
    )
    .orderBy(asc(knowledgeDocuments.id))
    .limit(limit);

  for (const anchor of anchors) {
    // Best-effort hand-off (fires post-response via `after()`); a failed
    // hand-off leaves that link's existing chunks intact and it retries tomorrow.
    triggerCloudRunIndex(anchor.id, "REFLINK");
  }

  return {
    triggered: anchors.length,
    nextCursor: anchors.length > 0 ? anchors[anchors.length - 1].id : null,
    // A short page means we've reached the end of the anchor set.
    done: anchors.length < limit,
  };
}

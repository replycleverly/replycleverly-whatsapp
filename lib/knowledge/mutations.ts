import "server-only";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  composeImageContent,
  EXTRACTION_IN_PROGRESS_MESSAGE,
  EXTRACTION_TOO_LONG_MESSAGE,
  MAX_DESCRIPTION_CHARS,
  readStoredExtraction,
  withEditedExtraction,
} from "@/lib/knowledge/image-content";
import {
  knowledgeDocuments,
  type NewKnowledgeDocument,
} from "@/lib/db/schema";
import { validateRequestedTeamId } from "@/lib/team/validation";
import { invalidateAnswerCache } from "@/lib/ai/retrieval";
import { logAudit } from "@/lib/audit/log";
import { getWorkerHttpBaseUrl } from "@/lib/conversations/do-messages";

import { ADMIN_DISABLED_MESSAGE } from "./admin-approval";
import { isCloudRunConfigured, triggerCloudRunIndex } from "./cloud-run";
import { checkKnowledgeUploadGate } from "./upload-gate";

import {
  checkStorageQuotaForTeam,
  revalidateAccountUsageForTeam,
} from "@/lib/plans/usage";
import {
  deleteR2Objects,
  getR2ObjectBytes,
  headR2Object,
  isAbsoluteImageRef,
  publicUrlForObjectKey,
  resolveStoredImageUrl,
  toStoredImagePath,
} from "@/lib/storage/r2";

import {
  extractOfferDatesFromPdf,
  MAX_PDF_DATE_SCAN_BYTES,
  type PdfOfferDates,
} from "./pdf-dates";
import { getTeamKnowledgeRows } from "./queries";
import {
  presignKnowledgeFileUpload,
  PDF_MIME_TYPE,
  presignKnowledgeImageUpload,
  presignKnowledgePdfUpload,
  uploadKnowledgeFile,
  uploadKnowledgeImage,
  validateKnowledgeFile,
  validateKnowledgeImage,
} from "./storage";
import {
  validateKnowledgeFileMeta,
  validateKnowledgeImageMeta,
} from "./upload-limits-config";
import type {
  KnowledgeChunkEnrichment,
  KnowledgeDocTag,
  KnowledgeMutationResult,
  KnowledgeOfferType,
  KnowledgePdfAttachment,
} from "./types";

const KB_PATH = "/dashboard/ai-agent";

/**
 * Shown when a kind that MUST be processed by the Cloud Run knowledge-doc-handler
 * (REFLINK — crawl + extract) is added but the hand-off isn't configured
 * (CLOUD_RUN_URL / WEBHOOK_SECRET_KEY unset). We block the write instead of
 * saving a row that would sit PENDING forever with no indexer to pick it up.
 */
const INDEXING_NOT_CONFIGURED = "Indexing not configured.";

type Scope = {
  teamId: string;
  userId: string;
};

/**
 * @param opts.ingest pass `true` from any mutation that ADDS new knowledge
 *   material or RE-RUNS the ingestion pipeline for an existing item. It applies
 *   the KB-upload gate (`teams.is_kb_upload_enabled` + the platform-wide
 *   app_config switch) after the team-scope check.
 *
 *   Deliberately opt-IN rather than the default: editing an item's text,
 *   toggling it active and deleting it must all keep working while uploads are
 *   switched off — a business that can no longer add knowledge must still be
 *   able to correct and remove what it already has. Every add path passes it;
 *   no edit/delete path does.
 */
async function resolveScope(
  teamId: string,
  opts: { ingest?: boolean } = {},
): Promise<
  { ok: true; scope: Scope } | { ok: false; error: string; denied?: boolean }
> {
  if (!isDbConfigured()) {
    return { ok: false, error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { ok: false, error: teamScope.error, denied: true };
  }

  if (opts.ingest) {
    // Server-side enforcement, not a re-statement of the disabled button: these
    // actions are callable directly, so the gate is applied here and the reason
    // returned is the same string the UI shows on the control.
    const gate = await checkKnowledgeUploadGate(teamScope.teamId);
    if (!gate.allowed) {
      return { ok: false, error: gate.reason, denied: true };
    }
  }

  return {
    ok: true,
    scope: { teamId: teamScope.teamId, userId: teamScope.profileUserId },
  };
}

/**
 * Processing is triggered SERVER-SIDE at write time — the client runs no
 * indexing. Only kinds that need real extraction reach Cloud Run:
 *
 *   • REFLINK → offloaded to Cloud Run via a direct webhook call
 *     ({@link triggerCloudRunIndex}); the row stays PENDING until Cloud Run
 *     crawls + extracts and marks it SUCCESS/FAILED (the status poll reflects
 *     it).
 *   • FILE uploads (all accepted types, incl. images) → ride the R2-event
 *     pipeline: R2 → queue → rc-knowledge-index-trigger worker → Cloud Run.
 *     The upload just PUTs to R2 and inserts the source row; the R2 object-
 *     create event drives extraction. Nothing is indexed in this process.
 *   • TEXT / FAQ (manual) → complete INLINE as APPROVED/SUCCESS: the typed
 *     content needs no AI or embedding and is served via
 *     extracted_content_type = "faq". The inline paths ping the widget
 *     worker's content-type cache themselves (Cloud Run used to).
 *   • CTA_LINK / PROMO / IMAGE → need no embedding (delivered via dedicated
 *     action-button / offers / keyword paths), so they are written SUCCESS.
 */

async function refreshRows(
  teamId: string,
  docTags: KnowledgeDocTag[],
  successMessage: string,
): Promise<KnowledgeMutationResult> {
  revalidatePath(KB_PATH);
  // Uploads and deletions move the org's pooled storage total, which the
  // sidebar meter reads from a short-lived cache. Every knowledge mutation
  // funnels through here, so this one call keeps the meter honest instead of
  // it lagging by up to the cache TTL. (Quota ENFORCEMENT never reads that
  // cache — see checkStorageQuotaForTeam.)
  await revalidateAccountUsageForTeam(teamId);
  const listed = await getTeamKnowledgeRows(teamId, docTags);
  if ("error" in listed) {
    return { success: successMessage };
  }
  return { success: successMessage, rows: listed.rows };
}

/**
 * True when the platform has taken this item off the air
 * (`is_admin_approved = false`, written by the admin app). Retrieval already
 * excludes such a row, so this is not what keeps it from answering — it is what
 * stops the tenant from being handed a control that would do nothing: turning
 * the item back on, or paying for a re-crawl of content that cannot be served.
 * Editing and deleting stay open, exactly as under the KB-upload gate.
 *
 * Missing row → false: the caller's own "not found" branch owns that case.
 */
async function isAdminDisabled(teamId: string, rowId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select({ isAdminApproved: knowledgeDocuments.isAdminApproved })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, teamId),
      ),
    )
    .limit(1);
  return row ? row.isAdminApproved === false : false;
}

/* ── TEXT (single big block, replaces the prior TEXT row) ───────────────── */

export async function saveKnowledgeText(
  teamId: string,
  text: string,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;
  const trimmed = text.trim();

  const db = getDb();

  // Soft-delete any existing TEXT rows so the latest paste is authoritative.
  await db
    .update(knowledgeDocuments)
    .set({ isDeleted: true, deletedAt: new Date(), deletedBy: scope.userId })
    .where(
      and(
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.docTag, "TEXT"),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    );

  if (trimmed.length > 0) {
    // Completes INLINE like manual FAQs. Written keyword-searchable (embedding =
    // NULL); the embedder worker fills the bge-m3 vector out-of-band.
    const row: NewKnowledgeDocument = {
      teamId: scope.teamId,
      docTag: "TEXT",
      uploadedContent: { title: "Knowledge text", desc: null },
      content: trimmed,
      embedding: null,
      approvalStatus: "APPROVED",
      jobStatus: "SUCCESS",
      jobCompletedAt: new Date(),
      extractedContentType: "faq",
      createdBy: scope.userId,
    };
    const inserted = await db
      .insert(knowledgeDocuments)
      .values(row)
      .returning({ id: knowledgeDocuments.id });
    await notifyWorkerContentTypesRefresh(scope.teamId);
    await triggerKnowledgeEmbedding(inserted.map((r) => r.id));
  }

  // The TEXT row was replaced (or cleared) — drop cached AI answers so stale
  // replies can't keep quoting the previous text.
  try {
    await invalidateAnswerCache(scope.teamId);
  } catch {
    /* best-effort */
  }

  return refreshRows(teamId, ["TEXT"], "Knowledge text saved.");
}

/* ── FAQ (single + bulk) ────────────────────────────────────────────────── */

function faqContent(question: string, answer: string): string {
  return `Q: ${question}\nA: ${answer}`;
}

/**
 * Best-effort: ask the widget worker to rebuild its allowed-content-types
 * cache for the team — the same call Cloud Run makes after indexing
 * (`content_type_refresh.py`). Needed by write paths that complete INLINE
 * (manual FAQs) so a team's first "faq" row still becomes classifiable in the
 * widget without a Cloud Run round-trip. Never throws.
 */
async function notifyWorkerContentTypesRefresh(teamId: string): Promise<void> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return;
  try {
    await fetch(
      `${baseUrl}/team-metadata/${encodeURIComponent(teamId)}/refresh-allowed-content-types`,
      {
        method: "POST",
        headers: { "X-RC-API-KEY": apiKey },
        cache: "no-store",
      },
    );
  } catch {
    // Best-effort — the worker also self-heals on its next cold cache miss.
  }
}

/**
 * Best-effort: ask the rc-knowledge-embedder worker to embed the given rows with
 * bge-m3 (the same model queries use). Dashboard-side knowledge writes complete
 * inline with embedding = NULL (keyword-searchable) and hand embedding to the
 * worker — mirroring Cloud Run, so ALL vectors come from one model/space and no
 * embedding runs in Node. The rows are addressed by id (manual FAQ/text rows are
 * top-level, file_ref_id = NULL). Never throws: on failure the rows stay
 * keyword-only and re-embed on the next trigger.
 */
async function triggerKnowledgeEmbedding(ids: string[]): Promise<void> {
  const clean = ids.filter((id) => typeof id === "string" && id.length > 0);
  if (clean.length === 0) return;
  const baseUrl = process.env.EMBEDDER_WORKER_URL?.trim().replace(/\/$/, "");
  // Reuse the shared WEBHOOK_SECRET_KEY (already in the dashboard env) — it must
  // equal the embedder worker's WEBHOOK_SECRET_KEY, which validates x-webhook-key.
  const key = process.env.WEBHOOK_SECRET_KEY?.trim();
  if (!baseUrl || !key) return; // not configured — rows stay keyword-only
  try {
    await fetch(`${baseUrl}/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-webhook-key": key },
      body: JSON.stringify({ ids: clean }),
      cache: "no-store",
    });
  } catch {
    // Best-effort — rows stay keyword-only and re-embed on the next trigger.
  }
}

/**
 * Manual FAQs complete INLINE — no Cloud Run hand-off. The Cloud Run FAQ
 * pipeline does no AI and no embedding (it stores the typed content verbatim
 * and flips the row APPROVED/SUCCESS — see cloud-run text_kind_handler.py), so
 * the round-trip was pure status-flipping overhead. The typed Q/A IS the
 * retrievable content, served via `extracted_content_type = "faq"`.
 */
export async function addKnowledgeFaq(
  teamId: string,
  question: string,
  answer: string,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const q = question.trim();
  const a = answer.trim();
  if (!q || !a) {
    return { error: "Both a question and an answer are required." };
  }

  const db = getDb();
  const content = faqContent(q, a);
  // Written keyword-searchable (embedding = NULL); the embedder worker fills the
  // bge-m3 vector out-of-band.
  const embedding = null;
  const row: NewKnowledgeDocument = {
    teamId: resolved.scope.teamId,
    docTag: "FAQ",
    // title = question, desc = answer (structured mirror of `content`, which
    // stays the single retrievable "Q: …\nA: …" string the AI reads).
    uploadedContent: { title: q, desc: a },
    content,
    embedding,
    approvalStatus: "APPROVED",
    jobStatus: "SUCCESS",
    jobCompletedAt: new Date(),
    extractedContentType: "faq",
    createdBy: resolved.scope.userId,
  };
  const inserted = await db
    .insert(knowledgeDocuments)
    .values(row)
    .returning({ id: knowledgeDocuments.id });

  // Inline completion skips Cloud Run, so ping the worker's content-type
  // cache ourselves (Cloud Run used to do this after indexing).
  await notifyWorkerContentTypesRefresh(resolved.scope.teamId);
  await triggerKnowledgeEmbedding(inserted.map((r) => r.id));

  return refreshRows(teamId, ["FAQ"], "FAQ added.");
}

/**
 * Edit an existing manual FAQ's question/answer in place. Stays inline like
 * {@link addKnowledgeFaq}; the answer cache is dropped so stale replies can't
 * keep quoting the old answer.
 */
export async function updateKnowledgeFaq(
  teamId: string,
  rowId: string,
  question: string,
  answer: string,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const q = question.trim();
  const a = answer.trim();
  if (!q || !a) {
    return { error: "Both a question and an answer are required." };
  }

  const db = getDb();
  const content = faqContent(q, a);
  // Clear the stale vector on edit; the embedder worker re-embeds the new
  // wording out-of-band (never leave a vector describing the old text).
  const result = await db
    .update(knowledgeDocuments)
    .set({
      uploadedContent: { title: q, desc: a },
      content,
      embedding: null,
      approvalStatus: "APPROVED",
      jobStatus: "SUCCESS",
      jobCompletedAt: new Date(),
      updatedBy: resolved.scope.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, resolved.scope.teamId),
        eq(knowledgeDocuments.docTag, "FAQ"),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "FAQ not found." };
  }

  await triggerKnowledgeEmbedding(result.map((r) => r.id));

  // The answer changed — drop cached AI answers so the old wording is never
  // served again.
  try {
    await invalidateAnswerCache(resolved.scope.teamId);
  } catch {
    /* best-effort */
  }

  return refreshRows(teamId, ["FAQ"], "FAQ saved.");
}

export async function addKnowledgeFaqBulk(
  teamId: string,
  pairs: { question: string; answer: string }[],
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }

  const cleaned = pairs
    .map((pair) => ({
      question: pair.question.trim(),
      answer: pair.answer.trim(),
    }))
    .filter((pair) => pair.question && pair.answer);

  if (cleaned.length === 0) {
    return { error: "No valid Q,A pairs were found." };
  }

  // Manual Q/A pairs complete inline — no Cloud Run (see addKnowledgeFaq).
  const db = getDb();
  // Written keyword-searchable (embedding = NULL); the embedder worker fills the
  // bge-m3 vectors out-of-band.
  const contents = cleaned.map((pair) => faqContent(pair.question, pair.answer));
  const rows: NewKnowledgeDocument[] = cleaned.map((pair, i) => ({
    teamId: resolved.scope.teamId,
    docTag: "FAQ",
    uploadedContent: { title: pair.question, desc: pair.answer },
    content: contents[i],
    embedding: null,
    approvalStatus: "APPROVED",
    jobStatus: "SUCCESS",
    jobCompletedAt: new Date(),
    extractedContentType: "faq",
    createdBy: resolved.scope.userId,
  }));
  const inserted = await db
    .insert(knowledgeDocuments)
    .values(rows)
    .returning({ id: knowledgeDocuments.id });

  await notifyWorkerContentTypesRefresh(resolved.scope.teamId);
  await triggerKnowledgeEmbedding(inserted.map((r) => r.id));

  return refreshRows(
    teamId,
    ["FAQ"],
    `${cleaned.length} FAQ${cleaned.length === 1 ? "" : "s"} added.`,
  );
}

/**
 * Normalize a CTA target so users don't have to type the scheme. Accepts web
 * URLs (adds https:// when missing), phone numbers (→ tel:), and emails
 * (→ mailto:). This is why "maps.app.goo.gl/..." or a bare phone number now save.
 */
function normalizeCtaTarget(raw: string): string {
  const v = raw.trim();
  if (/^(https?:|tel:|mailto:)/i.test(v)) return v;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "mailto:" + v;
  if (/^\+?[\d][\d\s().-]{6,}$/.test(v))
    return "tel:" + v.replace(/[^\d+]/g, "");
  return "https://" + v.replace(/^\/+/, "");
}

function isValidCtaTarget(v: string): boolean {
  if (/^(tel:|mailto:)/i.test(v)) return v.length > 5;
  try {
    // eslint-disable-next-line no-new
    new URL(v);
    return true;
  } catch {
    return false;
  }
}

/* ── LINKS (REFLINK) ────────────────────────────────────────────────────── */

export async function addKnowledgeLink(
  teamId: string,
  url: string,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const entered = url.trim();
  if (!entered) {
    return { error: "Enter a URL." };
  }
  // Add https:// when the user omits the scheme (e.g. "example.com").
  const trimmed = /^https?:\/\//i.test(entered)
    ? entered
    : "https://" + entered.replace(/^\/+/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { error: `"${entered}" doesn't look like a valid website link.` };
  }
  // Reject single-label / dot-less hosts (e.g. the "play" in
  // "https://play/ooredoonation.com"), which are almost always a typo for a
  // real domain. Catches a bad link up-front instead of letting it crawl, fail,
  // and look like it "saved".
  const host = parsed.hostname;
  if (!host.includes(".") || host.endsWith(".") || /\s/.test(host)) {
    return {
      error: `"${entered}" isn't a valid website address. Did you mean something like example.com?`,
    };
  }
  if (!isCloudRunConfigured()) {
    return { error: INDEXING_NOT_CONFIGURED };
  }

  const db = getDb();
  const row: NewKnowledgeDocument = {
    teamId: resolved.scope.teamId,
    docTag: "REFLINK",
    uploadedContent: { title: trimmed, desc: null },
    content: trimmed,
    ctaUrl: trimmed,
    approvalStatus: "PROCESSING",
    jobStatus: "PENDING",
    createdBy: resolved.scope.userId,
  };
  const [inserted] = await db
    .insert(knowledgeDocuments)
    .values(row)
    .returning({ id: knowledgeDocuments.id });
  // Crawl + embed happens on Cloud Run (handles bot-blocked hosts via its
  // JS-render fallback); the row stays PENDING until it reports back.
  triggerCloudRunIndex(inserted.id, "REFLINK");

  await logAudit({
    teamId: resolved.scope.teamId,
    actorId: resolved.scope.userId,
    action: "kb.link.added",
    label: "Knowledge link added",
    category: "Knowledge",
    detail: trimmed,
  });

  return refreshRows(teamId, ["REFLINK"], "URL added for indexing.");
}

/**
 * Re-crawl ONE already-added link on demand — the manual counterpart to the
 * daily REFLINK refresh ({@link refreshReflinkBatch}). Same hand-off, same
 * anchor-only rule: Cloud Run re-scrapes the page and upserts the anchor's
 * child chunks in place (idempotent on `(file_ref_id, chunk_index)`), so the
 * customer doesn't have to delete and re-add a URL to pick up a page edit
 * before the nightly run reaches it.
 *
 * The anchor is flipped back to PENDING/PROCESSING so the list immediately
 * shows "Indexing…" and the realtime `knowledge_doc_processed` event moves it
 * to Trained/Failed like a fresh add. Its CHILD chunks are left untouched and
 * stay APPROVED throughout, so the AI keeps answering from the previous crawl
 * while the new one runs — a re-index never opens a knowledge gap.
 */
export async function reindexKnowledgeLink(
  teamId: string,
  rowId: string,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  if (!isCloudRunConfigured()) {
    return { error: INDEXING_NOT_CONFIGURED };
  }

  const db = getDb();
  // Anchor rows only (file_ref_id IS NULL) — a child chunk carries no URL, so
  // re-indexing one is meaningless. Team-scoped so a row id from another
  // tenant can't be re-crawled on our bill.
  const [anchor] = await db
    .select({
      id: knowledgeDocuments.id,
      jobStatus: knowledgeDocuments.jobStatus,
      isAdminApproved: knowledgeDocuments.isAdminApproved,
      ctaUrl: knowledgeDocuments.ctaUrl,
      content: knowledgeDocuments.content,
    })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, resolved.scope.teamId),
        eq(knowledgeDocuments.docTag, "REFLINK"),
        isNull(knowledgeDocuments.fileRefId),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .limit(1);

  if (!anchor) {
    return { error: "That link is no longer in your knowledge base." };
  }
  // Switched off by the platform — a re-crawl would burn extraction credits on
  // pages that cannot be served (the crawl's chunks inherit the switch too).
  if (!anchor.isAdminApproved) {
    return { error: ADMIN_DISABLED_MESSAGE };
  }
  // Already in flight — re-firing would just queue a duplicate crawl.
  if (anchor.jobStatus === "PENDING" || anchor.jobStatus === "PROCESSING") {
    return { error: "This link is already being indexed." };
  }

  await db
    .update(knowledgeDocuments)
    .set({
      approvalStatus: "PROCESSING",
      jobStatus: "PENDING",
      jobCompletedAt: null,
      // Drop a previous run's failure reason so the pill can't show a stale
      // "why did this fail" while the new crawl is in flight.
      errorDetails: null,
    })
    .where(eq(knowledgeDocuments.id, anchor.id));

  triggerCloudRunIndex(anchor.id, "REFLINK");

  await logAudit({
    teamId: resolved.scope.teamId,
    actorId: resolved.scope.userId,
    action: "kb.link.reindexed",
    label: "Knowledge link re-indexed",
    category: "Knowledge",
    detail: anchor.ctaUrl ?? anchor.content ?? anchor.id,
  });

  return refreshRows(teamId, ["REFLINK"], "Re-indexing started.");
}

/* ── PDF attachments (offers / upsells / CTA buttons) ───────────────────── */

/**
 * STEP 1 of attaching a PDF: validate the file's metadata + the org's storage
 * quota and return a presigned R2 PUT URL the browser uploads to directly (no
 * bytes through our server, so no body-size cap). Pair with
 * {@link finalizeKnowledgePdfUpload}.
 */
export async function createKnowledgePdfUpload(
  teamId: string,
  meta: { name: string; size: number; type: string },
): Promise<
  | { ok: true; uploadUrl: string; objectKey: string; contentType: string }
  | { ok: false; error: string; denied?: boolean }
> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { ok: false, error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const name = (meta.name ?? "").trim();
  if (!name) {
    return { ok: false, error: "Select a PDF to upload." };
  }
  const quota = await checkStorageQuotaForTeam(scope.teamId, meta.size);
  if (!quota.ok) {
    return { ok: false, error: quota.error };
  }
  return presignKnowledgePdfUpload(scope.teamId, {
    name,
    size: meta.size,
    type: meta.type,
  });
}

/**
 * STEP 2: the browser has PUT the bytes, so confirm the object landed (R2's
 * authoritative size and type) and re-check the quota against that real size.
 * Row-less, like the image finalize — the offer / CTA row persists the key on
 * save, so a cancelled form leaves no row behind.
 */
export async function finalizeKnowledgePdfUpload(
  teamId: string,
  objectKey: string,
): Promise<
  | { ok: true; objectKey: string; size: number }
  | { ok: false; error: string; denied?: boolean }
> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { ok: false, error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const key = (objectKey ?? "").trim();
  if (!isOwnPdfKey(scope.teamId, key)) {
    return { ok: false, error: "Invalid upload reference." };
  }
  const head = await headR2Object(key);
  if (!head.ok) {
    return { ok: false, error: head.error };
  }
  const size = head.size || 0;
  if (head.contentType !== PDF_MIME_TYPE) {
    return { ok: false, error: "Only PDF files can be attached." };
  }
  const validationError = await validateKnowledgeFileMeta({
    size,
    type: head.contentType,
  });
  if (validationError) {
    return { ok: false, error: validationError };
  }
  const quota = await checkStorageQuotaForTeam(scope.teamId, size);
  if (!quota.ok) {
    return { ok: false, error: quota.error };
  }
  return { ok: true, objectKey: key, size };
}

/**
 * Read the validity dates printed in an uploaded offer PDF so the form can
 * prefill them. Best-effort: returns nulls when the PDF states none.
 */
export async function extractPdfOfferDates(
  teamId: string,
  objectKey: string,
): Promise<
  | ({ ok: true } & PdfOfferDates)
  | { ok: false; error: string; denied?: boolean }
> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { ok: false, error: resolved.error, denied: resolved.denied };
  }
  const key = (objectKey ?? "").trim();
  if (!isOwnPdfKey(resolved.scope.teamId, key)) {
    return { ok: false, error: "Invalid upload reference." };
  }
  const file = await getR2ObjectBytes(key, MAX_PDF_DATE_SCAN_BYTES);
  if (!file.ok) return { ok: false, error: file.error };
  const today = new Date().toISOString().slice(0, 10);
  const dates = await extractOfferDatesFromPdf(file.bytes, today);
  return { ok: true, ...dates };
}

/** An attached PDF's file name without its extension, or "" with no PDF. */
function pdfTitleFallback(pdf: KnowledgePdfAttachment | null | undefined) {
  return (pdf?.name ?? "").replace(/\.pdf$/i, "").trim().slice(0, 200);
}

/** A key minted by {@link createKnowledgePdfUpload} for THIS team. */
function isOwnPdfKey(teamId: string, key: string): boolean {
  return (
    key.startsWith(`knowledge/${teamId}/attachments/`) && /\.pdf$/i.test(key)
  );
}

type ResolvedPdf = {
  filePath: string;
  fileMeta: { name: string; size: number; mime: string };
  fileSizeBytes: number;
  /** Public URL the button opens. */
  url: string;
};

/**
 * Re-verify a PDF the client says it uploaded, at save time: the key must be
 * this team's own attachment key (a save can't be pointed at someone else's
 * object) and the object must exist — its real size, not the client's, is what
 * gets metered.
 */
async function resolvePdfAttachment(
  teamId: string,
  pdf: KnowledgePdfAttachment,
): Promise<{ ok: true; pdf: ResolvedPdf } | { ok: false; error: string }> {
  const key = (pdf.objectKey ?? "").trim();
  if (!isOwnPdfKey(teamId, key)) {
    return { ok: false, error: "Invalid upload reference." };
  }
  const head = await headR2Object(key);
  if (!head.ok) {
    return { ok: false, error: head.error };
  }
  if (head.contentType !== PDF_MIME_TYPE) {
    return { ok: false, error: "Only PDF files can be attached." };
  }
  const url = publicUrlForObjectKey(key);
  if (!url) {
    return {
      ok: false,
      error: "PDF links aren't available right now. Please try again later.",
    };
  }
  const size = head.size || 0;
  const name =
    (pdf.name ?? "").trim().slice(0, 200) || key.split("/").pop() || "file.pdf";
  return {
    ok: true,
    pdf: {
      filePath: key,
      fileMeta: { name, size, mime: PDF_MIME_TYPE },
      fileSizeBytes: size,
      url,
    },
  };
}

/** Columns that carry a row's PDF — all cleared when it has none. */
function pdfColumns(pdf: ResolvedPdf | null) {
  return {
    filePath: pdf?.filePath ?? null,
    fileMeta: pdf?.fileMeta ?? null,
    fileSizeBytes: pdf?.fileSizeBytes ?? 0,
  };
}

/** Remove a PDF the row no longer points at (replaced or taken off). */
async function purgeReplacedPdf(
  previous: string | null | undefined,
  next: string | null,
): Promise<void> {
  if (previous && previous !== next) await purgeObjectKeys([previous]);
}

/* ── CTA buttons (CTA_LINK) ─────────────────────────────────────────────── */

const CTA_REQUIRED_MESSAGE =
  "A button label, a URL or PDF, and 'when to show' are all required.";

export async function addKnowledgeCta(
  teamId: string,
  input: {
    label: string;
    url: string;
    contextHint: string;
    /** When set, the button opens this PDF and `url` is ignored. */
    pdf?: KnowledgePdfAttachment | null;
  },
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const label = input.label.trim();
  const rawUrl = input.url.trim();
  const contextHint = input.contextHint.trim();

  // All three fields are mandatory — the "when to show" hint is what lets the
  // AI decide when a button is relevant, so a CTA without one is useless. The
  // target is either a typed URL / phone / email or an uploaded PDF.
  if (!label || (!rawUrl && !input.pdf) || !contextHint) {
    return { error: CTA_REQUIRED_MESSAGE };
  }
  let pdf: ResolvedPdf | null = null;
  let url: string;
  if (input.pdf) {
    const attached = await resolvePdfAttachment(resolved.scope.teamId, input.pdf);
    if (!attached.ok) return { error: attached.error };
    pdf = attached.pdf;
    url = pdf.url;
  } else {
    // Accept URLs without a scheme, phone numbers, and emails.
    url = normalizeCtaTarget(rawUrl);
    if (!isValidCtaTarget(url)) {
      return { error: "Enter a valid URL, phone number, or email." };
    }
  }

  const db = getDb();
  // CTA buttons are pure action-button metadata (label + target + hint): the
  // answer engine surfaces them via the ACTION BUTTONS block, never as retrieved
  // content, so there is nothing to crawl or embed. Mark SUCCESS immediately.
  const row: NewKnowledgeDocument = {
    teamId: resolved.scope.teamId,
    docTag: "CTA_LINK",
    uploadedContent: { title: label, desc: contextHint },
    content: contextHint,
    ctaUrl: url,
    ...pdfColumns(pdf),
    displayData: { label, contextHint },
    approvalStatus: "APPROVED",
    jobStatus: "SUCCESS",
    jobCompletedAt: new Date(),
    createdBy: resolved.scope.userId,
  };
  await db.insert(knowledgeDocuments).values(row);

  return refreshRows(teamId, ["CTA_LINK"], "Call-to-action button added.");
}

/** Edit an existing CTA button. Same validation as {@link addKnowledgeCta}. */
export async function updateKnowledgeCta(
  teamId: string,
  rowId: string,
  input: {
    label: string;
    url: string;
    contextHint: string;
    pdf?: KnowledgePdfAttachment | null;
  },
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const label = input.label.trim();
  const rawUrl = input.url.trim();
  const contextHint = input.contextHint.trim();

  if (!label || (!rawUrl && !input.pdf) || !contextHint) {
    return { error: CTA_REQUIRED_MESSAGE };
  }
  let pdf: ResolvedPdf | null = null;
  let url: string;
  if (input.pdf) {
    const attached = await resolvePdfAttachment(resolved.scope.teamId, input.pdf);
    if (!attached.ok) return { error: attached.error };
    pdf = attached.pdf;
    url = pdf.url;
  } else {
    url = normalizeCtaTarget(rawUrl);
    if (!isValidCtaTarget(url)) {
      return { error: "Enter a valid URL, phone number, or email." };
    }
  }

  const db = getDb();
  const [previous] = await db
    .select({ filePath: knowledgeDocuments.filePath })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, resolved.scope.teamId),
        eq(knowledgeDocuments.docTag, "CTA_LINK"),
      ),
    )
    .limit(1);
  const result = await db
    .update(knowledgeDocuments)
    .set({
      uploadedContent: { title: label, desc: contextHint },
      content: contextHint,
      ctaUrl: url,
      ...pdfColumns(pdf),
      displayData: { label, contextHint },
      approvalStatus: "APPROVED",
      jobStatus: "SUCCESS",
      jobCompletedAt: new Date(),
      updatedBy: resolved.scope.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, resolved.scope.teamId),
        eq(knowledgeDocuments.docTag, "CTA_LINK"),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "CTA not found." };
  }
  await purgeReplacedPdf(previous?.filePath, pdf?.filePath ?? null);

  return refreshRows(teamId, ["CTA_LINK"], "Call-to-action button saved.");
}

/* ── OFFERS / PROMO (with start/end auto-expiry dates) ──────────────────── */

/**
 * Searchable `content` line for an offer/upsell row. Offers are delivered via
 * the dedicated OFFERS block (uploaded_content + offer JSONB), but `content`
 * still feeds keyword retrieval and the Offers page search — include BOTH the
 * title and the description so a term in either one matches, e.g.
 *   "Title: Weekend brunch | Description: 2-for-1 mains every Saturday."
 */
function offerContent(title: string, description: string): string {
  return description
    ? `Title: ${title} | Description: ${description}`
    : `Title: ${title}`;
}


export async function addKnowledgeOffer(
  teamId: string,
  input: {
    title: string;
    description: string;
    price: string;
    imageUrl: string | null;
    startDate: string;
    endDate: string;
    ctaLabel?: string;
    ctaUrl?: string;
    /** When set, the offer's button opens this PDF and `ctaUrl` is ignored. */
    pdf?: KnowledgePdfAttachment | null;
    terms?: string;
    heading?: string;
    subheading?: string;
    type?: KnowledgeOfferType;
  },
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  // The name is optional when a PDF is attached — it defaults to the file name.
  const title = input.title.trim() || pdfTitleFallback(input.pdf);
  if (!title) {
    return { error: "An offer title is required." };
  }
  // Dates are optional (NULL = unbounded on that side); only a range with both
  // ends set can be inverted.
  if (input.startDate && input.endDate && input.endDate < input.startDate) {
    return { error: "The end date must be on or after the start date." };
  }

  // An attached PDF is the button's target (the typed URL is ignored). The AI
  // only shares a button that has a label, so default one rather than let a
  // PDF silently never be offered.
  let pdf: ResolvedPdf | null = null;
  if (input.pdf) {
    const attached = await resolvePdfAttachment(resolved.scope.teamId, input.pdf);
    if (!attached.ok) return { error: attached.error };
    pdf = attached.pdf;
  }
  const rawCtaUrl = (input.ctaUrl ?? "").trim();
  const ctaLabel = (input.ctaLabel ?? "").trim() || (pdf ? "View PDF" : "");
  const ctaUrl = pdf ? pdf.url : rawCtaUrl ? normalizeCtaTarget(rawCtaUrl) : "";
  const terms = (input.terms ?? "").trim();
  const heading = (input.heading ?? "").trim();
  const subheading = (input.subheading ?? "").trim();
  const type: KnowledgeOfferType = input.type === "offer" ? "offer" : "upsell";

  const db = getDb();
  const row: NewKnowledgeDocument = {
    teamId: resolved.scope.teamId,
    // Offer vs upsell is first-class at the docTag level (upsell → UPSELL,
    // offer → PROMO). `offer.type` is kept in sync for back-compat / the widget
    // worker, and `extractedContentType` mirrors it for classification.
    docTag: type === "upsell" ? "UPSELL" : "PROMO",
    extractedContentType: type,
    uploadedContent: { title, desc: input.description.trim() || null },
    content: offerContent(title, input.description.trim()),
    // Strip our own host so we keep the object key; a file-embedded external URL
    // is left absolute (see toStoredImagePath).
    imageUrl: toStoredImagePath(input.imageUrl),
    ...pdfColumns(pdf),
    // Schedule window lives in top-level columns (SQL-filterable); metadata
    // stays in the offer JSONB.
    startDate: input.startDate || null,
    endDate: input.endDate || null,
    offer: {
      price: input.price.trim() || null,
      ctaLabel: ctaLabel || null,
      ctaUrl: ctaUrl || null,
      terms: terms || null,
      heading: heading || null,
      subheading: subheading || null,
      type,
    },
    // Offers are delivered via the dedicated OFFERS block (structured `offer`
    // JSONB), never generic retrieval — no crawl/embed needed. Mark SUCCESS.
    approvalStatus: "APPROVED",
    jobStatus: "SUCCESS",
    jobCompletedAt: new Date(),
    createdBy: resolved.scope.userId,
  };
  await db.insert(knowledgeDocuments).values(row);

  return refreshRows(teamId, ["PROMO", "UPSELL"], "Offer added.");
}

/**
 * Update an existing offer/upsell (PROMO/UPSELL) row in place. Scoped by teamId
 * + docTag IN (PROMO, UPSELL) + id so a user can only edit their own offers.
 * Offers are delivered via the dedicated OFFERS block, so the row is marked
 * SUCCESS (no re-index/embedding). The docTag flips if the type changes.
 */
export async function updateKnowledgeOffer(
  teamId: string,
  rowId: string,
  input: {
    title: string;
    description: string;
    price: string;
    imageUrl: string | null;
    startDate: string;
    endDate: string;
    ctaLabel?: string;
    ctaUrl?: string;
    /** When set, the offer's button opens this PDF and `ctaUrl` is ignored. */
    pdf?: KnowledgePdfAttachment | null;
    terms?: string;
    heading?: string;
    subheading?: string;
    type?: KnowledgeOfferType;
  },
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  // The name is optional when a PDF is attached — it defaults to the file name.
  const title = input.title.trim() || pdfTitleFallback(input.pdf);
  if (!title) {
    return { error: "An offer title is required." };
  }
  // Dates are optional (NULL = unbounded on that side); only a range with both
  // ends set can be inverted.
  if (input.startDate && input.endDate && input.endDate < input.startDate) {
    return { error: "The end date must be on or after the start date." };
  }

  // An attached PDF is the button's target (the typed URL is ignored). The AI
  // only shares a button that has a label, so default one rather than let a
  // PDF silently never be offered.
  let pdf: ResolvedPdf | null = null;
  if (input.pdf) {
    const attached = await resolvePdfAttachment(resolved.scope.teamId, input.pdf);
    if (!attached.ok) return { error: attached.error };
    pdf = attached.pdf;
  }
  const rawCtaUrl = (input.ctaUrl ?? "").trim();
  const ctaLabel = (input.ctaLabel ?? "").trim() || (pdf ? "View PDF" : "");
  const ctaUrl = pdf ? pdf.url : rawCtaUrl ? normalizeCtaTarget(rawCtaUrl) : "";
  const terms = (input.terms ?? "").trim();
  const heading = (input.heading ?? "").trim();
  const subheading = (input.subheading ?? "").trim();
  const type: KnowledgeOfferType = input.type === "offer" ? "offer" : "upsell";

  const db = getDb();

  const [previous] = await db
    .select({ filePath: knowledgeDocuments.filePath })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        inArray(knowledgeDocuments.docTag, ["PROMO", "UPSELL"]),
      ),
    )
    .limit(1);
  const result = await db
    .update(knowledgeDocuments)
    .set({
      // The type can flip on edit, so the docTag (and classification) move with
      // it. `offer.type` is kept in sync for the worker / back-compat.
      docTag: type === "upsell" ? "UPSELL" : "PROMO",
      extractedContentType: type,
      uploadedContent: { title, desc: input.description.trim() || null },
      content: offerContent(title, input.description.trim()),
      // Keep the object key for our host; leave file-embedded URLs absolute.
      imageUrl: toStoredImagePath(input.imageUrl),
      ...pdfColumns(pdf),
      // Schedule window in top-level columns; metadata in the offer JSONB.
      startDate: input.startDate || null,
      endDate: input.endDate || null,
      offer: {
        price: input.price.trim() || null,
        ctaLabel: ctaLabel || null,
        ctaUrl: ctaUrl || null,
        terms: terms || null,
        heading: heading || null,
        subheading: subheading || null,
        type,
      },
      // Offers need no embedding (delivered via the OFFERS block) — SUCCESS.
      approvalStatus: "APPROVED",
      jobStatus: "SUCCESS",
      jobCompletedAt: new Date(),
      updatedBy: scope.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        inArray(knowledgeDocuments.docTag, ["PROMO", "UPSELL"]),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "Offer not found." };
  }
  await purgeReplacedPdf(previous?.filePath, pdf?.filePath ?? null);

  return refreshRows(teamId, ["PROMO", "UPSELL"], "Offer saved.");
}

/** Enable/disable one offer/upsell (PROMO/UPSELL) row so the AI surfaces only active ones. */
export async function setKnowledgeOfferActive(
  teamId: string,
  rowId: string,
  active: boolean,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  // Enabling an item the platform has switched off would be a toggle that
  // changes nothing — retrieval excludes it either way. Turning it OFF stays
  // allowed: that is the tenant's own copy of the decision.
  if (active && (await isAdminDisabled(scope.teamId, rowId))) {
    return { error: ADMIN_DISABLED_MESSAGE };
  }

  const db = getDb();
  await db
    .update(knowledgeDocuments)
    .set({ isActive: active })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        inArray(knowledgeDocuments.docTag, ["PROMO", "UPSELL"]),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    );

  return refreshRows(
    teamId,
    ["PROMO", "UPSELL"],
    active ? "Offer enabled." : "Offer disabled.",
  );
}

/**
 * Upload an offer/upsell display image straight to R2 (no DB row). The offer
 * row stores the returned object key in its own `image_url`, so unlike the
 * IMAGE tab we do NOT create a separate knowledge row for it. Pass `existingKey`
 * to overwrite the current object in place (stable path across a replace).
 * Returns the stored object key and a browser-usable (cache-busted) URL.
 */
export async function uploadOfferImage(
  teamId: string,
  file: File,
  existingKey?: string | null,
): Promise<
  { ok: true; objectKey: string; url: string | null } | { ok: false; error: string }
> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }
  const { scope } = resolved;

  const validationError = await validateKnowledgeImage(file);
  if (validationError) {
    return { ok: false, error: validationError };
  }

  const quota = await checkStorageQuotaForTeam(scope.teamId, file.size);
  if (!quota.ok) {
    return {
      ok: false,
      error:
        "Storage limit reached for your plan. Upgrade your plan or remove files to free up space.",
    };
  }

  const uploaded = await uploadKnowledgeImage(teamId, file, existingKey);
  if (!uploaded.ok) {
    return { ok: false, error: uploaded.error };
  }

  return {
    ok: true,
    objectKey: uploaded.filePath,
    // Bust the cache on a same-key replace so the panel preview refreshes.
    url: resolveStoredImageUrl(uploaded.filePath, Date.now()),
  };
}

/* ── IMAGE direct-to-R2 (presigned) — large images (> 2.5 MB) ───────────── */

/**
 * STEP 1 of the direct-to-R2 IMAGE upload (large images only, > the presign
 * threshold): validate the image metadata, enforce the org's storage quota, and
 * hand back a presigned PUT URL the browser uploads to directly — bypassing
 * Vercel's ~4.5 MB serverless body cap, exactly like the large-FILE path
 * ({@link createKnowledgeFileUpload}). No bytes flow through this request. Pass
 * `existingKey` to overwrite the current object in place on a replace (kept only
 * when it sits under this team's images prefix). Pair with
 * {@link finalizeKnowledgeImageUpload} once the browser PUT completes.
 */
export async function createKnowledgeImageUpload(
  teamId: string,
  meta: { name: string; size: number; type: string },
  existingKey?: string | null,
): Promise<
  | { ok: true; uploadUrl: string; objectKey: string; contentType: string }
  | { ok: false; error: string; denied?: boolean }
> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { ok: false, error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const name = (meta.name ?? "").trim();
  if (!name) {
    return { ok: false, error: "Select an image to upload." };
  }

  const validationError = await validateKnowledgeImageMeta({
    size: meta.size,
    type: meta.type,
  });
  if (validationError) {
    return { ok: false, error: validationError };
  }

  // Enforce the org's pooled quota BEFORE handing out an upload URL, so an image
  // that would exceed the plan is never uploaded to R2.
  const quota = await checkStorageQuotaForTeam(scope.teamId, meta.size);
  if (!quota.ok) {
    return { ok: false, error: quota.error };
  }

  const presigned = await presignKnowledgeImageUpload(
    scope.teamId,
    { name, size: meta.size, type: meta.type },
    existingKey,
  );
  if (!presigned.ok) {
    return { ok: false, error: presigned.error };
  }
  return {
    ok: true,
    uploadUrl: presigned.uploadUrl,
    objectKey: presigned.objectKey,
    contentType: presigned.contentType,
  };
}

/**
 * STEP 2 of the direct-to-R2 IMAGE upload: the browser has PUT the bytes to R2,
 * so confirm the object landed (HeadObject — also the authoritative size),
 * re-check the quota against that real size, and hand back the same
 * `{ objectKey, url }` shape as the streamed {@link uploadOfferImage}. This is a
 * row-LESS finalize: the caller persists the returned key on save (Image tab →
 * addKnowledgeImageEntry, Offers → addKnowledgeOffer), so a cancelled create
 * leaves no orphan row — mirroring the streamed path exactly.
 */
export async function finalizeKnowledgeImageUpload(
  teamId: string,
  objectKey: string,
): Promise<
  | { ok: true; objectKey: string; url: string | null; size: number }
  | { ok: false; error: string; denied?: boolean }
> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { ok: false, error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const key = (objectKey ?? "").trim();
  // The key is minted server-side in createKnowledgeImageUpload under the team's
  // own images prefix; reject anything else so a finalize can't attach an
  // arbitrary R2 object to this team.
  const expectedPrefix = `knowledge/${scope.teamId}/images/`;
  if (!key.startsWith(expectedPrefix)) {
    return { ok: false, error: "Invalid upload reference." };
  }

  // Confirm the presigned PUT actually landed and read R2's authoritative size.
  const head = await headR2Object(key);
  if (!head.ok) {
    return { ok: false, error: head.error };
  }

  const size = head.size || 0;
  const validationError = await validateKnowledgeImageMeta({
    size,
    type: head.contentType,
  });
  if (validationError) {
    return { ok: false, error: validationError };
  }

  // Re-check the quota against the REAL uploaded size (the size passed to
  // createKnowledgeImageUpload was client-supplied and only advisory).
  const quota = await checkStorageQuotaForTeam(scope.teamId, size);
  if (!quota.ok) {
    return { ok: false, error: quota.error };
  }

  return {
    ok: true,
    objectKey: key,
    // Bust the cache on a same-key replace so the panel preview refreshes.
    url: resolveStoredImageUrl(key, Date.now()),
    size,
  };
}

/* ── FILE upload (uploaded_knowledge_files + knowledge_document_chunks) ──── */

/**
 * Map the optional `docTag` upload field to a source-row tag. The FAQs tab
 * uploads documents as FAQ_FILE so the source row (and its extracted Q&A chunks)
 * lives under the FAQ tab, not Files; everything else is a Files-dropzone FILE.
 * ("FAQ" is accepted for back-compat with any in-flight client.)
 */
function resolveUploadDocTag(requestedTag: unknown): KnowledgeDocTag {
  return requestedTag === "FAQ_FILE" || requestedTag === "FAQ"
    ? "FAQ_FILE"
    : "FILE";
}

/**
 * Insert the single SOURCE row for an uploaded knowledge file — the upload
 * anchor the R2-event indexing pipeline (R2 → knowledge-index-trigger worker →
 * Cloud Run) looks up by `file_path` to append its extracted chunk rows. Shared
 * by the server-streamed path ({@link uploadKnowledgeFileEntry}) and the
 * direct-to-R2 finalize path ({@link finalizeKnowledgeFileUpload}) so the row
 * shape can never drift between them.
 */
async function insertUploadedFileRow(
  scope: Scope,
  docTag: KnowledgeDocTag,
  file: { path: string; name: string; size: number; mime: string },
): Promise<void> {
  const db = getDb();
  const docRow: NewKnowledgeDocument = {
    teamId: scope.teamId,
    docTag,
    uploadedContent: { title: file.name, desc: null },
    filePath: file.path,
    fileMeta: {
      name: file.name,
      size: file.size,
      mime: file.mime || "application/octet-stream",
    },
    fileSizeBytes: file.size,
    // FAQ document uploads are classified as FAQ content so their extracted Q&A
    // is served via extracted_content_type = "faq" (like manual FAQs). Generic
    // file uploads are classified by the extraction engine, so leave theirs to
    // the column default ("faq") until Cloud Run rewrites it.
    ...(docTag === "FAQ_FILE" ? { extractedContentType: "faq" } : {}),
    approvalStatus: "PROCESSING",
    jobStatus: "PENDING",
    createdBy: scope.userId,
  };
  await db.insert(knowledgeDocuments).values(docRow);
}

/**
 * STEP 1 of the direct-to-R2 upload (large files only): validate the file's
 * metadata, enforce the org's storage quota, and hand back a presigned PUT URL
 * the browser uploads to directly — bypassing Vercel's ~4.5 MB serverless body
 * cap. No DB row is written here; {@link finalizeKnowledgeFileUpload} does that
 * once the browser reports the PUT succeeded.
 */
export async function createKnowledgeFileUpload(
  teamId: string,
  meta: { name: string; size: number; type: string },
): Promise<
  | { ok: true; uploadUrl: string; objectKey: string; contentType: string }
  | { ok: false; error: string; denied?: boolean }
> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { ok: false, error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const name = (meta.name ?? "").trim();
  if (!name) {
    return { ok: false, error: "Select a file to upload." };
  }

  const validationError = await validateKnowledgeFileMeta({
    size: meta.size,
    type: meta.type,
  });
  if (validationError) {
    return { ok: false, error: validationError };
  }

  // Enforce the org's pooled quota BEFORE handing out an upload URL, so a file
  // that would exceed the plan is never uploaded to R2.
  const quota = await checkStorageQuotaForTeam(scope.teamId, meta.size);
  if (!quota.ok) {
    return { ok: false, error: quota.error };
  }

  const presigned = await presignKnowledgeFileUpload(scope.teamId, {
    name,
    size: meta.size,
    type: meta.type,
  });
  if (!presigned.ok) {
    return { ok: false, error: presigned.error };
  }
  return {
    ok: true,
    uploadUrl: presigned.uploadUrl,
    objectKey: presigned.objectKey,
    contentType: presigned.contentType,
  };
}

/**
 * STEP 2 of the direct-to-R2 upload: the browser has PUT the bytes to R2, so
 * confirm the object landed (HeadObject — also the authoritative size), re-check
 * the quota against that real size, and write the source row.
 *
 * Indexing then rides the SAME R2-event pipeline as a server-streamed upload: a
 * presigned PUT is an S3 `PutObject`, which fires the bucket's object-create
 * notification exactly like `uploadR2Object` does, so the rc-knowledge-index-
 * trigger worker picks it up and hands off to Cloud Run. That worker already
 * tolerates the event arriving before this row exists (it retries the file_path
 * lookup), so — like the streamed path — we insert the row and do nothing else.
 */
export async function finalizeKnowledgeFileUpload(
  teamId: string,
  input: { objectKey: string; name: string; size: number; type: string; docTag?: string },
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const objectKey = (input.objectKey ?? "").trim();
  const name = (input.name ?? "").trim();
  if (!objectKey || !name) {
    return { error: "Select a file to upload." };
  }

  // The object key is minted server-side in createKnowledgeFileUpload under the
  // team's own prefix; reject anything that doesn't sit under it so a finalize
  // call can't attach an arbitrary R2 object to this team.
  const expectedPrefix = `knowledge/${scope.teamId}/files/`;
  if (!objectKey.startsWith(expectedPrefix)) {
    return { error: "Invalid upload reference." };
  }

  // Confirm the presigned PUT actually landed and read R2's authoritative size.
  const head = await headR2Object(objectKey);
  if (!head.ok) {
    return { error: head.error };
  }

  const size = head.size || input.size;
  const validationError = await validateKnowledgeFileMeta({ size, type: input.type });
  if (validationError) {
    return { error: validationError };
  }

  // Re-check the quota against the REAL uploaded size (the size passed to
  // createKnowledgeFileUpload was client-supplied and only advisory).
  const quota = await checkStorageQuotaForTeam(scope.teamId, size);
  if (!quota.ok) {
    return { error: quota.error };
  }

  const docTag = resolveUploadDocTag(input.docTag);
  await insertUploadedFileRow(scope, docTag, {
    path: objectKey,
    name,
    size,
    mime: input.type || head.contentType || "application/octet-stream",
  });

  return refreshRows(teamId, [docTag], `${name} uploaded.`);
}

export async function uploadKnowledgeFileEntry(
  teamId: string,
  formData: FormData,
): Promise<KnowledgeMutationResult> {
  console.log(`[uploadKnowledgeFileEntry] teamId=${teamId} - start`);
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    console.warn(
      `[uploadKnowledgeFileEntry] teamId=${teamId} - resolveScope failed`,
      resolved.error,
    );
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    console.warn(
      `[uploadKnowledgeFileEntry] teamId=${teamId} - file missing or empty`,
    );
    return { error: "Select a file to upload." };
  }

  const docTag = resolveUploadDocTag(formData.get("docTag"));

  // Validate the file before touching R2 or the org's quota.
  const validationError = await validateKnowledgeFile(file);
  if (validationError) {
    console.warn(
      `[uploadKnowledgeFileEntry] teamId=${teamId} - file validation failed: ${validationError}`,
    );
    return { error: validationError };
  }

  // Enforce the org's pooled storage quota BEFORE uploading to R2 or
  // inserting rows, so nothing is stored when the upload would exceed the plan.
  const quota = await checkStorageQuotaForTeam(scope.teamId, file.size);
  if (!quota.ok) {
    console.warn(
      `[uploadKnowledgeFileEntry] teamId=${teamId} - quota check failed: ${quota.error}`,
    );
    return { error: quota.error };
  }

  console.log(
    `[uploadKnowledgeFileEntry] teamId=${teamId} - uploading file '${file.name}', size=${file.size}`,
  );
  const uploaded = await uploadKnowledgeFile(teamId, file);
  if (!uploaded.ok) {
    console.error(
      `[uploadKnowledgeFileEntry] teamId=${teamId} - uploadKnowledgeFile failed: ${uploaded.error}`,
    );
    return { error: uploaded.error };
  }

  // Single SOURCE row — the upload anchor. Server-side indexing (R2 event →
  // knowledge-index-trigger worker → Cloud Run) looks this row up by
  // file_path and appends its extracted chunk rows with file_ref_id → this id.
  console.log(
    `[uploadKnowledgeFileEntry] teamId=${teamId} - inserting knowledgeDocuments row for file: '${file.name}'`,
  );
  await insertUploadedFileRow(scope, docTag, {
    path: uploaded.filePath,
    name: file.name,
    size: file.size,
    mime: file.type,
  });

  // Every accepted file type (incl. images) is indexed by Cloud Run: the R2
  // object-create event drives R2 → queue → rc-knowledge-index-trigger worker
  // → Cloud Run knowledge-doc-handler, which appends the extracted chunk rows.
  // Nothing is indexed in this process.
  console.log(
    `[uploadKnowledgeFileEntry] teamId=${teamId} - '${file.name}' handed to R2 → Cloud Run pipeline`,
  );

  console.log(
    `[uploadKnowledgeFileEntry] teamId=${teamId} - completed upload for file: '${file.name}'`,
  );
  return refreshRows(teamId, [docTag], `${file.name} uploaded.`);
}

/* ── IMAGE upload (single; bulk = caller loops) ─────────────────────────── */

export async function uploadKnowledgeImageEntry(
  teamId: string,
  formData: FormData,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const files = formData
    .getAll("images")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  if (files.length === 0) {
    return { error: "Select one or more images to upload." };
  }

  // Name gating: the image-item form (KnowledgeBaseTabs) sends a `name` field and
  // requires it BEFORE the file may be uploaded. Callers that don't send the
  // field at all (e.g. the offer/promo image picker, which names the item at
  // save time) keep the legacy behaviour of naming the row after the filename.
  const nameProvided = formData.has("name");
  const providedName = (formData.get("name") ?? "").toString().trim();
  if (nameProvided && !providedName) {
    return { error: "Enter a name for this item before uploading an image." };
  }

  const db = getDb();
  let saved = 0;
  // Track bytes committed in this batch so a multi-image upload can't overshoot
  // the pooled quota by checking each image against the same starting usage.
  let pendingBytes = 0;
  let quotaReached = false;

  for (const file of files) {
    // Validate before touching R2 or the org's quota.
    const validationError = await validateKnowledgeImage(file);
    if (validationError) {
      continue;
    }

    // Enforce the org's pooled storage quota BEFORE uploading to R2 or
    // inserting rows, accounting for images already committed in this batch.
    const quota = await checkStorageQuotaForTeam(
      scope.teamId,
      pendingBytes + file.size,
    );
    if (!quota.ok) {
      quotaReached = true;
      break;
    }

    const uploaded = await uploadKnowledgeImage(teamId, file);
    if (!uploaded.ok) {
      continue;
    }
    pendingBytes += file.size;

    // The tenant's name + description seed the searchable content; Cloud Run's
    // image pipeline then folds in what vision reads off the picture (the R2
    // PUT above is what triggers it). Use the supplied name when the caller
    // gated on it; otherwise fall back to the filename (offer/promo path names
    // the item later).
    const title = providedName || file.name;
    const docRow: NewKnowledgeDocument = {
      teamId: scope.teamId,
      docTag: "IMAGE",
      uploadedContent: { title, desc: null },
      content: title,
      filePath: uploaded.filePath,
      // Store the host-independent R2 object key, not the absolute URL — the
      // public host is prepended at read time (resolveStoredImageUrl).
      imageUrl: uploaded.filePath,
      fileMeta: { name: file.name, size: file.size, mime: file.type },
      fileSizeBytes: file.size,
      // APPROVED + PENDING: retrieval gates on approval_status, never on
      // job_status, so the image is live and title-searchable immediately while
      // extraction is still owed. PENDING is also what stops Cloud Run's
      // idempotency guard from skipping the row — a SUCCESS row is never
      // extracted.
      approvalStatus: "APPROVED",
      jobStatus: "PENDING",
      createdBy: scope.userId,
    };
    await db.insert(knowledgeDocuments).values(docRow);
    saved += 1;
  }

  if (saved === 0) {
    return {
      error: quotaReached
        ? "Storage limit reached for your plan. Upgrade your plan or remove files to free up space."
        : "No images could be uploaded.",
    };
  }

  return await refreshRows(
    teamId,
    ["IMAGE"],
    `${saved} image${saved === 1 ? "" : "s"} uploaded.`,
  );
}

/* ── IMAGE replace (swap the file on an existing IMAGE row) ──────────────── */

/**
 * Replace the image FILE on an existing IMAGE row without creating a new row —
 * used by the edit side panel. Reuses the same storage path as upload
 * (`uploadKnowledgeImage` → R2 object key), so the row keeps a host-independent
 * key in `image_url`. Metadata (name/description/price) is unchanged; edit it
 * separately via `updateKnowledgeImageEntry`.
 */
export async function replaceKnowledgeImageEntry(
  teamId: string,
  rowId: string,
  formData: FormData,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Select an image to upload." };
  }

  const validationError = await validateKnowledgeImage(file);
  if (validationError) {
    return { error: validationError };
  }

  const quota = await checkStorageQuotaForTeam(scope.teamId, file.size);
  if (!quota.ok) {
    return {
      error:
        "Storage limit reached for your plan. Upgrade your plan or remove files to free up space.",
    };
  }

  // Overwrite the existing R2 object in place so the stored path stays stable
  // across a replace (a `?v=` cache-buster is added at read time). Fall back to
  // a fresh key only if the row has no stored object key yet.
  const existingKey = await getImageRowFilePath(scope, rowId);
  if (existingKey === null) {
    return { error: "Image not found." };
  }

  const uploaded = await uploadKnowledgeImage(teamId, file, existingKey);
  if (!uploaded.ok) {
    return { error: uploaded.error };
  }

  return applyReplacedKnowledgeImage(scope, rowId, {
    objectKey: uploaded.filePath,
    meta: { name: file.name, size: file.size, mime: file.type },
  });
}

/**
 * STEP 2 of the direct-to-R2 IMAGE replace (large images only): the browser has
 * PUT the bytes to R2 (overwriting the row's existing object key, minted by
 * {@link createKnowledgeImageUpload} with `existingKey`), so confirm the object
 * landed, re-check the quota against R2's authoritative size, and write the new
 * file fields onto the row. Mirrors the streamed {@link replaceKnowledgeImageEntry}
 * but takes a pre-uploaded key instead of a `File`.
 */
export async function finalizeReplaceKnowledgeImageUpload(
  teamId: string,
  rowId: string,
  input: { objectKey: string; meta?: { name?: string; size?: number; mime?: string } | null },
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const key = (input.objectKey ?? "").trim();
  const expectedPrefix = `knowledge/${scope.teamId}/images/`;
  if (!key.startsWith(expectedPrefix)) {
    return { error: "Invalid upload reference." };
  }

  // Confirm the presigned PUT landed and read R2's authoritative size.
  const head = await headR2Object(key);
  if (!head.ok) {
    return { error: head.error };
  }

  const size = head.size || input.meta?.size || 0;
  const validationError = await validateKnowledgeImageMeta({
    size,
    type: head.contentType || input.meta?.mime,
  });
  if (validationError) {
    return { error: validationError };
  }

  const quota = await checkStorageQuotaForTeam(scope.teamId, size);
  if (!quota.ok) {
    return { error: quota.error };
  }

  return applyReplacedKnowledgeImage(scope, rowId, {
    objectKey: key,
    meta: { name: input.meta?.name, size, mime: input.meta?.mime },
  });
}

/** Read the stored R2 object key of an existing IMAGE row (null = not found). */
async function getImageRowFilePath(
  scope: Scope,
  rowId: string,
): Promise<string | null> {
  const db = getDb();
  const existing = await db
    .select({ filePath: knowledgeDocuments.filePath })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.docTag, "IMAGE"),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .limit(1);
  return existing.length === 0 ? null : existing[0].filePath ?? "";
}

/**
 * Write the new image FILE fields onto an existing IMAGE row (shared by the
 * streamed and presigned replace paths so the row shape can never drift). The
 * typed metadata (name/description/price) is left untouched.
 */
async function applyReplacedKnowledgeImage(
  scope: Scope,
  rowId: string,
  input: { objectKey: string; meta?: { name?: string; size?: number; mime?: string } | null },
): Promise<KnowledgeMutationResult> {
  const db = getDb();
  const result = await db
    .update(knowledgeDocuments)
    .set({
      filePath: input.objectKey,
      // Store the host-independent R2 object key (resolved at read time).
      imageUrl: input.objectKey,
      fileMeta: input.meta ?? null,
      fileSizeBytes: input.meta?.size,
      // A different picture makes any stored description wrong. Reopening the
      // job lets Cloud Run re-extract from the R2 event this replace fires;
      // without it the idempotency guard would skip the row as already SUCCESS.
      jobStatus: "PENDING",
      jobCompletedAt: null,
      updatedBy: scope.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.docTag, "IMAGE"),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "Image not found." };
  }

  return await refreshRows(scope.teamId, ["IMAGE"], "Image updated.");
}

/* ── IMAGE details (persist typed Name/Description/Price/Currency/URL) ───── */

/**
 * Normalise the typed IMAGE fields into their row columns (shared by the add
 * and update paths so the two can never drift). Builds the embeddable
 * `content` string the answer engine reads by combining the typed fields into
 * one human-readable line, e.g.
 *   "Chicken Burger — Juicy grilled chicken. Price: USD 25. Link: https://..."
 */
function buildImageRowFields(fields: {
  name?: string;
  description?: string;
  price?: string;
  currency?: string;
  url?: string;
}):
  | { error: string }
  | {
      uploadedContent: { title: string; desc: string | null };
      content: string;
      offer: {
        price: string | null;
        currency: string | null;
        url: string | null;
      };
      ctaUrl: string | null;
    } {
  const name = (fields.name ?? "").trim();
  if (!name) {
    return { error: "Enter a name for this item." };
  }
  const description = (fields.description ?? "").trim();
  const price = (fields.price ?? "").trim();
  const currency = (fields.currency ?? "").trim().toUpperCase();
  const url = (fields.url ?? "").trim();

  const priceLabel = price
    ? `Price: ${[currency, price].filter(Boolean).join(" ")}.`
    : "";
  const linkLabel = url ? `Link: ${url}` : "";
  const content =
    [[name, description].filter(Boolean).join(" — "), priceLabel, linkLabel]
      .filter(Boolean)
      .join(" ")
      .trim() || name;

  return {
    uploadedContent: { title: name, desc: description || null },
    content,
    // Keep price/currency/url structured too so they can be reused.
    offer: {
      price: price || null,
      currency: currency || null,
      url: url || null,
    },
    ctaUrl: url || null,
  };
}

/**
 * Create an IMAGE knowledge row from an already-uploaded R2 object key
 * (see `uploadOfferImage` — the row-less upload the side panel uses, so a
 * cancelled create leaves no orphan row) plus the typed metadata. Mirrors
 * `uploadKnowledgeImageEntry`'s row shape: stored APPROVED/SUCCESS with no
 * embedding — the typed name/description IS the searchable content.
 */
export async function addKnowledgeImageEntry(
  teamId: string,
  fields: {
    name?: string;
    description?: string;
    price?: string;
    currency?: string;
    url?: string;
    /** Host-independent R2 object key returned by the upload action. */
    imageKey?: string | null;
    /** Original file metadata captured at upload time (storage accounting). */
    imageMeta?: { name?: string; size?: number; mime?: string } | null;
  },
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const built = buildImageRowFields(fields);
  if ("error" in built) return built;

  const imageKey = (fields.imageKey ?? "").trim();
  if (!imageKey) {
    return { error: "Upload an image first." };
  }

  const db = getDb();
  const docRow: NewKnowledgeDocument = {
    teamId: scope.teamId,
    docTag: "IMAGE",
    uploadedContent: built.uploadedContent,
    content: built.content,
    offer: built.offer,
    ctaUrl: built.ctaUrl,
    filePath: imageKey,
    // Store the host-independent R2 object key, not the absolute URL — the
    // public host is prepended at read time (resolveStoredImageUrl).
    imageUrl: imageKey,
    fileMeta: fields.imageMeta ?? null,
    fileSizeBytes: fields.imageMeta?.size,
    // See uploadKnowledgeImageEntry: live immediately, extraction still owed.
    approvalStatus: "APPROVED",
    jobStatus: "PENDING",
    createdBy: scope.userId,
  };
  await db.insert(knowledgeDocuments).values(docRow);

  return refreshRows(teamId, ["IMAGE"], "Image item added.");
}

/**
 * Persist the typed metadata for an already-uploaded IMAGE row.
 *
 * The image file is saved on selection (see `uploadKnowledgeImageEntry`), but
 * the owner types Name/Description/Price/Currency/URL afterwards and finalises
 * with "Save & Train". This mutation writes those fields onto the existing row
 * so retrieval surfaces them:
 *  - `uploadedContent = { title: name, desc: description }`
 *  - `content` = a combined text string (name + description + price/currency +
 *    url) so it gets embedded and is retrievable by the answer engine (which
 *    reads `content`). The vision-extracted text is appended to this base.
 *  - price/currency/url are also kept structured in `offer` (+ `ctaUrl`) so the
 *    UI / future formatting can reuse them.
 *
 * `extractedText` is the owner's edit of what we read off the picture. It is
 * optional: omit it and the stored extraction is reused untouched (a plain
 * metadata edit must never cost a vision call, nor silently wipe the text).
 * Pass it and it replaces `summary_ai_metadata.vision.description`, which is
 * the key every later recomposition reads back.
 */
export async function updateKnowledgeImageEntry(
  teamId: string,
  rowId: string,
  fields: {
    name?: string;
    description?: string;
    price?: string;
    currency?: string;
    url?: string;
    /** Owner-edited image text; undefined = leave the stored extraction as is. */
    extractedText?: string;
  },
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const built = buildImageRowFields(fields);
  if ("error" in built) return built;

  const db = getDb();
  // The picture has not changed, so a previous extraction is still valid: reuse
  // it rather than paying for vision again on every metadata edit.
  const [existing] = await db
    .select({
      summaryAiMetadata: knowledgeDocuments.summaryAiMetadata,
      jobStatus: knowledgeDocuments.jobStatus,
    })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.docTag, "IMAGE"),
      ),
    )
    .limit(1);
  if (!existing) {
    return { error: "Image item not found." };
  }
  const storedExtraction = readStoredExtraction(existing.summaryAiMetadata);
  // The read is still owed (a fresh upload, or a replaced picture): whatever
  // Cloud Run lands will overwrite both `content` and the stored description,
  // so this save must neither close the job nor accept an edit to text that is
  // about to be replaced.
  const readPending =
    existing.jobStatus === "PENDING" || existing.jobStatus === "PROCESSING";

  const editedExtraction =
    typeof fields.extractedText === "string"
      ? fields.extractedText.trim()
      : null;
  // Only a genuine change counts as an edit — the panel posts the field on
  // every save, and an unchanged one must not block a metadata-only save of a
  // row that is still being read.
  const extractionChanged =
    editedExtraction !== null && editedExtraction !== (storedExtraction ?? "");
  if (extractionChanged) {
    if (readPending) {
      return { error: EXTRACTION_IN_PROGRESS_MESSAGE };
    }
    if (editedExtraction.length > MAX_DESCRIPTION_CHARS) {
      return { error: EXTRACTION_TOO_LONG_MESSAGE };
    }
  }
  const extraction = extractionChanged ? editedExtraction : storedExtraction;

  // `built.content` is the owner-facing line (name — description, price, link);
  // the extraction follows it, exactly as it does on upload.
  const content = extraction
    ? composeImageContent({
        title: built.content,
        extracted: extraction,
      })
    : built.content;

  const result = await db
    .update(knowledgeDocuments)
    .set({
      uploadedContent: built.uploadedContent,
      content,
      offer: built.offer,
      ctaUrl: built.ctaUrl,
      approvalStatus: "APPROVED",
      // Leave a still-owed read alone: marking it SUCCESS here would trip Cloud
      // Run's idempotency guard and the picture would never be read at all.
      ...(readPending
        ? {}
        : { jobStatus: "SUCCESS" as const, jobCompletedAt: new Date() }),
      ...(extractionChanged
        ? {
            summaryAiMetadata: withEditedExtraction(
              existing.summaryAiMetadata,
              editedExtraction,
              scope.userId ?? null,
            ),
          }
        : {}),
      // Cleared because `content` just changed — the row is re-embedded below
      // rather than left serving a vector for the previous wording.
      embedding: null,
      updatedBy: scope.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.docTag, "IMAGE"),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "Image item not found." };
  }

  // `content` changed and its vector was cleared above, so the row must be
  // re-embedded. The PICTURE did not change, so there is nothing for the
  // extraction pipeline to redo — this is the one image path the dashboard
  // still owns end to end.
  after(() => triggerKnowledgeEmbedding([rowId]));

  return refreshRows(teamId, ["IMAGE"], "Image item added.");
}

/* ── CHUNK enrichment / toggle (side panel, any row incl. FILE chunks) ──── */

/**
 * Enable/disable a single knowledge row (works for extraction chunk rows, which
 * the PROMO-scoped setKnowledgeOfferActive cannot touch). Retrieval and the
 * widget RPC both gate on `is_active`, so this genuinely hides/shows the chunk.
 */
export async function setKnowledgeChunkActive(
  teamId: string,
  rowId: string,
  active: boolean,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  // Same rule as the offer toggle: an item the platform switched off cannot be
  // put back on the air from here, but it can still be turned off, edited and
  // deleted.
  if (active && (await isAdminDisabled(scope.teamId, rowId))) {
    return { error: ADMIN_DISABLED_MESSAGE };
  }

  const db = getDb();
  const result = await db
    .update(knowledgeDocuments)
    .set({ isActive: active, updatedBy: scope.userId, updatedAt: new Date() })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "Content not found." };
  }

  // The set of answerable chunks changed — drop stale cached answers.
  try {
    await invalidateAnswerCache(scope.teamId);
  } catch {
    /* best-effort */
  }
  revalidatePath(KB_PATH);
  return { success: active ? "Content enabled." : "Content disabled." };
}

/**
 * Attach an image / CTA / offer to a single extracted chunk by writing its own
 * `image_url` / `cta_url` / `offer` columns (which the widget RPC returns). Only
 * the provided fields are written. The chunk's text is unchanged, so this does
 * NOT re-embed.
 */
export async function updateKnowledgeChunkEnrichment(
  teamId: string,
  rowId: string,
  fields: KnowledgeChunkEnrichment,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const db = getDb();
  const result = await db
    .update(knowledgeDocuments)
    .set({
      ...(fields.imageUrl !== undefined
        ? { imageUrl: toStoredImagePath(fields.imageUrl) }
        : {}),
      ...(fields.ctaUrl !== undefined ? { ctaUrl: fields.ctaUrl } : {}),
      ...(fields.offer !== undefined ? { offer: fields.offer } : {}),
      updatedBy: scope.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "Content not found." };
  }

  try {
    await invalidateAnswerCache(scope.teamId);
  } catch {
    /* best-effort */
  }
  revalidatePath(KB_PATH);
  return { success: "Saved." };
}

/** Upper bound on hand-edited chunk text (guards the embed call and the row). */
const CHUNK_CONTENT_MAX_LENGTH = 20000;

/**
 * Rewrite a single extracted chunk's text — the passage the AI answers from.
 * Used by the chunks side panel for both uploaded documents and crawled pages.
 *
 * The stored `embedding` is derived from `content`, so leaving the old vector
 * in place would let semantic search match the PREVIOUS wording and then serve
 * the new text. We re-embed, and if embeddings are unavailable we null the
 * column rather than keep a vector that no longer describes the row. (Today the
 * pipeline writes no chunk embeddings at all, so this is the defensive path,
 * not the common one.)
 */
export async function updateKnowledgeChunkContent(
  teamId: string,
  rowId: string,
  content: string,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const text = content.trim();
  if (!text) {
    return { error: "Content can't be empty." };
  }
  if (text.length > CHUNK_CONTENT_MAX_LENGTH) {
    return {
      error: `Content is too long (max ${CHUNK_CONTENT_MAX_LENGTH.toLocaleString()} characters).`,
    };
  }

  const db = getDb();
  const result = await db
    .update(knowledgeDocuments)
    .set({
      // Clear the stale vector; the embedder worker re-embeds the new wording
      // out-of-band (never leave a vector describing the old text).
      content: text,
      embedding: null,
      updatedBy: scope.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "Content not found." };
  }

  await triggerKnowledgeEmbedding(result.map((r) => r.id));

  // Cached answers quoted the old text.
  try {
    await invalidateAnswerCache(scope.teamId);
  } catch {
    /* best-effort */
  }
  revalidatePath(KB_PATH);
  return { success: "Content updated." };
}

/** Max length of a content-type label (the column is free-form text). */
const CONTENT_TYPE_MAX_LENGTH = 64;

/**
 * Normalise an editor-typed content type into the shape the retrieval path
 * expects. The widget lowercases every label it loads
 * (workers/rc-widget-websocket/utils/team-metadata.ts) and matches the chunk
 * filter on an exact string, so "Menu Items" typed here MUST land as
 * `menu_items` or the classifier would emit a label that matches no row.
 * Returns null when nothing usable survives.
 */
function normalizeContentType(raw: string): string | null {
  const value = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_{2,}/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!value) return null;
  return value.slice(0, CONTENT_TYPE_MAX_LENGTH);
}

/**
 * Reassign a single chunk's `extracted_content_type` — the label the AI gave it
 * at extraction time, which the widget uses as a retrieval hint.
 *
 * The label is team vocabulary, not a fixed enum: the widget builds its allowed
 * list with a `SELECT DISTINCT` over this column, so writing a brand-new value
 * here adds it to the classifier's options, and clearing the last row carrying
 * an old value removes it. That makes the worker's cached copy stale either
 * way, hence the refresh call — without it the widget keeps offering the old
 * vocabulary until the DO cold-starts.
 */
export async function updateKnowledgeChunkContentType(
  teamId: string,
  rowId: string,
  contentType: string,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const normalized = normalizeContentType(contentType);
  if (!normalized) {
    return {
      error:
        "Enter a content type using letters, numbers, spaces or underscores.",
    };
  }

  const db = getDb();
  const result = await db
    .update(knowledgeDocuments)
    .set({
      extractedContentType: normalized,
      updatedBy: scope.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, rowId),
        eq(knowledgeDocuments.teamId, scope.teamId),
        eq(knowledgeDocuments.isDeleted, false),
      ),
    )
    .returning({ id: knowledgeDocuments.id });

  if (result.length === 0) {
    return { error: "Content not found." };
  }

  // Cached answers were retrieved under the OLD label — drop them.
  try {
    await invalidateAnswerCache(scope.teamId);
  } catch {
    /* best-effort */
  }
  // Server-to-server: rebuild the widget worker's allowed-content-types cache.
  await notifyWorkerContentTypesRefresh(scope.teamId);
  revalidatePath(KB_PATH);
  return { success: "Content type updated." };
}

/**
 * Upload an image to R2 and attach its public URL to a chunk's `image_url`
 * (no new IMAGE row — reuses the storage helper that returns a URL only).
 */
export async function attachKnowledgeChunkImage(
  teamId: string,
  rowId: string,
  file: File,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId, { ingest: true });
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }

  const uploaded = await uploadKnowledgeImage(teamId, file);
  if (!uploaded.ok) {
    return { error: uploaded.error };
  }

  return updateKnowledgeChunkEnrichment(teamId, rowId, {
    // Persist the R2 object key; the public host is added at read time.
    imageUrl: uploaded.filePath,
  });
}

/* ── DELETE (soft row + hard object purge) ──────────────────────────────── */

/**
 * Object keys the given rows own in R2, taken from both columns that can hold
 * one: `file_path` (uploaded documents) and `image_url` (IMAGE/PROMO pictures).
 *
 * `image_url` is NOT always ours — an image extracted from an uploaded
 * document is stored as an absolute foreign URL, and a data: URI is possible
 * too. Those are skipped: they are not keys in our bucket, and handing them to
 * a delete call would at best be a no-op.
 */
function ownedObjectKeys(
  rows: { filePath: string | null; imageUrl: string | null }[],
): string[] {
  const keys = new Set<string>();
  for (const row of rows) {
    for (const raw of [row.filePath, row.imageUrl]) {
      if (!raw?.trim()) continue;
      // Relativize FIRST: a legacy row may hold the full public URL of one of
      // our own objects. toStoredImagePath strips our base (and any ?v=
      // cache-buster), leaving the bare key; a foreign URL or data: URI comes
      // back still absolute and is skipped.
      const key = toStoredImagePath(raw);
      if (key && !isAbsoluteImageRef(key)) keys.add(key);
    }
  }
  return Array.from(keys);
}

/**
 * Permanently remove object keys from R2, skipping any key another LIVE row
 * still references.
 *
 * That guard is what makes this safe to run inline. Keys are not guaranteed
 * unique per row: the image/offer panels deliberately reuse an existing object
 * key when a picture is replaced, so a copied or re-pointed row could share
 * one. Deleting a shared key would silently break the surviving row's image.
 *
 * Best-effort by design — a failure here is logged, never surfaced. The row is
 * already gone from the user's point of view, and an object we failed to
 * delete is wasted space rather than a correctness bug.
 */
async function purgeObjectKeys(objectKeys: string[]): Promise<void> {
  if (objectKeys.length === 0) return;

  try {
    const db = getDb();
    // Match both storage forms: the bare key we write today, and the full
    // public URL a legacy row may still hold for the same object.
    const candidates = Array.from(
      new Set([
        ...objectKeys,
        ...objectKeys
          .map((key) => publicUrlForObjectKey(key))
          .filter((url): url is string => Boolean(url)),
      ]),
    );
    const stillReferenced = await db
      .select({
        filePath: knowledgeDocuments.filePath,
        imageUrl: knowledgeDocuments.imageUrl,
      })
      .from(knowledgeDocuments)
      .where(
        and(
          eq(knowledgeDocuments.isDeleted, false),
          or(
            inArray(knowledgeDocuments.filePath, candidates),
            inArray(knowledgeDocuments.imageUrl, candidates),
          ),
        ),
      );

    const keep = new Set(ownedObjectKeys(stillReferenced));
    const purgeable = objectKeys.filter((key) => !keep.has(key));
    if (purgeable.length === 0) return;

    const result = await deleteR2Objects(purgeable);
    if (!result.ok) {
      console.error("[knowledge] R2 purge skipped", {
        error: result.error,
        keys: purgeable.length,
      });
      return;
    }
    if (result.failedKeys.length > 0) {
      console.error("[knowledge] R2 purge incomplete", {
        failedKeys: result.failedKeys,
      });
    }
  } catch (error) {
    console.error("[knowledge] R2 purge failed", error);
  }
}

export async function deleteKnowledgeRow(
  teamId: string,
  rowId: string,
  docTag: KnowledgeDocTag,
): Promise<KnowledgeMutationResult> {
  const resolved = await resolveScope(teamId);
  if (!resolved.ok) {
    return { error: resolved.error, denied: resolved.denied };
  }
  const { scope } = resolved;

  const db = getDb();
  // The row and its cascade — a FILE/FAQ/REFLINK source row's extracted chunks
  // (file_ref_id → source id) must die with it, or they stay retrievable after
  // the item disappears from the dashboard.
  const targetRows = and(
    or(
      eq(knowledgeDocuments.id, rowId),
      eq(knowledgeDocuments.fileRefId, rowId),
    ),
    eq(knowledgeDocuments.teamId, scope.teamId),
    eq(knowledgeDocuments.isDeleted, false),
  );

  // Read the object keys BEFORE flipping the flag — afterwards these rows are
  // indistinguishable from anything else deleted earlier.
  const doomed = await db
    .select({
      filePath: knowledgeDocuments.filePath,
      imageUrl: knowledgeDocuments.imageUrl,
    })
    .from(knowledgeDocuments)
    .where(targetRows);

  await db
    .update(knowledgeDocuments)
    .set({ isDeleted: true, deletedAt: new Date(), deletedBy: scope.userId })
    .where(targetRows);

  // Purge the bytes. Runs after the DB commit so a storage failure can never
  // leave a live row pointing at an object we already destroyed — the reverse
  // (an orphan object) is merely wasted space, and retrying is safe.
  await purgeObjectKeys(ownedObjectKeys(doomed));

  // The KB changed — drop cached AI answers so stale replies (e.g. mentioning a
  // just-removed link) are never served again.
  try {
    await invalidateAnswerCache(scope.teamId);
  } catch {
    /* cache invalidation is best-effort */
  }

  await logAudit({
    teamId: scope.teamId,
    actorId: scope.userId,
    action: "kb.item.deleted",
    label: "Knowledge item removed",
    category: "Knowledge",
    detail: docTag,
  });

  return refreshRows(teamId, [docTag], "Removed.");
}

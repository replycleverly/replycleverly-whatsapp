"use server";

import {
  assertPermissionSlug,
  requireActionPermission,
} from "@/lib/access/route-guard";

import { validateRequestedTeamId } from "@/lib/team/validation";

import { checkKnowledgeUploadGate } from "./upload-gate";
import {
  getKnowledgeUploadLimits,
  type KnowledgeUploadLimits,
} from "./upload-limits-config";
import {
  getKnowledgeChunksPage,
  getKnowledgeFilesPage,
  getKnowledgeImagesPage,
  getKnowledgeOffersPage,
  getTeamContentTypes,
  getTeamKnowledgeRows,
} from "./queries";
import {
  addKnowledgeCta,
  addKnowledgeFaq,
  addKnowledgeFaqBulk,
  addKnowledgeImageEntry,
  addKnowledgeLink,
  addKnowledgeOffer,
  attachKnowledgeChunkImage,
  createKnowledgeFileUpload,
  createKnowledgeImageUpload,
  createKnowledgePdfUpload,
  deleteKnowledgeRow,
  finalizeKnowledgeFileUpload,
  finalizeKnowledgeImageUpload,
  finalizeKnowledgePdfUpload,
  finalizeReplaceKnowledgeImageUpload,
  reindexKnowledgeLink,
  replaceKnowledgeImageEntry,
  saveKnowledgeText,
  setKnowledgeChunkActive,
  setKnowledgeOfferActive,
  updateKnowledgeChunkContent,
  updateKnowledgeChunkContentType,
  updateKnowledgeChunkEnrichment,
  updateKnowledgeCta,
  updateKnowledgeFaq,
  updateKnowledgeImageEntry,
  updateKnowledgeOffer,
  uploadKnowledgeFileEntry,
  uploadKnowledgeImageEntry,
  uploadOfferImage,
  extractPdfOfferDates,
} from "./mutations";
import type {
  KnowledgeChunkEnrichment,
  KnowledgeDocTag,
  KnowledgeListResult,
  KnowledgeUploadGate,
  KnowledgeOffersPageParams,
  KnowledgeOfferType,
  KnowledgePageParams,
  KnowledgePdfAttachment,
} from "./types";

export async function fetchKnowledgeRows(
  teamId: string,
  docTags?: KnowledgeDocTag[],
) {
  await assertPermissionSlug("ai_setup.view");
  return getTeamKnowledgeRows(teamId, docTags);
}

/**
 * Whether this business may currently add knowledge material, and the reason
 * when it may not. Purely the AFFORDANCE feed for the KB panel: it decides what
 * the banner says and which controls are disabled. Every ingestion action
 * applies the same rule itself (resolveScope's `ingest` option), so a client
 * that never calls this — or calls the action directly — gets the identical
 * refusal with the identical message.
 */
export async function fetchKnowledgeUploadGateAction(
  teamId: string,
): Promise<KnowledgeUploadGate> {
  await assertPermissionSlug("ai_setup.view");
  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) {
    return { allowed: false, reason: scope.error };
  }
  return checkKnowledgeUploadGate(scope.teamId);
}

/**
 * The platform's current file/image upload limits (size caps and allowed types),
 * for the KB panel's hints. Display only: every upload action validates against
 * the same values server-side, so a stale copy here can mislead the label but
 * never let a file through.
 */
export async function fetchKnowledgeUploadLimitsAction(): Promise<KnowledgeUploadLimits> {
  await assertPermissionSlug("ai_setup.view");
  return getKnowledgeUploadLimits();
}

/** What the Knowledge Base panel reads when it opens, in ONE round trip. */
export type KnowledgeBootstrap = {
  rows: KnowledgeListResult;
  /** Null when the check failed — the panel then leaves its controls enabled. */
  gate: KnowledgeUploadGate | null;
  /** Null when the read failed — the panel keeps the code defaults. */
  limits: KnowledgeUploadLimits | null;
};

/**
 * The panel used to open with three separate server actions (upload gate,
 * upload limits, rows), which Next.js runs one at a time. Same reads, same
 * server-side rules, one request. Each read fails on its own: a failed gate or
 * limits read degrades to null exactly as the separate calls did.
 */
export async function fetchKnowledgeBootstrapAction(
  teamId: string,
  docTags?: KnowledgeDocTag[],
): Promise<KnowledgeBootstrap> {
  await assertPermissionSlug("ai_setup.view");

  const [rows, gate, limits] = await Promise.all([
    getTeamKnowledgeRows(teamId, docTags).catch(
      (error): KnowledgeListResult => {
        console.error("[knowledge] bootstrap rows failed", error);
        return { error: "Couldn't load your knowledge base. Please refresh." };
      },
    ),
    validateRequestedTeamId(teamId)
      .then((scope) =>
        scope.ok
          ? checkKnowledgeUploadGate(scope.teamId)
          : { allowed: false as const, reason: scope.error },
      )
      .catch((error) => {
        console.error("[knowledge] bootstrap gate failed", error);
        return null;
      }),
    getKnowledgeUploadLimits().catch((error) => {
      console.error("[knowledge] bootstrap limits failed", error);
      return null;
    }),
  ]);

  return { rows, gate, limits };
}

/** Paginated + searchable list of uploaded FILE source rows (the file cards). */
export async function listKnowledgeFilesPageAction(
  teamId: string,
  params: KnowledgePageParams,
) {
  await assertPermissionSlug("ai_setup.view");
  return getKnowledgeFilesPage(teamId, params);
}

/** Paginated + searchable extracted chunks for one source file. */
export async function listKnowledgeChunksPageAction(
  teamId: string,
  fileRefId: string,
  params: KnowledgePageParams,
) {
  await assertPermissionSlug("ai_setup.view");
  return getKnowledgeChunksPage(teamId, fileRefId, params);
}

/** Paginated + searchable list of IMAGE items (the image cards). */
export async function listKnowledgeImagesPageAction(
  teamId: string,
  params: KnowledgePageParams,
) {
  await assertPermissionSlug("ai_setup.view");
  return getKnowledgeImagesPage(teamId, params);
}

/** Paginated + searchable list of offers/upsells for one sub-tab (type selects docTag). */
export async function listKnowledgeOffersPageAction(
  teamId: string,
  params: KnowledgeOffersPageParams,
) {
  await assertPermissionSlug("ai_setup.view");
  return getKnowledgeOffersPage(teamId, params);
}

/** Enable/disable a single extracted chunk. */
export async function setKnowledgeChunkActiveAction(
  teamId: string,
  rowId: string,
  active: boolean,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return setKnowledgeChunkActive(teamId, rowId, active);
}

/** Rewrite the extracted text of a single chunk (documents and crawled pages). */
export async function updateKnowledgeChunkContentAction(
  teamId: string,
  rowId: string,
  content: string,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return updateKnowledgeChunkContent(teamId, rowId, content);
}

/** The team's existing content-type labels — options for the reassign dropdown. */
export async function listTeamContentTypesAction(teamId: string) {
  await assertPermissionSlug("ai_setup.view");
  return getTeamContentTypes(teamId);
}

/**
 * Reassign the AI-detected content type on a single extracted chunk. Also
 * refreshes the widget worker's cached vocabulary (see the mutation).
 */
export async function updateKnowledgeChunkContentTypeAction(
  teamId: string,
  rowId: string,
  contentType: string,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return updateKnowledgeChunkContentType(teamId, rowId, contentType);
}

/** Attach a CTA / offer (and clear/set image URL) on a single extracted chunk. */
export async function updateKnowledgeChunkEnrichmentAction(
  teamId: string,
  rowId: string,
  fields: KnowledgeChunkEnrichment,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return updateKnowledgeChunkEnrichment(teamId, rowId, fields);
}

/** Upload an image and attach it to a single extracted chunk. */
export async function attachChunkImageAction(
  teamId: string,
  rowId: string,
  formData: FormData,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Select an image to upload." };
  }
  return attachKnowledgeChunkImage(teamId, rowId, file);
}

export async function saveKnowledgeTextAction(teamId: string, text: string) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveKnowledgeText(teamId, text);
}

export async function addKnowledgeFaqAction(
  teamId: string,
  question: string,
  answer: string,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return addKnowledgeFaq(teamId, question, answer);
}

/** Edit an existing manual FAQ's question/answer (side panel). */
export async function updateKnowledgeFaqAction(
  teamId: string,
  rowId: string,
  question: string,
  answer: string,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return updateKnowledgeFaq(teamId, rowId, question, answer);
}

export async function addKnowledgeFaqBulkAction(
  teamId: string,
  pairs: { question: string; answer: string }[],
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return addKnowledgeFaqBulk(teamId, pairs);
}

export async function addKnowledgeLinkAction(teamId: string, url: string) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return addKnowledgeLink(teamId, url);
}

/** Re-crawl one already-indexed link now, instead of waiting for the daily job. */
export async function reindexKnowledgeLinkAction(
  teamId: string,
  rowId: string,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return reindexKnowledgeLink(teamId, rowId);
}

export async function addKnowledgeCtaAction(
  teamId: string,
  input: {
    label: string;
    url: string;
    contextHint: string;
    pdf?: KnowledgePdfAttachment | null;
  },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return addKnowledgeCta(teamId, input);
}

export async function updateKnowledgeCtaAction(
  teamId: string,
  rowId: string,
  input: {
    label: string;
    url: string;
    contextHint: string;
    pdf?: KnowledgePdfAttachment | null;
  },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return updateKnowledgeCta(teamId, rowId, input);
}

export async function addKnowledgeOfferAction(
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
    pdf?: KnowledgePdfAttachment | null;
    terms?: string;
    heading?: string;
    subheading?: string;
    type?: KnowledgeOfferType;
  },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return addKnowledgeOffer(teamId, input);
}

export async function updateKnowledgeOfferAction(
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
    pdf?: KnowledgePdfAttachment | null;
    terms?: string;
    heading?: string;
    subheading?: string;
    type?: KnowledgeOfferType;
  },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return updateKnowledgeOffer(teamId, rowId, input);
}

export async function setKnowledgeOfferActiveAction(
  teamId: string,
  rowId: string,
  active: boolean,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return setKnowledgeOfferActive(teamId, rowId, active);
}

/**
 * Upload an offer/upsell display image to R2 (no DB row — the offer row stores
 * the returned object key). Pass `existingKey` in the FormData to overwrite the
 * current object in place (stable path across a replace). Returns { objectKey,
 * url } for the panel to preview and persist on save.
 */
export async function uploadOfferImageAction(
  teamId: string,
  formData: FormData,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Select an image to upload." };
  }
  const existingKey = formData.get("existingKey");
  const result = await uploadOfferImage(
    teamId,
    file,
    typeof existingKey === "string" && existingKey ? existingKey : null,
  );
  if (!result.ok) return { error: result.error };
  return { objectKey: result.objectKey, url: result.url };
}

/**
 * PDF attachment for an offer / upsell / CTA button — STEP 1. Validates the
 * metadata + quota and returns a presigned R2 PUT URL (metadata only, no bytes).
 * Pair with {@link finalizeKnowledgePdfUploadAction}.
 */
export async function createKnowledgePdfUploadAction(
  teamId: string,
  meta: { name: string; size: number; type: string },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return createKnowledgePdfUpload(teamId, meta);
}

/** PDF attachment — STEP 2: confirm the browser PUT landed in R2. */
export async function finalizeKnowledgePdfUploadAction(
  teamId: string,
  objectKey: string,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return finalizeKnowledgePdfUpload(teamId, objectKey);
}

/**
 * Read the start / end dates printed in an uploaded offer PDF so the offer form
 * can prefill them. Best-effort — both come back null when the PDF has none.
 */
export async function extractKnowledgePdfDatesAction(
  teamId: string,
  objectKey: string,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return extractPdfOfferDates(teamId, objectKey);
}

export async function uploadKnowledgeFileAction(
  teamId: string,
  formData: FormData,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return uploadKnowledgeFileEntry(teamId, formData);
}

/**
 * Large-file upload — STEP 1. Validate the file's metadata + quota and return a
 * presigned R2 PUT URL the browser uploads to directly, bypassing Vercel's
 * ~4.5 MB serverless body cap. No bytes flow through this request (metadata
 * only), so it stays well under the limit. Pair with
 * {@link finalizeKnowledgeFileUploadAction} once the browser PUT completes.
 */
export async function createKnowledgeFileUploadAction(
  teamId: string,
  meta: { name: string; size: number; type: string },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return createKnowledgeFileUpload(teamId, meta);
}

/**
 * Large-file upload — STEP 2. Verify the presigned upload landed in R2 and write
 * the knowledge source row (which the R2-event indexing pipeline picks up). Also
 * metadata only — no file bytes.
 */
export async function finalizeKnowledgeFileUploadAction(
  teamId: string,
  input: {
    objectKey: string;
    name: string;
    size: number;
    type: string;
    docTag?: string;
  },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return finalizeKnowledgeFileUpload(teamId, input);
}

export async function uploadKnowledgeImageAction(
  teamId: string,
  formData: FormData,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return uploadKnowledgeImageEntry(teamId, formData);
}

/**
 * Large-IMAGE upload — STEP 1. Validate the image metadata + quota and return a
 * presigned R2 PUT URL the browser uploads to directly, bypassing Vercel's
 * ~4.5 MB serverless body cap (same as the large-FILE path). Pass `existingKey`
 * to overwrite the current object in place on a replace. Pair with
 * {@link finalizeKnowledgeImageUploadAction} (row-less create/offer) or
 * {@link finalizeReplaceKnowledgeImageUploadAction} (existing IMAGE row).
 */
export async function createKnowledgeImageUploadAction(
  teamId: string,
  meta: { name: string; size: number; type: string },
  existingKey?: string | null,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return createKnowledgeImageUpload(teamId, meta, existingKey);
}

/**
 * Large-IMAGE upload — STEP 2 (row-less). Verify the presigned upload landed in
 * R2 and hand back { objectKey, url } for the panel to preview and persist on
 * save (Image tab → addKnowledgeImageAction, Offers → addKnowledgeOfferAction),
 * mirroring the streamed {@link uploadOfferImageAction}.
 */
export async function finalizeKnowledgeImageUploadAction(
  teamId: string,
  objectKey: string,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return finalizeKnowledgeImageUpload(teamId, objectKey);
}

/**
 * Large-IMAGE upload — STEP 2 (replace an existing IMAGE row's file). Verify the
 * presigned upload landed and write the new file fields onto the row, mirroring
 * the streamed {@link replaceKnowledgeImageAction}.
 */
export async function finalizeReplaceKnowledgeImageUploadAction(
  teamId: string,
  rowId: string,
  input: {
    objectKey: string;
    meta?: { name?: string; size?: number; mime?: string } | null;
  },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return finalizeReplaceKnowledgeImageUpload(teamId, rowId, input);
}

/**
 * Create an IMAGE item from an already-uploaded R2 object key (see
 * uploadOfferImageAction — the row-less upload) plus the typed metadata.
 */
export async function addKnowledgeImageAction(
  teamId: string,
  fields: {
    name?: string;
    description?: string;
    price?: string;
    currency?: string;
    url?: string;
    imageKey?: string | null;
    imageMeta?: { name?: string; size?: number; mime?: string } | null;
  },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return addKnowledgeImageEntry(teamId, fields);
}

/**
 * Save an IMAGE item's typed metadata, and optionally the owner's edit of the
 * text we read off the picture (`extractedText` — omit it to leave what is
 * stored untouched).
 */
export async function updateKnowledgeImageAction(
  teamId: string,
  rowId: string,
  fields: {
    name?: string;
    description?: string;
    price?: string;
    currency?: string;
    url?: string;
    extractedText?: string;
  },
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return updateKnowledgeImageEntry(teamId, rowId, fields);
}

/** Replace the image FILE on an existing IMAGE row (edit panel). */
export async function replaceKnowledgeImageAction(
  teamId: string,
  rowId: string,
  formData: FormData,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return replaceKnowledgeImageEntry(teamId, rowId, formData);
}

export async function deleteKnowledgeRowAction(
  teamId: string,
  rowId: string,
  docTag: KnowledgeDocTag,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return deleteKnowledgeRow(teamId, rowId, docTag);
}

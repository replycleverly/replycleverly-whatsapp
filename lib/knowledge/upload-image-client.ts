"use client";

/**
 * CLIENT-side helpers that upload a knowledge-base IMAGE to R2 using the SAME
 * size-based split as the Files drop-zone (see knowledge-base-tabs.tsx):
 *
 *   • ≤ 2.5 MB (PRESIGN_THRESHOLD_BYTES) → stream through the Server Action, as
 *     before (bytes flow through our server to R2).
 *   • > 2.5 MB → PUT straight to R2 from the browser via a presigned URL,
 *     bypassing Vercel's ~4.5 MB serverless body cap (which a Server Action
 *     can't lift). Only metadata is exchanged with our server.
 *
 * Shared by the Image tab, Offers/Upsells, and the per-chunk image attach so the
 * three picker flows can never drift. Errors are RETURNED (never thrown) as
 * `{ error }` so callers keep their existing `"error" in result` handling.
 */

import {
  createKnowledgeImageUploadAction,
  finalizeKnowledgeImageUploadAction,
  finalizeReplaceKnowledgeImageUploadAction,
  replaceKnowledgeImageAction,
  uploadOfferImageAction,
} from "@/lib/knowledge/actions";
import { PRESIGN_THRESHOLD_BYTES } from "@/lib/knowledge/upload-limits";
import type { KnowledgeMutationResult } from "@/lib/knowledge/types";

export type ImageUploadMeta = { name: string; size: number; mime: string };

export type ImageUploadResult =
  | { objectKey: string; url: string | null; meta: ImageUploadMeta }
  | { error: string };

/** PUT the raw bytes to a presigned R2 URL. Returns null on success, else a message. */
async function putToR2(
  uploadUrl: string,
  contentType: string,
  file: File,
): Promise<string | null> {
  try {
    const response = await fetch(uploadUrl, {
      method: "PUT",
      // Must match the Content-Type the URL was signed with, or R2 rejects it.
      headers: { "Content-Type": contentType },
      body: file,
    });
    if (!response.ok) {
      return `Direct upload failed (${response.status} ${response.statusText}).`;
    }
    return null;
  } catch {
    return "Direct upload failed. Please check your connection and try again.";
  }
}

/**
 * Upload an image to R2 WITHOUT creating a DB row and return its object key +
 * preview URL. Used where the row is written later on save (Image tab create,
 * Offers/Upsells) or where the key is attached to an existing chunk (chunk image
 * attach). Pass `existingKey` to overwrite the current object in place so a
 * replace keeps the stored path stable.
 */
export async function uploadKnowledgeImageToR2(
  teamId: string,
  file: File,
  existingKey?: string | null,
): Promise<ImageUploadResult> {
  const meta: ImageUploadMeta = {
    name: file.name,
    size: file.size,
    mime: file.type,
  };

  if (file.size > PRESIGN_THRESHOLD_BYTES) {
    const type = file.type || "application/octet-stream";
    const created = await createKnowledgeImageUploadAction(
      teamId,
      { name: file.name, size: file.size, type },
      existingKey ?? null,
    );
    if ("error" in created) return { error: created.error };

    const putError = await putToR2(created.uploadUrl, created.contentType, file);
    if (putError) return { error: putError };

    const done = await finalizeKnowledgeImageUploadAction(
      teamId,
      created.objectKey,
    );
    if ("error" in done) return { error: done.error };
    return { objectKey: done.objectKey, url: done.url, meta };
  }

  // Small image: stream through the Server Action (row-less).
  const payload = new FormData();
  payload.append("image", file);
  if (existingKey) payload.append("existingKey", existingKey);
  const result = await uploadOfferImageAction(teamId, payload);
  if ("error" in result) return { error: result.error };
  return { objectKey: result.objectKey, url: result.url, meta };
}

/**
 * Replace the image FILE on an existing IMAGE row. Small images stream through
 * {@link replaceKnowledgeImageAction}; larger ones PUT to R2 (overwriting the
 * row's existing object key) and finalize via
 * {@link finalizeReplaceKnowledgeImageUploadAction}. Returns the standard
 * mutation result so the caller can refresh the row list.
 */
export async function replaceKnowledgeImageFile(
  teamId: string,
  rowId: string,
  file: File,
  existingKey?: string | null,
): Promise<KnowledgeMutationResult> {
  if (file.size > PRESIGN_THRESHOLD_BYTES) {
    const type = file.type || "application/octet-stream";
    const created = await createKnowledgeImageUploadAction(
      teamId,
      { name: file.name, size: file.size, type },
      existingKey ?? null,
    );
    if ("error" in created) return { error: created.error };

    const putError = await putToR2(created.uploadUrl, created.contentType, file);
    if (putError) return { error: putError };

    return finalizeReplaceKnowledgeImageUploadAction(teamId, rowId, {
      objectKey: created.objectKey,
      meta: { name: file.name, size: file.size, mime: file.type },
    });
  }

  const payload = new FormData();
  payload.append("image", file);
  return replaceKnowledgeImageAction(teamId, rowId, payload);
}

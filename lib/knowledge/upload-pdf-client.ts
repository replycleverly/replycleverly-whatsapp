"use client";

/**
 * CLIENT-side helper that uploads a PDF to attach to an offer / upsell / CTA
 * button. Always direct-to-R2 via a presigned URL (only metadata passes through
 * our server), so PDFs aren't held to the ~4.5 MB serverless body cap. Row-less:
 * the offer / CTA row persists the returned key on save. Errors are RETURNED as
 * `{ error }`, matching upload-image-client.ts.
 */

import {
  createKnowledgePdfUploadAction,
  finalizeKnowledgePdfUploadAction,
} from "@/lib/knowledge/actions";
import type { KnowledgePdfAttachment } from "@/lib/knowledge/types";

export async function uploadKnowledgePdfToR2(
  teamId: string,
  file: File,
): Promise<KnowledgePdfAttachment | { error: string }> {
  const type = file.type || "application/octet-stream";
  const created = await createKnowledgePdfUploadAction(teamId, {
    name: file.name,
    size: file.size,
    type,
  });
  if ("error" in created) return { error: created.error };

  try {
    const response = await fetch(created.uploadUrl, {
      method: "PUT",
      // Must match the Content-Type the URL was signed with, or R2 rejects it.
      headers: { "Content-Type": created.contentType },
      body: file,
    });
    if (!response.ok) {
      return {
        error: `Direct upload failed (${response.status} ${response.statusText}).`,
      };
    }
  } catch {
    return {
      error: "Direct upload failed. Please check your connection and try again.",
    };
  }

  const done = await finalizeKnowledgePdfUploadAction(teamId, created.objectKey);
  if ("error" in done) return { error: done.error };
  return { objectKey: done.objectKey, name: file.name };
}

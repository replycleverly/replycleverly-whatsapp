import "server-only";

import { presignR2PutObject, publicUrlForObjectKey, uploadR2Object } from "@/lib/storage/r2";
import {
  validateKnowledgeFileMeta,
  validateKnowledgeImageMeta,
} from "./upload-limits-config";

function sanitizeName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120) || "file"
  );
}

function randomSegment(): string {
  return crypto.randomUUID();
}

export async function validateKnowledgeFile(file: File): Promise<string | null> {
  return await validateKnowledgeFileMeta({ size: file.size, type: file.type });
}

/**
 * The R2 object key for a knowledge upload. Shared by the server-streamed path
 * ({@link uploadKnowledgeObject}) and the direct-to-R2 presigned path so both
 * land objects under the SAME `knowledge/<team>/files|images/...` prefix the
 * R2-event indexing pipeline watches. Same convention either way — nothing
 * downstream can tell how the bytes arrived.
 */
export function knowledgeObjectKey(
  teamId: string,
  kind: "files" | "images" | "attachments",
  fileName: string,
): string {
  return `knowledge/${teamId}/${kind}/${randomSegment()}-${sanitizeName(fileName)}`;
}

/**
 * Mint a presigned PUT URL for a browser-direct knowledge FILE upload, plus the
 * object key the caller must persist on finalize. Validates the file metadata
 * up-front (same rules as the streamed path) so an oversized/unsupported file is
 * rejected before we hand out an upload URL.
 */
export async function presignKnowledgeFileUpload(
  teamId: string,
  meta: { name: string; size: number; type: string },
): Promise<
  { ok: true; uploadUrl: string; objectKey: string; contentType: string }
  | { ok: false; error: string }
> {
  const validationError = await validateKnowledgeFileMeta(meta);
  if (validationError) {
    return { ok: false, error: validationError };
  }
  const contentType = meta.type || "application/octet-stream";
  const objectKey = knowledgeObjectKey(teamId, "files", meta.name);
  const presigned = await presignR2PutObject(objectKey, contentType);
  if (!presigned.ok) {
    return { ok: false, error: presigned.error };
  }
  return { ok: true, uploadUrl: presigned.url, objectKey, contentType };
}

export async function validateKnowledgeImage(file: File): Promise<string | null> {
  return await validateKnowledgeImageMeta({ size: file.size, type: file.type });
}

/**
 * Mint a presigned PUT URL for a browser-direct knowledge IMAGE upload, plus the
 * object key the caller must persist on finalize. Mirrors
 * {@link presignKnowledgeFileUpload} but lands the object under the `images/`
 * prefix. Pass `existingKey` to overwrite the current object in place on a
 * replace (kept only when it already sits under this team's images prefix, so a
 * finalize can't be pointed at an arbitrary R2 object). Validates the metadata
 * up-front (same rules as the streamed path) before handing out an upload URL.
 */
export async function presignKnowledgeImageUpload(
  teamId: string,
  meta: { name: string; size: number; type: string },
  existingKey?: string | null,
): Promise<
  { ok: true; uploadUrl: string; objectKey: string; contentType: string }
  | { ok: false; error: string }
> {
  const validationError = await validateKnowledgeImageMeta(meta);
  if (validationError) {
    return { ok: false, error: validationError };
  }
  const contentType = meta.type || "application/octet-stream";
  const imagesPrefix = `knowledge/${teamId}/images/`;
  const objectKey =
    existingKey && existingKey.startsWith(imagesPrefix)
      ? existingKey
      : knowledgeObjectKey(teamId, "images", meta.name);
  const presigned = await presignR2PutObject(objectKey, contentType);
  if (!presigned.ok) {
    return { ok: false, error: presigned.error };
  }
  return { ok: true, uploadUrl: presigned.url, objectKey, contentType };
}

/** MIME type of a PDF attached to an offer / CTA button. */
export const PDF_MIME_TYPE = "application/pdf";

/**
 * Mint a presigned PUT URL for a browser-direct PDF upload to attach to an offer
 * or a CTA button. PDF only (checked here, then size/type against the platform's
 * file limits). The object lands under `attachments/` — unlike `files/` it is
 * never a knowledge document, so nothing is extracted from it; the offer / CTA
 * row simply links to it.
 */
export async function presignKnowledgePdfUpload(
  teamId: string,
  meta: { name: string; size: number; type: string },
): Promise<
  { ok: true; uploadUrl: string; objectKey: string; contentType: string }
  | { ok: false; error: string }
> {
  if (meta.type !== PDF_MIME_TYPE || !/\.pdf$/i.test(meta.name)) {
    return { ok: false, error: "Only PDF files can be attached." };
  }
  const validationError = await validateKnowledgeFileMeta(meta);
  if (validationError) {
    return { ok: false, error: validationError };
  }
  const objectKey = knowledgeObjectKey(teamId, "attachments", meta.name);
  const presigned = await presignR2PutObject(objectKey, PDF_MIME_TYPE);
  if (!presigned.ok) {
    return { ok: false, error: presigned.error };
  }
  return { ok: true, uploadUrl: presigned.url, objectKey, contentType: PDF_MIME_TYPE };
}

type StorageUploadResult =
  | { ok: true; filePath: string; publicUrl: string | null }
  | { ok: false; error: string };

async function uploadKnowledgeObject(
  teamId: string,
  kind: "files" | "images",
  file: File,
  /**
   * Reuse an existing object key to overwrite the object in place (keeps the
   * stored R2 path stable across a replace). Omit to mint a fresh key.
   */
  existingKey?: string | null,
): Promise<StorageUploadResult> {
  const objectKey = existingKey || knowledgeObjectKey(teamId, kind, file.name);
  const buffer = await file.arrayBuffer();
  const result = await uploadR2Object(
    objectKey,
    buffer,
    file.type || "application/octet-stream",
  );

  if (!result.ok) {
    return { ok: false, error: result.error };
  }

  return {
    ok: true,
    filePath: objectKey,
    publicUrl: publicUrlForObjectKey(objectKey),
  };
}

export async function uploadKnowledgeFile(
  teamId: string,
  file: File,
): Promise<StorageUploadResult> {
  const validationError = await validateKnowledgeFile(file);
  if (validationError) {
    return { ok: false, error: validationError };
  }
  return await uploadKnowledgeObject(teamId, "files", file);
}

export async function uploadKnowledgeImage(
  teamId: string,
  file: File,
  /** Reuse an existing R2 object key to overwrite the image in place. */
  existingKey?: string | null,
): Promise<StorageUploadResult> {
  const validationError = await validateKnowledgeImage(file);
  if (validationError) {
    return { ok: false, error: validationError };
  }
  return await uploadKnowledgeObject(teamId, "images", file, existingKey);
}

import "server-only";

import { APP_CONFIG_KEYS, getAppConfigValues } from "@/lib/app-config";

import {
  checkFileMeta,
  checkImageMeta,
  resolveKnowledgeUploadLimits,
  type KnowledgeUploadLimits,
} from "./upload-limits";

export type { KnowledgeUploadLimits };

/**
 * The knowledge upload limits currently in force — platform-wide settings read
 * from `app_config`, each falling back to its own code default when its row is
 * missing or malformed (see `upload-limits.ts` for the rules and the defaults).
 *
 * One query, uncached, like every app_config read: an operator who tightens a
 * limit mid-incident must see it apply to the very next upload, not after a TTL.
 * A failed read is the defaults — it must never turn into a refusal.
 */
export async function getKnowledgeUploadLimits(): Promise<KnowledgeUploadLimits> {
  const values = await getAppConfigValues([
    APP_CONFIG_KEYS.KNOWLEDGE_MAX_FILE_MB,
    APP_CONFIG_KEYS.KNOWLEDGE_MAX_IMAGE_MB,
    APP_CONFIG_KEYS.KNOWLEDGE_ALLOWED_FILE_TYPES,
    APP_CONFIG_KEYS.KNOWLEDGE_ALLOWED_IMAGE_TYPES,
  ]);
  return resolveKnowledgeUploadLimits({
    maxFileMb: values[APP_CONFIG_KEYS.KNOWLEDGE_MAX_FILE_MB],
    maxImageMb: values[APP_CONFIG_KEYS.KNOWLEDGE_MAX_IMAGE_MB],
    allowedFileTypes: values[APP_CONFIG_KEYS.KNOWLEDGE_ALLOWED_FILE_TYPES],
    allowedImageTypes: values[APP_CONFIG_KEYS.KNOWLEDGE_ALLOWED_IMAGE_TYPES],
  });
}

/**
 * Validate a file's metadata against the limits in force. Pass `limits` when the
 * caller already has them (one read per request), or omit to read them here.
 * Returns an error message, or null when the file is acceptable.
 */
export async function validateKnowledgeFileMeta(
  meta: { size: number; type?: string | null },
  limits?: KnowledgeUploadLimits,
): Promise<string | null> {
  return checkFileMeta(meta, limits ?? (await getKnowledgeUploadLimits()));
}

/** Same as {@link validateKnowledgeFileMeta}, for an image. */
export async function validateKnowledgeImageMeta(
  meta: { size: number; type?: string | null },
  limits?: KnowledgeUploadLimits,
): Promise<string | null> {
  return checkImageMeta(meta, limits ?? (await getKnowledgeUploadLimits()));
}

/**
 * Knowledge FILE / IMAGE upload limits: the shape, the code defaults, and the
 * pure rules that apply a set of limits to a file. No I/O and no `server-only`,
 * so the browser can import it (the presign threshold, the display helpers) and
 * `node --experimental-strip-types` can run its test.
 *
 * WHERE THE LIMITS COME FROM. The numbers and the allowed-type lists are
 * platform-wide settings in `app_config` (`knowledge.max_file_mb`,
 * `knowledge.max_image_mb`, `knowledge.allowed_file_types`,
 * `knowledge.allowed_image_types`), edited from the admin console and read by
 * `upload-limits-config.ts`. The DEFAULT_* values below are what a missing or
 * malformed row falls back to — the values the product shipped with — so an empty
 * table behaves exactly as the hard-coded constants used to.
 *
 * WHAT STAYS IN CODE. {@link PRESIGN_THRESHOLD_BYTES} is not a business setting:
 * it is a consequence of the host's request-body ceiling, so it is not in the
 * table and the admin console cannot change it.
 */

/** Platform default for the largest accepted knowledge file. */
export const DEFAULT_MAX_FILE_MB = 20;

/** Platform default for the largest accepted knowledge image. */
export const DEFAULT_MAX_IMAGE_MB = 20;

/**
 * Files/images at or below this size still ride the Server Action path (bytes
 * streamed through our server to R2). Anything ABOVE it is uploaded straight to
 * R2 from the browser via a presigned URL, because Vercel caps a serverless
 * request body at ~4.5 MB — a limit `next.config.ts` can't raise — so larger
 * uploads 413 before reaching our code. 2.5 MB keeps a comfortable margin under
 * that platform cap.
 */
export const PRESIGN_THRESHOLD_BYTES = 2.5 * 1024 * 1024; // 2.5 MB

export const DEFAULT_ALLOWED_FILE_TYPES: readonly string[] = [
  // PDF
  "application/pdf",
  // Word (.docx) — legacy binary .doc is not supported
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  // Plain text (.txt / .md / .csv)
  "text/plain",
  "text/markdown",
  "text/csv",
  // Spreadsheets (.xlsx) — legacy binary .xls is not supported
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  // PowerPoint (.pptx) — legacy binary .ppt is not supported
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // Images (menus, catalogs, screenshots) — the Files upload UI accepts these.
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
];

/** Image MIME types accepted by the KB image pickers (menus, photos, offers). */
export const DEFAULT_ALLOWED_IMAGE_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
];

/**
 * A resolved set of limits. Plain data (numbers and string arrays) so it can
 * cross the server/client boundary as a Server Action result.
 */
export type KnowledgeUploadLimits = {
  maxFileBytes: number;
  maxImageBytes: number;
  allowedFileTypes: string[];
  allowedImageTypes: string[];
};

const MB = 1024 * 1024;

export const DEFAULT_KNOWLEDGE_UPLOAD_LIMITS: KnowledgeUploadLimits = {
  maxFileBytes: DEFAULT_MAX_FILE_MB * MB,
  maxImageBytes: DEFAULT_MAX_IMAGE_MB * MB,
  allowedFileTypes: [...DEFAULT_ALLOWED_FILE_TYPES],
  allowedImageTypes: [...DEFAULT_ALLOWED_IMAGE_TYPES],
};

/**
 * A size setting in megabytes → bytes. Only a real, positive, finite JSON number
 * counts; anything else (a numeric string, zero, a negative, an object left by a
 * mistyped edit) is the default rather than being coerced — the same rule the
 * boolean app_config reader applies, and for the same reason: a bad edit must
 * never silently become "no uploads" (0) or "unlimited" (Infinity).
 */
function resolveMb(value: unknown, fallbackMb: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value * MB)
    : fallbackMb * MB;
}

/**
 * An allowed-types setting → a clean MIME list. Accepts a JSON array of strings
 * or one comma/space separated string; entries are trimmed and lower-cased. An
 * EMPTY result is treated as malformed and falls back to the default: a list
 * that allows nothing would refuse every upload on the platform, which is what
 * the kill switch is for, not a type list.
 */
function resolveTypes(value: unknown, fallback: readonly string[]): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\s,;]+/)
      : [];
  const cleaned = raw
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  return cleaned.length > 0 ? [...new Set(cleaned)] : [...fallback];
}

/** The four raw `app_config` values → limits, every field defaulted on its own. */
export function resolveKnowledgeUploadLimits(raw: {
  maxFileMb?: unknown;
  maxImageMb?: unknown;
  allowedFileTypes?: unknown;
  allowedImageTypes?: unknown;
}): KnowledgeUploadLimits {
  return {
    maxFileBytes: resolveMb(raw.maxFileMb, DEFAULT_MAX_FILE_MB),
    maxImageBytes: resolveMb(raw.maxImageMb, DEFAULT_MAX_IMAGE_MB),
    allowedFileTypes: resolveTypes(
      raw.allowedFileTypes,
      DEFAULT_ALLOWED_FILE_TYPES,
    ),
    allowedImageTypes: resolveTypes(
      raw.allowedImageTypes,
      DEFAULT_ALLOWED_IMAGE_TYPES,
    ),
  };
}

/** 20 MB, 2.5 MB — a size for a message or a label. */
export function formatLimitMb(bytes: number): string {
  const mb = bytes / MB;
  return `${Number.isInteger(mb) ? mb : Math.round(mb * 10) / 10} MB`;
}

const TYPE_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "Word (.docx)",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    "Excel (.xlsx)",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "PowerPoint (.pptx)",
  "text/plain": "TXT",
  "text/markdown": "MD",
  "text/csv": "CSV",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/jpg": "JPEG",
  "image/webp": "WebP",
  "image/gif": "GIF",
};

/**
 * Allowed MIME types → short labels for a message or a hint ("PDF", "PNG"),
 * de-duplicated in list order. An unrecognised type shows as its MIME string, so
 * a type an operator adds is named rather than silently left out.
 */
export function describeTypes(types: readonly string[]): string[] {
  const labels: string[] = [];
  for (const t of types) {
    const label = TYPE_LABELS[t] ?? t;
    if (!labels.includes(label)) labels.push(label);
  }
  return labels;
}

function joinOr(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")}, or ${items[items.length - 1]}`;
}

/**
 * Validate a file from its metadata alone (size/mime) against `limits`. Returns
 * an error message, or null when acceptable. The direct-to-R2 path has no `File`
 * object on the server, so validation must work off metadata.
 */
export function checkFileMeta(
  meta: { size: number; type?: string | null },
  limits: KnowledgeUploadLimits,
): string | null {
  if (!meta.size || meta.size === 0) {
    return "The selected file is empty.";
  }
  if (meta.size > limits.maxFileBytes) {
    return `Files must be ${formatLimitMb(limits.maxFileBytes)} or smaller.`;
  }
  if (meta.type && !limits.allowedFileTypes.includes(meta.type)) {
    return `Files must be ${joinOr(describeTypes(limits.allowedFileTypes))}.`;
  }
  return null;
}

/** Same as {@link checkFileMeta}, for an IMAGE. */
export function checkImageMeta(
  meta: { size: number; type?: string | null },
  limits: KnowledgeUploadLimits,
): string | null {
  if (!meta.size || meta.size === 0) {
    return "The selected image is empty.";
  }
  if (meta.size > limits.maxImageBytes) {
    return `Images must be ${formatLimitMb(limits.maxImageBytes)} or smaller.`;
  }
  if (meta.type && !limits.allowedImageTypes.includes(meta.type)) {
    return `Images must be ${joinOr(describeTypes(limits.allowedImageTypes))}.`;
  }
  return null;
}

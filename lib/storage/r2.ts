import "server-only";

import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { isDev } from "@/lib/env";

/**
 * Cloudflare R2 via the S3-compatible API.
 *
 * Required env:
 *   CF_ACCOUNT_ID          — Cloudflare account id (endpoint host); falls back
 *                            to CLOUDFLARE_ACCOUNT_ID for existing setups
 *   R2_ACCESS_KEY          — R2 API token access key id
 *   R2_ACCESS_KEY_SECRET   — R2 API token secret
 *   R2_BUCKET_NAME         — target bucket
 * Optional:
 *   R2_PUBLIC_URL          — public base URL for served objects (unified across
 *                            the Next.js app, widget worker, and Cloud Run)
 *   R2_VOICE_BUCKET_NAME   — the PRIVATE bucket the widget worker writes voice-call
 *                            recordings to (its VOICE_RECORDINGS_BUCKET binding:
 *                            rc-voice-recordings, staging rc-voice-recordings-qa).
 *                            Read only through presignVoiceRecordingGet.
 */

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_LOGO_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/svg+xml",
]);

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicBaseUrl: string | null;
};

function devLog(message: string, detail?: unknown) {
  if (!isDev) {
    return;
  }

  if (detail !== undefined) {
    console.log(`[r2] ${message}`, detail);
  } else {
    console.log(`[r2] ${message}`);
  }
}

function getMissingEnvVars(): string[] {
  const missing: string[] = [];

  if (
    !process.env.CF_ACCOUNT_ID?.trim() &&
    !process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  ) {
    missing.push("CF_ACCOUNT_ID");
  }
  if (!process.env.R2_ACCESS_KEY?.trim()) {
    missing.push("R2_ACCESS_KEY");
  }
  if (!process.env.R2_ACCESS_KEY_SECRET?.trim()) {
    missing.push("R2_ACCESS_KEY_SECRET");
  }
  if (!process.env.R2_BUCKET_NAME?.trim()) {
    missing.push("R2_BUCKET_NAME");
  }

  return missing;
}

function getR2Config(): R2Config | null {
  const missing = getMissingEnvVars();
  if (missing.length > 0) {
    return null;
  }

  const accountId = (process.env.CF_ACCOUNT_ID ??
    process.env.CLOUDFLARE_ACCOUNT_ID)!.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY!.trim();
  const secretAccessKey = process.env.R2_ACCESS_KEY_SECRET!.trim();
  const bucketName = process.env.R2_BUCKET_NAME!.trim();

  const publicBaseUrl =
    process.env.R2_PUBLIC_URL?.trim().replace(/\/$/, "") ?? null;

  return { accountId, accessKeyId, secretAccessKey, bucketName, publicBaseUrl };
}

function requireR2Config(): R2Config {
  const missing = getMissingEnvVars();
  if (missing.length > 0) {
    throw new Error(
      isDev
        ? `R2 storage is not configured. Missing environment variable(s): ${missing.join(", ")}.`
        : "Internal server error. Storage not found.",
    );
  }

  return getR2Config()!;
}

let cachedClient: S3Client | null = null;
let cachedClientKey: string | null = null;

function getS3Client(config: R2Config): S3Client {
  // Env is constant per process — reuse the client across requests.
  const clientKey = `${config.accountId}:${config.accessKeyId}`;
  if (!cachedClient || cachedClientKey !== clientKey) {
    cachedClient = new S3Client({
      region: "auto",
      endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
    cachedClientKey = clientKey;
  }
  return cachedClient;
}

/** True when an S3 error means the bucket does not exist yet. */
function isBucketMissingError(error: unknown): boolean {
  const name =
    (error as { name?: string; Code?: string })?.name ??
    (error as { Code?: string })?.Code ??
    "";
  return name === "NoSuchBucket";
}

function isBucketAlreadyExistsError(error: unknown): boolean {
  const name = (error as { name?: string })?.name ?? "";
  return name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists";
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

async function createR2Bucket(
  config: R2Config,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await getS3Client(config).send(
      new CreateBucketCommand({ Bucket: config.bucketName }),
    );
    devLog(`Created bucket "${config.bucketName}"`);
    return { ok: true };
  } catch (error) {
    if (isBucketAlreadyExistsError(error)) {
      devLog(`Bucket "${config.bucketName}" already exists`);
      return { ok: true };
    }

    devLog("Bucket creation failed", error);
    return {
      ok: false,
      error: isDev
        ? `Failed to create R2 bucket: ${errorMessage(error, "unknown error")}`
        : "Internal server error. Bucket creation failed.",
    };
  }
}

async function putR2ObjectOnce(
  config: R2Config,
  objectKey: string,
  body: ArrayBuffer | string,
  contentType: string,
): Promise<
  { ok: true } | { ok: false; error: string; bucketMissing: boolean }
> {
  try {
    await getS3Client(config).send(
      new PutObjectCommand({
        Bucket: config.bucketName,
        Key: objectKey,
        Body: typeof body === "string" ? body : new Uint8Array(body),
        ContentType: contentType,
      }),
    );
    return { ok: true };
  } catch (error) {
    devLog("Upload failed", { objectKey, error });
    return {
      ok: false,
      bucketMissing: isBucketMissingError(error),
      error: `Failed to upload file: ${errorMessage(error, "unknown error")}`,
    };
  }
}

export function brandingLogoObjectKey(teamId: string): string {
  return `branding/${teamId}/logo`;
}

export function publicUrlForObjectKey(objectKey: string): string | null {
  const config = getR2Config();
  if (!config?.publicBaseUrl) {
    return null;
  }

  return `${config.publicBaseUrl}/${objectKey}`;
}

/** Configured R2 public base URL (no trailing slash), or null when unset. */
export function r2PublicBaseUrl(): string | null {
  return getR2Config()?.publicBaseUrl ?? null;
}

/**
 * Inverse of resolveStoredImageUrl for OUR own uploads: turn a public R2 URL
 * back into its host-independent object path (KEEPING any query string such as a
 * `?v=` cache-buster) so it can be persisted relative. Values that aren't under
 * our R2 public base — external URLs, data: URIs, or already-relative paths —
 * are returned unchanged. Empty/null → null.
 */
export function relativizeStoredImageRef(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const base = r2PublicBaseUrl();
  if (base && trimmed.startsWith(`${base}/`)) {
    return trimmed.slice(base.length + 1);
  }
  return trimmed;
}

/**
 * True when an image reference must be used verbatim rather than treated as one
 * of our R2 object keys: an absolute/protocol-relative URL (e.g. an image URL
 * extracted from an uploaded document) or a data: URI.
 */
export function isAbsoluteImageRef(value: string): boolean {
  return /^(?:https?:)?\/\//i.test(value) || /^data:/i.test(value);
}

/**
 * Resolve a *stored* image reference to a browser-usable URL.
 *
 * We persist our own uploads as host-independent R2 object keys (paths) so the
 * public host can change via env without rewriting the DB. External URLs (e.g.
 * an image link embedded in a user-uploaded file) are stored absolute and must
 * be returned as-is. The distinction is made at runtime: absolute/data refs are
 * returned verbatim; anything else is our key and gets the public base URL
 * prepended. Falls back to the raw value when no base URL is configured.
 *
 * `version` (e.g. a row's updatedAt) appends a `?v=` cache-buster to our own
 * object-key URLs so a same-key image replace isn't masked by CDN/browser
 * cache. External/data refs are always returned verbatim (never busted).
 */
export function resolveStoredImageUrl(
  value: string | null | undefined,
  version?: Date | string | number | null,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isAbsoluteImageRef(trimmed)) return trimmed;
  const base = r2PublicBaseUrl();
  const url = base ? `${base}/${trimmed.replace(/^\/+/, "")}` : trimmed;
  const tag =
    version instanceof Date
      ? version.getTime()
      : typeof version === "string"
        ? version.trim()
        : typeof version === "number"
          ? version
          : null;
  return tag ? `${url}?v=${encodeURIComponent(String(tag))}` : url;
}

/**
 * Normalize an image reference for *storage*: strip our own public base URL so
 * we keep the host-independent object key. Foreign absolute URLs (file-embedded
 * links) and data: URIs are kept verbatim; a value that is already a bare key is
 * returned unchanged. `null`/empty collapse to `null`.
 */
export function toStoredImagePath(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const base = r2PublicBaseUrl();
  if (base && trimmed.startsWith(`${base}/`)) {
    // Strip our host and any `?v=` cache-bust query so only the object key
    // remains (a resolved+busted URL must round-trip back to a clean key).
    return trimmed
      .slice(base.length + 1)
      .replace(/^\/+/, "")
      .split("?")[0];
  }
  return trimmed;
}

export function validateBrandingLogoFile(file: File): string | null {
  if (!ALLOWED_LOGO_TYPES.has(file.type)) {
    return "Logo must be a PNG, JPEG, WebP, or SVG image.";
  }

  if (file.size > MAX_LOGO_BYTES) {
    return "Logo must be 2 MB or smaller.";
  }

  return null;
}

export async function uploadR2Object(
  objectKey: string,
  body: ArrayBuffer | string,
  contentType: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  let config: R2Config;

  try {
    config = requireR2Config();
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "R2 storage is not configured.";
    return { ok: false, error: message };
  }

  let result = await putR2ObjectOnce(config, objectKey, body, contentType);

  if (result.ok) {
    devLog(`Uploaded "${objectKey}"`);
    return { ok: true };
  }

  if (!result.bucketMissing) {
    return { ok: false, error: result.error };
  }

  devLog(`Bucket missing, creating "${config.bucketName}"`);

  const createResult = await createR2Bucket(config);
  if (!createResult.ok) {
    return createResult;
  }

  result = await putR2ObjectOnce(config, objectKey, body, contentType);

  if (result.ok) {
    devLog(`Uploaded "${objectKey}" after bucket creation`);
    return { ok: true };
  }

  return { ok: false, error: result.error };
}

/** Default lifetime of a knowledge-upload presigned URL (10 minutes). */
const PRESIGNED_PUT_EXPIRES_SECONDS = 10 * 60;

/**
 * Mint a presigned PUT URL so the BROWSER can upload an object straight to R2,
 * bypassing our own server entirely. This exists because Vercel caps a
 * serverless request body at ~4.5 MB (the `serverActions.bodySizeLimit` in
 * next.config.ts can't lift that platform limit), so larger knowledge files
 * can't be streamed through a Server Action. The client PUTs the bytes to the
 * returned URL and then calls a finalize action that only writes the DB row.
 *
 * The client MUST send the same `Content-Type` header it's signed with here, or
 * R2 rejects the PUT with a signature mismatch. Requires a CORS policy on the
 * bucket that allows PUT from the dashboard origin.
 */
export async function presignR2PutObject(
  objectKey: string,
  contentType: string,
  expiresInSeconds: number = PRESIGNED_PUT_EXPIRES_SECONDS,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  let config: R2Config;
  try {
    config = requireR2Config();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "R2 storage is not configured.";
    return { ok: false, error: message };
  }

  try {
    const url = await getSignedUrl(
      getS3Client(config),
      new PutObjectCommand({
        Bucket: config.bucketName,
        Key: objectKey,
        ContentType: contentType,
      }),
      { expiresIn: expiresInSeconds },
    );
    return { ok: true, url };
  } catch (error) {
    devLog("Presign failed", { objectKey, error });
    return {
      ok: false,
      error: isDev
        ? `Failed to presign upload: ${errorMessage(error, "unknown error")}`
        : "Internal server error. Could not prepare the upload.",
    };
  }
}

/**
 * Confirm a presigned upload actually landed in R2 and read back its authoritative
 * byte size. Used by the finalize step so a DB row is only written for an object
 * that really exists (the browser could have failed the PUT), and so storage
 * accounting uses R2's size rather than a client-supplied number.
 */
export async function headR2Object(
  objectKey: string,
): Promise<
  { ok: true; size: number; contentType: string | null } | { ok: false; error: string }
> {
  let config: R2Config;
  try {
    config = requireR2Config();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "R2 storage is not configured.";
    return { ok: false, error: message };
  }

  try {
    const head = await getS3Client(config).send(
      new HeadObjectCommand({ Bucket: config.bucketName, Key: objectKey }),
    );
    return {
      ok: true,
      size: typeof head.ContentLength === "number" ? head.ContentLength : 0,
      contentType: head.ContentType ?? null,
    };
  } catch (error) {
    devLog("Head object failed", { objectKey, error });
    return {
      ok: false,
      error: "The uploaded file could not be found. Please try uploading again.",
    };
  }
}

/**
 * Download an object's bytes, refusing anything larger than `maxBytes` so a
 * request can't pull an arbitrarily large file into memory.
 */
export async function getR2ObjectBytes(
  objectKey: string,
  maxBytes: number,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; error: string }> {
  let config: R2Config;
  try {
    config = requireR2Config();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "R2 storage is not configured.";
    return { ok: false, error: message };
  }

  try {
    const res = await getS3Client(config).send(
      new GetObjectCommand({ Bucket: config.bucketName, Key: objectKey }),
    );
    if ((res.ContentLength ?? 0) > maxBytes) {
      return { ok: false, error: "The file is too large to read." };
    }
    const body = res.Body;
    if (!body) return { ok: false, error: "The file could not be read." };
    return { ok: true, bytes: Buffer.from(await body.transformToByteArray()) };
  } catch (error) {
    devLog("Get object failed", { objectKey, error });
    return { ok: false, error: "The file could not be read." };
  }
}

/** S3 DeleteObjects caps a single request at 1000 keys. */
const DELETE_OBJECTS_BATCH = 1000;

/**
 * Permanently delete objects from R2. There is no recycle bin and no
 * versioning on the bucket, so a successful call is irreversible — callers
 * must be certain no live row still references the key.
 *
 * Reports per-key failures rather than throwing: deletion runs *after* the DB
 * has already recorded the delete, so a storage hiccup must never fail the
 * user's action. Unknown keys are a no-op success in S3 semantics, which makes
 * a retry of a partially-applied delete safe.
 */
export async function deleteR2Objects(
  objectKeys: string[],
): Promise<
  { ok: true; deleted: number; failedKeys: string[] } | { ok: false; error: string }
> {
  const keys = Array.from(
    new Set(objectKeys.map((key) => key.trim()).filter((key) => key.length > 0)),
  );
  if (keys.length === 0) {
    return { ok: true, deleted: 0, failedKeys: [] };
  }

  let config: R2Config;
  try {
    config = requireR2Config();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "R2 storage is not configured.";
    return { ok: false, error: message };
  }

  const client = getS3Client(config);
  const failedKeys: string[] = [];
  let deleted = 0;

  for (let index = 0; index < keys.length; index += DELETE_OBJECTS_BATCH) {
    const batch = keys.slice(index, index + DELETE_OBJECTS_BATCH);
    try {
      const result = await client.send(
        new DeleteObjectsCommand({
          Bucket: config.bucketName,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      // Quiet mode returns only the failures; everything else succeeded.
      const errors = result.Errors ?? [];
      for (const error of errors) {
        if (error.Key) failedKeys.push(error.Key);
      }
      deleted += batch.length - errors.length;
      if (errors.length > 0) {
        devLog("Delete objects partially failed", { errors });
      }
    } catch (error) {
      devLog("Delete objects failed", { batch, error });
      failedKeys.push(...batch);
    }
  }

  if (deleted > 0) devLog(`Deleted ${deleted} object(s)`);
  return { ok: true, deleted, failedKeys };
}

export async function uploadBrandingLogo(
  teamId: string,
  file: File,
): Promise<
  | { ok: true; logoUrl: string | null; objectKey: string }
  | { ok: false; error: string }
> {
  const validationError = validateBrandingLogoFile(file);
  if (validationError) {
    return { ok: false, error: validationError };
  }

  const objectKey = brandingLogoObjectKey(teamId);
  const buffer = await file.arrayBuffer();
  const uploadResult = await uploadR2Object(objectKey, buffer, file.type);

  if (!uploadResult.ok) {
    return uploadResult;
  }

  // The object key is fixed per team, so a re-upload replaces the bytes behind a
  // URL browsers/CDN have already cached. Append a `?v=` cache-buster (same as
  // the widget avatar and launcher icon) so the new logo is actually fetched.
  const publicUrl = publicUrlForObjectKey(objectKey);

  return {
    ok: true,
    objectKey,
    logoUrl: publicUrl ? `${publicUrl}?v=${Date.now()}` : null,
  };
}

/** How long a recording link stays valid — long enough to press play, short enough not to be shared around. */
const VOICE_RECORDING_LINK_TTL_SECONDS = 300;

/**
 * A short-lived signed GET link for one voice-call recording. The voice bucket
 * is private (no custom domain, no r2.dev), so this is the ONLY way to reach
 * the audio — callers must have verified the agent's access to the
 * conversation first (see lib/conversations/voice-recording.ts).
 */
export async function presignVoiceRecordingGet(
  objectKey: string,
): Promise<
  | { ok: true; url: string; expiresInSeconds: number }
  | { ok: false; error: string }
> {
  const bucketName = process.env.R2_VOICE_BUCKET_NAME?.trim();
  const config = getR2Config();
  if (!config || !bucketName) {
    devLog("Voice recording storage is not configured");
    return { ok: false, error: "Call recordings are unavailable right now." };
  }

  try {
    const url = await getSignedUrl(
      getS3Client(config),
      new GetObjectCommand({ Bucket: bucketName, Key: objectKey }),
      { expiresIn: VOICE_RECORDING_LINK_TTL_SECONDS },
    );
    return { ok: true, url, expiresInSeconds: VOICE_RECORDING_LINK_TTL_SECONDS };
  } catch (error) {
    devLog("Voice recording presign failed", { objectKey, error });
    return { ok: false, error: "Call recordings are unavailable right now." };
  }
}

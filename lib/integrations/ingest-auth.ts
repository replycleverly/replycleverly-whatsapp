import "server-only";

import crypto from "node:crypto";

/**
 * First-party ingest components (the Cloudflare email worker) authenticate
 * with the platform-level INGEST_EMAIL_SECRET header instead of a per-org API
 * key, and must name the target team explicitly in their payload. The secret
 * is mirrored between the app env and the worker's wrangler secret.
 * Constant-time compare; absent env → always false (path disabled).
 */
export function isTrustedIngest(request: Request): boolean {
  const secret = process.env.INGEST_EMAIL_SECRET;
  const provided = request.headers.get("x-ingest-secret");
  if (!secret || !provided) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * The domain teams' review-ingest addresses live on
 * (reviews+<teamId>@<domain>), e.g. "in.replycleverly.com". Null when email
 * ingest isn't configured for this deployment — UI hides the feature.
 */
export function getEmailIngestDomain(): string | null {
  return process.env.INGEST_EMAIL_DOMAIN?.trim() || null;
}

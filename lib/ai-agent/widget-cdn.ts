import { isProduction } from "@/lib/env";

/**
 * CDN host for the built widget bundle (`script.js`, published to R2). The
 * bundle itself has its frame origin + worker hosts baked in at build time
 * (scripts/build-widget.mjs), so each environment must load the bundle that was
 * built for it:
 *
 *   - production → the production CDN.
 *   - every other environment (development, staging/QA, preview) → the staging
 *     (QA) CDN, whose bundle points at the staging frame + widget worker.
 *
 * `NEXT_PUBLIC_WIDGET_CDN_URL` overrides both when set (e.g. to pin a specific
 * build). Kept isomorphic (no "server-only") so the server test-page loader and
 * the client Deployment step share one source of truth.
 */
const PRODUCTION_WIDGET_CDN_URL =
  "https://cdn.replycleverly.xyz/widget/script.js";
const STAGING_WIDGET_CDN_URL =
  "https://qa-bucket.replycleverly.xyz/widget/script.js";

export const WIDGET_CDN_URL =
  process.env.NEXT_PUBLIC_WIDGET_CDN_URL?.trim() ||
  (isProduction ? PRODUCTION_WIDGET_CDN_URL : STAGING_WIDGET_CDN_URL);

// Upload the built widget assets to Cloudflare R2, where they are served from
// the CDN custom domain (e.g. cdn.replycleverly.xyz/widget/script.js and
// cdn.replycleverly.xyz/widget/frame.html). Reuses the same S3-compatible R2
// credentials as lib/storage/r2.ts.
//
// This is meant to run in CI (GitHub Actions, manual dispatch) — never from a
// developer machine. Run `npm run build:widget` first so widget/dist exists.
//
// Two objects are published:
//   widget/dist/script.js   → key "widget/script.js"   (the embed loader)
//   public/widget/frame.html → key "widget/frame.html"  (the iframe UI, served
//                              from FRAME_ORIGIN; see buildFrameUrl in
//                              widget/src/script.js)
//
// Env (from the deploy environment's secrets):
//   CLOUDFLARE_ACCOUNT_ID (or CF_ACCOUNT_ID)   R2 account / endpoint host
//   R2_ACCESS_KEY                               R2 API token access key id
//   R2_ACCESS_KEY_SECRET                        R2 API token secret
//   R2_BUCKET_NAME                              target bucket
//
// Edge purge (all three needed; skipped with a warning when any is unset):
//   CLOUDFLARE_API_TOKEN                        API token with Zone → Cache Purge
//   CLOUDFLARE_ZONE_ID                          zone that fronts the bucket
//   WIDGET_PUBLIC_ORIGIN                        e.g. https://cdn.replycleverly.xyz
//
// Why purge: the CDN edge caches both objects, and a browser takes whatever
// the edge has. Without a purge, a deploy is invisible until the edge copy
// expires — and stale-while-revalidate let it serve the OLD frame.html for a
// week after that. That is exactly what happened on 2026-09-21: script.js
// happened to be re-fetched, frame.html did not, and the two halves of the
// widget ran different builds.
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

// Browser caches 5 min; the CDN edge holds it an hour and may serve stale for
// only 5 more minutes while it revalidates. The purge below is what makes a
// deploy instant; these numbers are the ceiling when the purge is not
// configured. (The old week-long stale-while-revalidate meant a browser could
// be handed a frame.html from a previous deploy for days, even in a fresh
// profile — the staleness was at the edge, not in the browser.)
const CACHE_CONTROL =
  "public, max-age=300, s-maxage=3600, stale-while-revalidate=300";

// The assets to publish. script.js is the built bundle; frame.html is the raw
// iframe document (it references only third-party CDNs and talks to the parent
// via postMessage, so it needs no build-time host injection).
const ASSETS = [
  {
    file: resolve(root, "widget/dist/script.js"),
    key: "widget/script.js",
    contentType: "application/javascript; charset=utf-8",
    buildHint: 'run "npm run build:widget" first',
  },
  {
    file: resolve(root, "public/widget/frame.html"),
    key: "widget/frame.html",
    contentType: "text/html; charset=utf-8",
    buildHint: "expected at public/widget/frame.html",
  },
];

function requireEnv(name, fallbackName) {
  const value =
    process.env[name]?.trim() ||
    (fallbackName ? process.env[fallbackName]?.trim() : "");
  if (!value) {
    const label = fallbackName ? `${name} (or ${fallbackName})` : name;
    console.error(`::error::Missing required env var ${label}`);
    process.exit(1);
  }
  return value;
}

const accountId = requireEnv("CLOUDFLARE_ACCOUNT_ID", "CF_ACCOUNT_ID");
const accessKeyId = requireEnv("R2_ACCESS_KEY");
const secretAccessKey = requireEnv("R2_ACCESS_KEY_SECRET");
const bucketName = requireEnv("R2_BUCKET_NAME");

const client = new S3Client({
  region: "auto",
  endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId, secretAccessKey },
});

for (const asset of ASSETS) {
  let body;
  try {
    body = await readFile(asset.file);
  } catch {
    console.error(`::error::${asset.file} not found — ${asset.buildHint}.`);
    process.exit(1);
  }

  await client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: asset.key,
      Body: body,
      ContentType: asset.contentType,
      CacheControl: CACHE_CONTROL,
    }),
  );

  console.log(
    `deployed → r2://${bucketName}/${asset.key} (${(body.byteLength / 1024).toFixed(1)} KB, Cache-Control: ${CACHE_CONTROL})`,
  );
}

await purgeEdgeCache();

/**
 * Drop the edge copies of the objects just uploaded, so the next browser
 * anywhere gets this deploy. Purge-by-URL, so nothing else on the zone is
 * touched. Optional only so a deploy without the token still publishes; it is
 * loud about it because "deployed but nobody sees it" is the failure mode.
 */
async function purgeEdgeCache() {
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const zoneId = process.env.CLOUDFLARE_ZONE_ID?.trim();
  const origin = process.env.WIDGET_PUBLIC_ORIGIN?.trim().replace(/\/+$/, "");

  if (!apiToken || !zoneId || !origin) {
    console.warn(
      "::warning::Edge cache NOT purged (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ZONE_ID / WIDGET_PUBLIC_ORIGIN unset). " +
        "Browsers may keep getting the previous build from the CDN for up to an hour.",
    );
    return;
  }

  const files = ASSETS.map((asset) => `${origin}/${asset.key}`);
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/purge_cache`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ files }),
    },
  );

  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    const errors = payload?.errors ?? [];
    const detail = errors.map((e) => `${e.code ?? "?"}: ${e.message}`).join("; ") || `HTTP ${response.status}`;
    console.error(`::error::Edge cache purge failed (${detail}).`);
    // 10000 "Authentication error" = the token itself is rejected: not an API
    // token (an R2 key or the Global API Key pasted by mistake), or one that
    // cannot see this zone. 9109/10001-style permission errors = a real token
    // without the Cache Purge permission on this zone.
    console.error(
      "::error::CLOUDFLARE_API_TOKEN must be an API token (My Profile → API Tokens → Create Custom Token) " +
        "with permission Zone → Cache Purge → Purge, Zone Resources → the zone that fronts " +
        `${origin} (CLOUDFLARE_ZONE_ID=${zoneId}). Verify it with: ` +
        'curl -H "Authorization: Bearer $TOKEN" https://api.cloudflare.com/client/v4/user/tokens/verify',
    );
    process.exit(1);
  }

  console.log(`purged edge cache → ${files.join(", ")}`);
}

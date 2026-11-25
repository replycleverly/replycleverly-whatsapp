import type { NextConfig } from "next";

/**
 * Allowlist the Cloudflare R2 public host for next/image. Knowledge images,
 * branding logos, ticket/announcement images, etc. are served from the R2
 * public bucket (R2_PUBLIC_URL, e.g. https://bucket.ping-me.io).
 * next/image rejects any remote host that isn't listed here, which otherwise
 * renders every uploaded image as a broken placeholder. Derived from the env
 * var so it works across environments without hardcoding the host.
 */
const remotePatterns: NonNullable<NextConfig["images"]>["remotePatterns"] = [];

const r2PublicBase = process.env.R2_PUBLIC_URL?.trim();
if (r2PublicBase) {
  try {
    const { protocol, hostname } = new URL(r2PublicBase);
    remotePatterns.push({
      protocol: protocol.replace(":", "") as "http" | "https",
      hostname,
    });
  } catch {
    // Malformed R2_PUBLIC_URL — skip; images just won't load.
  }
}

const nextConfig: NextConfig = {
  images: { remotePatterns },
  experimental: {
    /**
     * Every file upload in the app goes through a Server Action (the browser
     * posts a FormData to e.g. uploadKnowledgeFileAction, which streams it on
     * to R2). Server Actions cap request bodies at 1 MB by default, which is
     * far below what the product already promises and validates against:
     *
     *   knowledge files       20 MB  (lib/knowledge/storage.ts, "Max 20MB per file")
     *   conversation attach.  10 MB  (lib/conversations/send-message.ts)
     *   knowledge images       5 MB  (lib/knowledge/storage.ts)
     *   logo / avatar          2 MB  (lib/storage/r2.ts, lib/ai-agent/widget-mutations.ts)
     *
     * Anything over 1 MB failed with a 413 "Body exceeded 1 MB limit" before
     * reaching that validation. 25 MB covers the largest cap plus multipart
     * overhead; files are uploaded one per request, so this bounds a single
     * file, not a batch. The per-feature checks above remain the real limits —
     * raise them, not this, to allow bigger uploads.
     */
    serverActions: { bodySizeLimit: "25mb" },
  },
};

export default nextConfig;

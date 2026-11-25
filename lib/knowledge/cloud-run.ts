import "server-only";

import { after } from "next/server";

/**
 * Direct dashboard → Cloud Run knowledge-doc-handler hand-off.
 *
 * Most knowledge processing is offloaded to the Cloud Run service
 * (crawl/extract/embed). File uploads reach it via the R2-event pipeline
 * (R2 → queue → rc-knowledge-index-trigger worker → Cloud Run); rows that have
 * no R2 object (TEXT, REFLINK) have no upload event, so the dashboard calls the
 * webhook directly here.
 *
 * The webhook (POST /api/webhook/knowledge-upload) dispatches by `uploaded_kind`
 * to the Text / RefLink / File / FAQ handlers, marks the row PROCESSING before
 * any AI work, then SUCCESS/FAILED at the end. The client status poll reflects
 * that transition — so we don't block the user's save on the crawl/embed. The
 * call is fired via `after()` (post-response) and is best-effort: on failure the
 * row stays PENDING and can be re-triggered.
 *
 * Required env:
 *   CLOUD_RUN_URL       — base URL of the knowledge-doc-handler service
 *   WEBHOOK_SECRET_KEY  — shared x-webhook-key secret (same one the worker uses)
 */

/** Knowledge kinds the Cloud Run webhook knows how to dispatch. */
export type CloudRunKind = "TEXT" | "REFLINK" | "FAQ" | "FILE";

function cloudRunConfig(): { url: string; secret: string } | null {
  const url = process.env.CLOUD_RUN_URL?.trim();
  const secret = process.env.WEBHOOK_SECRET_KEY?.trim();
  if (!url || !secret) return null;
  return { url: url.replace(/\/$/, ""), secret };
}

/** True when the direct Cloud Run hand-off is configured for this environment. */
export function isCloudRunConfigured(): boolean {
  return cloudRunConfig() !== null;
}

/**
 * Fire the Cloud Run webhook for a single knowledge row, best-effort, after the
 * response is sent. Never throws into the caller — a failed hand-off leaves the
 * row PENDING rather than breaking the add/save.
 */
export function triggerCloudRunIndex(
  docId: string,
  kind: CloudRunKind,
  opts: { filePath?: string | null } = {},
): void {
  const config = cloudRunConfig();
  if (!config) {
    // No Cloud Run configured (e.g. local without the service): leave the row
    // PENDING. Nothing else to do — we never process inline for these kinds.
    console.warn(
      `[cloud-run] CLOUD_RUN_URL/WEBHOOK_SECRET_KEY not set; skipping hand-off for doc ${docId} (${kind})`,
    );
    return;
  }

  const body: Record<string, unknown> = { doc_id: docId, uploaded_kind: kind };
  if (opts.filePath) body.file_path = opts.filePath;

  after(async () => {
    try {
      const res = await fetch(`${config.url}/api/webhook/knowledge-upload`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-key": config.secret,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 300);
        console.error(
          `[cloud-run] hand-off rejected for doc ${docId} (${kind}): ${res.status} ${detail}`,
        );
      }
    } catch (error) {
      console.error(
        `[cloud-run] hand-off failed for doc ${docId} (${kind}):`,
        error instanceof Error ? error.message : String(error),
      );
    }
  });
}

import "server-only";

import { getWorkerHttpBaseUrl } from "@/lib/conversations/do-messages";

const RC_API_KEY_HEADER = "X-RC-API-KEY";

/**
 * Drop the widget worker's cached config for a widget token.
 *
 * The worker caches the chatbot_scripts + whitelabel lookup in KV for a short
 * TTL (workers/rc-widget-websocket/utils/widget-config-cache.ts) because
 * `widgetMiddleware` re-reads it on every `/widget/*` request. Any dashboard
 * write to chatbot_scripts — appearance, white-label, the enable/disable
 * toggle, the platform-admin block — must call this, or the change looks like
 * it did not apply until the entry expires.
 *
 * Best-effort and non-blocking by design: a failure here means the widget
 * serves slightly stale config for up to the TTL, which must never be a reason
 * to fail the user's save. Errors are logged, never thrown. When the worker
 * URL or RC_API_KEY is unset (local dev without the worker) it is a no-op.
 */
export async function purgeWidgetConfigCache(
  widgetToken: string | null | undefined,
): Promise<void> {
  if (typeof widgetToken !== "string" || widgetToken.trim() === "") {
    return;
  }

  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return;

  const token = widgetToken.trim();

  try {
    const response = await fetch(
      `${baseUrl}/widget-config/${encodeURIComponent(token)}/purge`,
      {
        method: "POST",
        headers: { [RC_API_KEY_HEADER]: apiKey },
        cache: "no-store",
      },
    );

    if (!response.ok) {
      console.error(
        "[ai-agent] Widget config cache purge failed",
        token,
        response.status,
      );
    }
  } catch (error) {
    console.error("[ai-agent] Widget config cache purge errored", token, error);
  }
}

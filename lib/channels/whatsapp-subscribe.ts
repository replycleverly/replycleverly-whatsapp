import "server-only";

/**
 * Switches on message delivery for a hand-connected WhatsApp number.
 *
 * A WhatsApp Business Account only forwards messages to a Meta app once the
 * app is subscribed to it (`POST /{waba-id}/subscribed_apps`); the webhook URL
 * and verify token set in the app's dashboard are not enough on their own. The
 * app that gets subscribed is the one the access token belongs to, so this
 * needs no app id. Idempotent — safe to call on every save.
 */

const DEFAULT_GRAPH_VERSION = "v21.0";
const GRAPH_TIMEOUT_MS = 10_000;

/** WABA ids are numeric strings; reject anything else before it hits a URL. */
export const WABA_ID_PATTERN = /^\d{5,32}$/;

/** Graph versions look like `v21.0`; the value is interpolated into a URL. */
const GRAPH_VERSION_PATTERN = /^v\d{1,2}\.\d{1,2}$/;

export type SubscribeResult = { ok: true } | { ok: false; error: string };

export async function subscribeWabaToApp(params: {
  wabaId: string;
  accessToken: string;
  graphVersion?: string;
}): Promise<SubscribeResult> {
  const { wabaId, accessToken } = params;
  const graphVersion =
    params.graphVersion && GRAPH_VERSION_PATTERN.test(params.graphVersion)
      ? params.graphVersion
      : DEFAULT_GRAPH_VERSION;
  if (!WABA_ID_PATTERN.test(wabaId)) {
    return {
      ok: false,
      error: "The WhatsApp Business Account ID should be a number.",
    };
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${graphVersion}/${wabaId}/subscribed_apps`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
      },
    );
    if (res.ok) return { ok: true };

    const body = (await res.json().catch(() => null)) as {
      error?: { code?: number; message?: string };
    } | null;
    const code = body?.error?.code;
    // 190 = invalid/expired token; 100/200/10 = token cannot see this account.
    if (code === 190) {
      return {
        ok: false,
        error: "Meta rejected the access token. Generate a new one and save again.",
      };
    }
    if (code === 100 || code === 200 || code === 10) {
      return {
        ok: false,
        error:
          "This access token can't reach that WhatsApp Business Account. Check the account ID and that the token's user has access to the account.",
      };
    }
    return {
      ok: false,
      error: `Meta didn't switch on message delivery (${body?.error?.message ?? res.status}).`,
    };
  } catch {
    return {
      ok: false,
      error: "Couldn't reach Meta to switch on message delivery. Save again to retry.",
    };
  }
}

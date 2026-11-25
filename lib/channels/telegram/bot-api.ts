import "server-only";

/**
 * Minimal Telegram Bot API client for the dashboard — used to check a pasted
 * BotFather token and to register / remove a customer's own bot's webhook.
 * (Message traffic never goes through here: the chat worker sends and receives,
 * see workers/rc-widget-websocket/utils/telegram-bot-api.ts.)
 *
 * The token is part of the URL path, so it is never logged and never included
 * in an error: failures carry only Telegram's own `description`.
 */

const TELEGRAM_API = "https://api.telegram.org";
const REQUEST_TIMEOUT_MS = 10_000;

/** `<bot id>:<secret>` as BotFather issues it. Checked before any network call. */
export const TELEGRAM_BOT_TOKEN_PATTERN = /^(\d{5,20}):[A-Za-z0-9_-]{30,64}$/;

export type TelegramResult<T> =
  | { ok: true; result: T }
  | { ok: false; description: string };

export type TelegramBotUser = {
  id: number;
  is_bot: boolean;
  username?: string;
  first_name?: string;
  can_connect_to_business?: boolean;
};

export type TelegramWebhookInfo = {
  url: string;
  pending_update_count?: number;
  last_error_message?: string;
};

async function call<T>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
): Promise<TelegramResult<T>> {
  try {
    const response = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
    } | null;
    if (response.ok && payload?.ok === true && payload.result !== undefined) {
      return { ok: true, result: payload.result };
    }
    return {
      ok: false,
      description:
        typeof payload?.description === "string"
          ? payload.description
          : `Telegram answered ${response.status}.`,
    };
  } catch {
    return { ok: false, description: "Telegram could not be reached." };
  }
}

export function getMe(token: string) {
  return call<TelegramBotUser>(token, "getMe");
}

export function getWebhookInfo(token: string) {
  return call<TelegramWebhookInfo>(token, "getWebhookInfo");
}

export function setWebhook(
  token: string,
  params: { url: string; secretToken: string; allowedUpdates: string[] },
) {
  return call<boolean>(token, "setWebhook", {
    url: params.url,
    secret_token: params.secretToken,
    allowed_updates: params.allowedUpdates,
  });
}

export function deleteWebhook(token: string) {
  return call<boolean>(token, "deleteWebhook");
}

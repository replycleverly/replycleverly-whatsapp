import "server-only";

import { randomBytes } from "node:crypto";

import {
  channelAppSecretName,
  getVaultSecretByName,
} from "@/lib/integrations/vault";

/**
 * ReplyCleverly's shared Telegram bot (@ReplyCleverlyBot in production,
 * @RCStagingQatBot on staging) — the bot businesses link to their own Telegram
 * account through Telegram Business.
 *
 * Its credentials are one Vault secret per environment, `channel_app_telegram`
 * (`{ botToken, webhookSecret, botId, botUsername }`), written by
 * scripts/telegram/setup-platform-bot.mjs. Never an env var. The chat worker
 * reads the same secret to verify the bot's webhook and to send replies.
 */

export type PlatformTelegramBot = {
  botId: string;
  botUsername: string;
};

/** The shared bot's public identity, or null when it isn't set up here. */
export async function getPlatformTelegramBot(): Promise<PlatformTelegramBot | null> {
  const raw = await getVaultSecretByName(channelAppSecretName("telegram"));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const botId = typeof parsed.botId === "string" ? parsed.botId : null;
    const botUsername =
      typeof parsed.botUsername === "string" ? parsed.botUsername : null;
    if (!botId || !botUsername || typeof parsed.botToken !== "string") {
      return null;
    }
    return { botId, botUsername };
  } catch {
    return null;
  }
}

/**
 * A webhook secret / link code: 32 random bytes as base64url — 43 characters
 * of `A-Za-z0-9_-`, which fits both Telegram's `secret_token` (1–256 chars) and
 * its deep-link `start` parameter (at most 64).
 */
export function randomTelegramToken(): string {
  return randomBytes(32).toString("base64url");
}

/** The chat worker's public base URL (inbound webhooks are served there, not by Next.js). */
export function chatWorkerBaseUrl(): string | null {
  const base = process.env.NEXT_PUBLIC_WEBSOCKET_URL ?? "";
  if (!base) return null;
  const httpBase = base.startsWith("ws://")
    ? base.replace("ws://", "http://")
    : base.startsWith("wss://")
      ? base.replace("wss://", "https://")
      : base;
  return httpBase.replace(/\/$/, "");
}

import "server-only";

import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { auditMetadataForInsert } from "@/lib/audit/metadata";
import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import {
  channelSecretName,
  createVaultSecret,
  deleteVaultSecretByName,
} from "@/lib/integrations/vault";

import {
  getMe,
  getWebhookInfo,
  setWebhook,
  TELEGRAM_BOT_TOKEN_PATTERN,
} from "./bot-api";
import {
  chatWorkerBaseUrl,
  getPlatformTelegramBot,
  randomTelegramToken,
} from "./platform-bot";

/**
 * Fallback connect path: the business pastes its own BotFather token and we do
 * the rest — check the token, store it in Vault with a fresh webhook secret,
 * save the row, and point the bot's webhook at the chat worker as
 * /channels/telegram?bot=<botId> (Telegram never puts the bot's id in an update,
 * so it rides in the URL). The worker verifies each update's
 * X-Telegram-Bot-Api-Secret-Token against the stored secret and fails closed.
 *
 * For businesses without Telegram Premium, or that want a separate support bot.
 * Their clients talk to the bot, not to the person, and there is no 24-hour
 * reply window.
 */

export type OwnBotConnectResult =
  | { ok: true; id: string; botUsername: string; warning?: string }
  | { ok: false; error: string };

export async function connectOwnTelegramBot(params: {
  teamId: string;
  botToken: string;
}): Promise<OwnBotConnectResult> {
  const botToken = params.botToken.trim();
  const shape = botToken.match(TELEGRAM_BOT_TOKEN_PATTERN);
  if (!shape) {
    return {
      ok: false,
      error:
        "That doesn't look like a bot token. Copy the whole token BotFather sent you (it looks like 123456789:AAH…).",
    };
  }

  const workerBase = chatWorkerBaseUrl();
  if (!workerBase) {
    return {
      ok: false,
      error: "Telegram isn't available right now. Please try again later.",
    };
  }

  const me = await getMe(botToken);
  if (!me.ok || !me.result.is_bot) {
    return {
      ok: false,
      error:
        "Telegram didn't accept this token. Check it in @BotFather (/mybots → your bot → API Token) and try again.",
    };
  }
  const botId = String(me.result.id);
  const botUsername = me.result.username ?? botId;

  const platformBot = await getPlatformTelegramBot();
  if (platformBot && platformBot.botId === botId) {
    return {
      ok: false,
      error:
        "This is ReplyCleverly's own bot. Use the \"Your Telegram account\" tab to connect through it.",
    };
  }

  const db = getDb();
  const [taken] = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.channel, "telegram"),
        eq(channelConnections.externalId, botId),
      ),
    )
    .limit(1);
  if (taken) {
    return {
      ok: false,
      error: "This bot is already connected to a ReplyCleverly business.",
    };
  }

  // Seen before we take the bot over, so the success message can say so.
  const previous = await getWebhookInfo(botToken);
  const webhookUrl = `${workerBase}/channels/telegram?bot=${botId}`;
  const replacedOtherService =
    previous.ok && previous.result.url !== "" && previous.result.url !== webhookUrl;

  const connectionId = randomUUID();
  const vaultName = channelSecretName(params.teamId, connectionId);
  const webhookSecret = randomTelegramToken();
  try {
    await createVaultSecret(
      vaultName,
      JSON.stringify({ botToken, webhookSecret }),
      `Telegram bot credentials for connection ${connectionId}`,
    );
    await db.insert(channelConnections).values({
      id: connectionId,
      teamId: params.teamId,
      channel: "telegram",
      externalId: botId,
      displayName: `@${botUsername}`,
      authProvider: "manual",
      credentials: { botToken: `…${botToken.slice(-4)}` },
      metadata: await auditMetadataForInsert(),
    });
  } catch (error) {
    await deleteVaultSecretByName(vaultName).catch(() => {});
    const message = error instanceof Error ? error.message : "";
    return {
      ok: false,
      error: message.includes("uq_channel_connections_channel_external")
        ? "This bot is already connected to a ReplyCleverly business."
        : "We couldn't save this bot. Please try again.",
    };
  }

  // Registered last: once Telegram posts to us, the row and secret it is
  // verified against must already exist.
  const registered = await setWebhook(botToken, {
    url: webhookUrl,
    secretToken: webhookSecret,
    allowedUpdates: ["message"],
  });
  if (!registered.ok) {
    // Telegram changed nothing, so only our side needs undoing.
    await db
      .delete(channelConnections)
      .where(eq(channelConnections.id, connectionId))
      .catch(() => {});
    await deleteVaultSecretByName(vaultName).catch(() => {});
    return {
      ok: false,
      error: `Telegram refused to connect the bot: ${registered.description}`,
    };
  }

  return {
    ok: true,
    id: connectionId,
    botUsername,
    warning: replacedOtherService
      ? `@${botUsername} was connected to another service. It now sends its messages to ReplyCleverly only.`
      : undefined,
  };
}

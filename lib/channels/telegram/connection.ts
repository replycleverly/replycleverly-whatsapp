import "server-only";

import { createHash } from "node:crypto";

import { and, desc, eq, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  channelConnections,
  telegramBusinessLinks,
  telegramLinkCodes,
} from "@/lib/db/schema";
import {
  channelSecretName,
  getVaultSecretByName,
} from "@/lib/integrations/vault";

import { deleteWebhook } from "./bot-api";
import { getPlatformTelegramBot, randomTelegramToken } from "./platform-bot";

/**
 * Telegram connection logic behind lib/channels/telegram/actions.ts (and the
 * Telegram branch of deleteChannelConnectionAction). Callers have already run
 * the permission + team guard; nothing here re-checks it.
 *
 * Two ways in:
 *  - Telegram Business (auth_provider 'telegram_business'): the dashboard only
 *    issues a link code. The chat worker redeems it on the bot's `/start` and
 *    creates the channel_connections row when Telegram reports the business
 *    connection (workers/rc-widget-websocket/routes/telegram-business-webhook.ts).
 *  - The customer's own bot (auth_provider 'manual'): see own-bot.ts.
 */

/** How long a "Connect Telegram" link works. */
export const TELEGRAM_LINK_TTL_MS = 10 * 60 * 1000;

export type TelegramLink = { url: string; expiresAt: string };

export type TelegramConnectState =
  /** No Telegram account has used this business's link yet. */
  | "waiting_for_start"
  /** The account pressed Start, but the bot isn't added in Telegram Business yet. */
  | "waiting_for_business"
  | "connected"
  /** Connected, but "Reply to messages" is off in Telegram — the AI can't answer. */
  | "connected_without_reply";

export type TelegramConnectStatus = {
  state: TelegramConnectState;
  /** The linked Telegram account, for display ("@acme" or a name). */
  accountName: string | null;
};

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Issue a fresh one-time link for this business. Earlier unused codes are
 * removed first, so only the newest link on screen works.
 */
export async function issueTelegramLink(params: {
  teamId: string;
  createdBy: string;
}): Promise<TelegramLink | null> {
  const bot = await getPlatformTelegramBot();
  if (!bot) return null;

  const code = randomTelegramToken();
  const expiresAt = new Date(Date.now() + TELEGRAM_LINK_TTL_MS);
  const db = getDb();
  await db.transaction(async (tx) => {
    await tx
      .delete(telegramLinkCodes)
      .where(
        and(
          eq(telegramLinkCodes.teamId, params.teamId),
          // Used codes stay as a record of who linked what.
          isNull(telegramLinkCodes.usedAt),
        ),
      );
    await tx.insert(telegramLinkCodes).values({
      teamId: params.teamId,
      createdBy: params.createdBy,
      codeHash: sha256Hex(code),
      expiresAt,
    });
  });

  return {
    url: `https://t.me/${bot.botUsername}?start=${code}`,
    expiresAt: expiresAt.toISOString(),
  };
}

/** Where this business is in the Telegram Business connect flow. */
export async function readTelegramConnectStatus(
  teamId: string,
): Promise<TelegramConnectStatus> {
  const db = getDb();
  const [row] = await db
    .select({
      displayName: channelConnections.displayName,
      metadata: channelConnections.metadata,
    })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.teamId, teamId),
        eq(channelConnections.channel, "telegram"),
        eq(channelConnections.authProvider, "telegram_business"),
      ),
    )
    .limit(1);
  if (row) {
    const telegram = (row.metadata as { telegram?: { canReply?: unknown } })
      .telegram;
    return {
      state:
        telegram?.canReply === false ? "connected_without_reply" : "connected",
      accountName: row.displayName,
    };
  }

  const [link] = await db
    .select({
      telegramUsername: telegramBusinessLinks.telegramUsername,
      displayName: telegramBusinessLinks.displayName,
    })
    .from(telegramBusinessLinks)
    .where(eq(telegramBusinessLinks.teamId, teamId))
    .orderBy(desc(telegramBusinessLinks.linkedAt))
    .limit(1);
  if (link) {
    return {
      state: "waiting_for_business",
      accountName: link.telegramUsername
        ? `@${link.telegramUsername}`
        : link.displayName,
    };
  }
  return { state: "waiting_for_start", accountName: null };
}

/**
 * Clean-up when a business disconnects a Telegram row from the dashboard.
 * Runs BEFORE the row and its Vault secret are deleted, and never throws — a
 * provider hiccup must not block a disconnect.
 *
 *  - own bot: delete its webhook, so Telegram stops posting to us.
 *  - Telegram Business: detach the Telegram account from this business, so the
 *    next business_connection update can't bring the row back. A bot can't
 *    remove itself from someone's Telegram Business settings — the dialog tells
 *    the customer to remove it there.
 */
export async function releaseTelegramConnection(params: {
  teamId: string;
  connectionId: string;
  authProvider: string;
  externalId: string;
}): Promise<void> {
  try {
    if (params.authProvider === "telegram_business") {
      await getDb()
        .update(telegramBusinessLinks)
        .set({ teamId: null })
        .where(
          and(
            eq(telegramBusinessLinks.businessConnectionId, params.externalId),
            eq(telegramBusinessLinks.teamId, params.teamId),
          ),
        );
      return;
    }
    const raw = await getVaultSecretByName(
      channelSecretName(params.teamId, params.connectionId),
    );
    const botToken = raw
      ? (JSON.parse(raw) as { botToken?: unknown }).botToken
      : null;
    if (typeof botToken === "string" && botToken) {
      await deleteWebhook(botToken);
    }
  } catch (error) {
    console.error("[telegram] disconnect clean-up failed", {
      connectionId: params.connectionId,
      error: error instanceof Error ? error.message : "unknown",
    });
  }
}

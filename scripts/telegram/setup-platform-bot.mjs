#!/usr/bin/env node
/**
 * One-time setup (and rotation) of ReplyCleverly's SHARED Telegram bot for one
 * environment — the bot businesses link to their own Telegram account through
 * Telegram Business.
 *
 *   DATABASE_URL=<that environment's Postgres URL> \
 *     node scripts/telegram/setup-platform-bot.mjs --worker-url https://<chat worker host>
 *
 * Then paste the bot token from @BotFather when asked (or pipe it on stdin).
 * The token is never accepted as a flag, so it stays out of shell history.
 *
 * What it does:
 *   1. getMe — checks the token and that Business mode ("Secretary Mode" in
 *      BotFather → Bot Settings) is on (can_connect_to_business).
 *   2. Generates a fresh webhook secret (32 random bytes, base64url).
 *   3. Writes Vault secret `channel_app_telegram` =
 *      { botToken, webhookSecret, botId, botUsername } — read by the chat worker
 *      (verify + send) and the dashboard (deep link). Never an env var.
 *   4. setWebhook → <worker>/channels/telegram with that secret and the update
 *      types the shared bot handles.
 *   5. Prints getWebhookInfo.
 *
 * Re-run it to rotate the webhook secret. Vault is written first: an update
 * still signed with the old secret gets a 401 in between, and Telegram retries
 * it, so nothing is lost.
 *
 * One bot per environment: Telegram allows one webhook URL per bot, so staging
 * and production each need their own bot: @RCStagingQatBot on staging,
 * @ReplyCleverlyBot in production.
 */

import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import postgres from "postgres";

const SECRET_NAME = "channel_app_telegram";
const ALLOWED_UPDATES = [
  "message",
  "business_connection",
  "business_message",
  "edited_business_message",
  "deleted_business_messages",
];
const TOKEN_PATTERN = /^(\d{5,20}):[A-Za-z0-9_-]{30,64}$/;

function fail(message) {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

async function readToken() {
  if (!process.stdin.isTTY) {
    let data = "";
    for await (const chunk of process.stdin) data += chunk;
    return data.trim();
  }
  // Interactive: don't echo the token back to the terminal.
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const write = rl._writeToOutput?.bind(rl);
  rl._writeToOutput = (text) => {
    if (text.includes("Bot token")) write?.(text);
  };
  const token = await new Promise((resolve) => rl.question("Bot token (from @BotFather): ", resolve));
  rl.close();
  process.stdout.write("\n");
  return String(token).trim();
}

async function telegram(token, method, body = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok !== true) {
    fail(`Telegram ${method} failed: ${payload?.description ?? response.status}`);
  }
  return payload.result;
}

async function main() {
  const { values } = parseArgs({
    options: { "worker-url": { type: "string" } },
  });
  const workerUrl = values["worker-url"]?.replace(/\/$/, "");
  if (!workerUrl || !/^https:\/\//.test(workerUrl)) {
    fail("Pass --worker-url https://<chat worker host> (Telegram only calls HTTPS webhooks).");
  }
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) fail("Set DATABASE_URL to the target environment's Postgres URL.");

  const token = await readToken();
  if (!TOKEN_PATTERN.test(token)) fail("That doesn't look like a BotFather token (123456789:AAH…).");

  const me = await telegram(token, "getMe");
  if (!me.is_bot || !me.username) fail("The token doesn't belong to a bot.");
  if (me.can_connect_to_business !== true) {
    fail(`@${me.username} can't be connected to business accounts yet. In @BotFather → Bot Settings, turn on Business mode ("Secretary Mode"), then run this again.`);
  }
  console.log(`✔ Bot @${me.username} (${me.id}), Business mode on`);

  const webhookSecret = randomBytes(32).toString("base64url");
  const secret = JSON.stringify({
    botToken: token,
    webhookSecret,
    botId: String(me.id),
    botUsername: me.username,
  });

  const sql = postgres(databaseUrl, { max: 1, prepare: false });
  let vaultAction;
  try {
    const [existing] = await sql`select id from vault.secrets where name = ${SECRET_NAME} limit 1`;
    if (existing) {
      await sql`select vault.update_secret(${existing.id}, ${secret})`;
      vaultAction = "updated";
    } else {
      await sql`select vault.create_secret(${secret}, ${SECRET_NAME}, ${"ReplyCleverly shared Telegram bot (Telegram Business)"})`;
      vaultAction = "created";
    }
  } finally {
    await sql.end();
  }
  console.log(`✔ Vault secret ${SECRET_NAME} ${vaultAction}`);

  const webhookUrl = `${workerUrl}/channels/telegram`;
  await telegram(token, "setWebhook", {
    url: webhookUrl,
    secret_token: webhookSecret,
    allowed_updates: ALLOWED_UPDATES,
  });
  console.log(`✔ Webhook set to ${webhookUrl}`);

  const info = await telegram(token, "getWebhookInfo");
  console.log("\nWebhook info:");
  console.log(`  url:              ${info.url}`);
  console.log(`  pending updates:  ${info.pending_update_count ?? 0}`);
  console.log(`  allowed updates:  ${(info.allowed_updates ?? []).join(", ")}`);
  if (info.last_error_message) console.log(`  last error:       ${info.last_error_message}`);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));

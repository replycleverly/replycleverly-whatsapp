#!/usr/bin/env node
// LOCAL TESTING ONLY. Connects one of YOUR WhatsApp numbers to the local test business so the
// WhatsApp Campaigns pages can send. It writes to the LOCAL database (127.0.0.1:54322) only.
// Your access token is typed here, hidden, saved to the local Supabase Vault, and sent only to
// graph.facebook.com to check it. It is never printed.
//
// Run:  node connect-whatsapp-local.mjs            (asks for the three values)
//       node connect-whatsapp-local.mjs --remove   (disconnects it again)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

const REPO = "/Users/wasim/Downloads/1. ReplyCleverly/ReplyCleverly Codes/replycleverly-dashboard-wa";
const require = createRequire(path.join(REPO, "package.json"));
const postgres = require("postgres");

const envText = fs.readFileSync(path.join(REPO, ".env.local"), "utf8");
const dbUrl = (envText.match(/^DATABASE_URL=(.*)$/m) || [])[1];
if (!dbUrl || !/127\.0\.0\.1|localhost/.test(dbUrl)) {
  console.error("Refusing to run: DATABASE_URL in .env.local is not a local database.");
  process.exit(1);
}
const sql = postgres(dbUrl, { prepare: false, max: 1 });

function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); };
    }
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write("\n"); resolve(a.trim()); });
  });
}

const [team] = await sql`select id, name from teams where is_deleted = false order by created_at limit 1`;
if (!team) { console.error("No local business found. Sign in at http://localhost:3001 first."); await sql.end(); process.exit(1); }

if (process.argv.includes("--remove")) {
  const rows = await sql`select id from channel_connections where team_id = ${team.id} and channel = 'whatsapp' and auth_provider = 'manual'`;
  for (const r of rows) {
    await sql`delete from vault.secrets where name = ${`channel_${team.id}_${r.id}`}`;
    await sql`delete from channel_connections where id = ${r.id}`;
  }
  console.log(`Removed ${rows.length} local WhatsApp connection(s).`);
  await sql.end();
  process.exit(0);
}

const phoneId = process.env.WA_PHONE_ID || (await ask("Phone number ID (digits, from Meta > WhatsApp > API setup): "));
const wabaId = process.env.WA_WABA_ID || (await ask("WhatsApp Business Account ID (digits): "));
const token = process.env.WA_TOKEN || (await ask("Access token (hidden, paste then Enter): ", true));
if (!/^\d{5,25}$/.test(phoneId) || !/^\d{5,25}$/.test(wabaId) || token.length < 20) {
  console.error("One of the values looks wrong (IDs are digits only; the token is a long string). Nothing was saved.");
  await sql.end();
  process.exit(1);
}

let displayName = "WhatsApp (local test)";
let graphVersion = "v23.0";
if (!process.env.WA_SKIP_CHECK) {
  try {
    const r = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}?fields=display_phone_number,verified_name`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const j = await r.json();
    if (!r.ok) {
      console.error(`Meta rejected these details: ${j?.error?.message ?? r.status}. Nothing was saved.`);
      await sql.end();
      process.exit(1);
    }
    displayName = [j.verified_name, j.display_phone_number].filter(Boolean).join(" ") || displayName;
    console.log(`Meta confirmed: ${displayName}`);
  } catch (e) {
    console.error(`Could not reach Meta to check the token (${e.message}). Nothing was saved.`);
    await sql.end();
    process.exit(1);
  }
}

const existing = await sql`select id from channel_connections where channel = 'whatsapp' and external_id = ${phoneId}`;
if (existing.length && existing[0].id) {
  const id = existing[0].id;
  await sql`delete from vault.secrets where name = ${`channel_${team.id}_${id}`}`;
  await sql`delete from channel_connections where id = ${id}`;
}
const id = randomUUID();
const name = `channel_${team.id}_${id}`;
await sql`select vault.create_secret(${JSON.stringify({ accessToken: token, phoneNumberId: phoneId, graphVersion })}, ${name}, ${"Local test WhatsApp credentials"})`;
await sql`insert into channel_connections (id, team_id, channel, external_id, display_name, is_active, auth_provider, waba_id, credentials)
          values (${id}, ${team.id}, 'whatsapp', ${phoneId}, ${displayName}, true, 'manual', ${wabaId},
                  ${sql.json({ phoneNumberId: phoneId, accessToken: "****" + token.slice(-4) })})`;
console.log(`Connected to "${team.name}". Open http://localhost:3001/dashboard/marketing/whatsapp and refresh.`);
await sql.end();

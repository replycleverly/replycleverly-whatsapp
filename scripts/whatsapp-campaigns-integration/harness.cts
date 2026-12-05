/* eslint-disable */
// Integration harness: runs the real WhatsApp Campaigns server code against a real Postgres
// with a fake Meta Graph API. Only auth/session helpers and Next request-scope helpers are stubbed.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");

const ROOT = process.cwd(); // run from the repo root
process.env.DATABASE_URL = "postgres://postgres:test@127.0.0.1:54330/postgres";
process.env.RC_API_KEY = "test-key";

/* ───────── stubs (auth + next request scope) ───────── */
const TEAM_A = crypto.randomUUID();
const TEAM_B = crypto.randomUUID();
let planId = "growth";
const pendingAfter: (() => Promise<unknown>)[] = [];
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: unknown[]) {
  if (request === "server-only") return {};
  if (request === "next/cache") return { revalidatePath() {}, revalidateTag() {} };
  if (request === "next/server") {
    class NextResponse extends Response {
      static redirect(u: URL | string, status = 307) { return new Response(null, { status, headers: { Location: String(u) } }); }
      static json(b: unknown, i?: ResponseInit) { return Response.json(b, i); }
    }
    return { after: (fn: () => Promise<unknown>) => void pendingAfter.push(typeof fn === "function" ? fn : async () => fn), NextResponse };
  }
  if (request === "@/lib/access/route-guard") return { requireActionPermission: async () => null, requireRoutePermission: async () => {} };
  if (request === "@/lib/dashboard/active-team") return { resolveActiveContext: async () => ({ teamId: TEAM_A, orgId: null, agentId: null }) };
  if (request === "@/lib/plans/features") return { fetchCurrentPlanFeatures: async () => ({ planId, features: {} }) };
  return origLoad.call(this, request, ...rest);
};

/* ───────── fake Meta Graph ───────── */
type Call = { method: string; url: string; body: any };
const calls: Call[] = [];
let graph: (c: Call) => Response | "throw" = () => Response.json({}, { status: 200 });
let wamidSeq = 0;
const okSend = () => Response.json({ messaging_product: "whatsapp", messages: [{ id: `wamid.T${++wamidSeq}` }] });
const metaError = (status: number, code: number, message = "err") =>
  Response.json({ error: { message, code, error_data: { details: message } } }, { status });
const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (input: any, init: any = {}) => {
  const url = String(input instanceof URL ? input.href : input?.url ?? input);
  if (!url.startsWith("https://graph.facebook.com")) return realFetch(input, init);
  const call: Call = { method: init.method ?? "GET", url, body: init.body ? (typeof init.body === "string" ? JSON.parse(init.body) : { multipart: true }) : null };
  calls.push(call);
  const r = graph(call);
  if (r === "throw") throw new Error("socket hang up");
  return r;
};
const sends = () => calls.filter((c) => c.method === "POST" && c.url.endsWith("/messages"));
const acceptedTo = (to: string) => sends().filter((c) => c.body?.to === to).length;

/* ───────── helpers ───────── */
const R = (p: string) => require(`${ROOT}/${p}`);
const { getDb } = R("lib/db/index.ts");
const { sql } = require(`${ROOT}/node_modules/drizzle-orm`);
const db = getDb();
const q = async (query: any) => (await db.execute(query)) as any[];
const one = async (query: any) => (await q(query))[0];

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e: any) {
    failed++;
    console.log(`  ✗ ${name}\n      ${String(e?.stack ?? e).split("\n").slice(0, 6).join("\n      ")}`);
  }
}

async function newCampaign(opts: { name: string; status?: string; tpl: string; conn: string; team?: string; targets?: Record<string, string>; mapping?: any }) {
  const [c] = await q(sql`insert into campaigns (team_id, name, channel, status, body, wa_connection_id, wa_template_id, started_at, link_targets, variable_mapping)
    values (${opts.team ?? TEAM_A}, ${opts.name}, 'WHATSAPP', ${opts.status ?? "SENDING"}::campaign_status_enum, 'Hi', ${opts.conn}, ${opts.tpl}, now(), ${JSON.stringify(opts.targets ?? {})}::jsonb, ${JSON.stringify(opts.mapping ?? {})}::jsonb) returning id`);
  return c.id as string;
}
async function addRecipients(campaignId: string, tos: string[], vars: any = { body: ["Sara"] }, extra = "") {
  for (const to of tos) {
    await q(sql`insert into campaign_recipients (campaign_id, to_address, status, template_variables) values (${campaignId}, ${to}, 'queued', ${JSON.stringify(vars)}::jsonb)`);
  }
}
const statusOf = async (campaignId: string, to: string) => one(sql`select status, attempts, error, error_code, wa_message_id, next_attempt_at, opted_out_at, replied_at, clicked_at, delivered_at, read_at from campaign_recipients where campaign_id = ${campaignId} and to_address = ${to}`);

async function main() {
  /* ── seed ── */
  await q(sql`insert into teams (id, name) values (${TEAM_A}, 'Team A'), (${TEAM_B}, 'Team B')`);
  const [conn] = await q(sql`insert into channel_connections (team_id, channel, external_id, display_name, waba_id, auth_provider) values (${TEAM_A}, 'whatsapp', '111', 'UDC', '999', 'manual') returning id`);
  const CONN = conn.id as string;
  await q(sql`insert into vault.decrypted_secrets (name, decrypted_secret) values (${`channel_${TEAM_A}_${CONN}`}, ${JSON.stringify({ accessToken: "tok-A", appSecret: "sec" })})`);
  const components = [
    { type: "BODY", text: "Hi {{1}}, enjoy 20% off.", example: { body_text: [["Sara"]] } },
    { type: "BUTTONS", buttons: [{ type: "URL", text: "Shop", url: "https://app.test/public/r/{{1}}", example: ["abc"] }, { type: "QUICK_REPLY", text: "Stop promotions" }] },
  ];
  const [tpl] = await q(sql`insert into wa_templates (team_id, connection_id, name, language, category, status, meta_template_id, components)
    values (${TEAM_A}, ${CONN}, 'promo_one', 'en', 'MARKETING', 'APPROVED', '555', ${JSON.stringify(components)}::jsonb) returning id`);
  const TPL = tpl.id as string;

  const sender = R("lib/whatsapp-campaigns/sender.ts");
  const events = R("lib/whatsapp-campaigns/events.ts");
  const audienceMod = R("lib/whatsapp-campaigns/audience.ts");

  console.log("\naudience eligibility");
  await check("only explicit opt-ins are eligible; duplicates/invalid/opted-out/unknown are excluded with reasons", async () => {
    const rows = [
      ["c1", "+97455100001", "opted_in", ["vip"]], ["c2", "+97455100002", "opted_in", ["vip"]],
      ["c3-dup", "0097455100001", "opted_in", []], ["c4-bad", "abc", "opted_in", []],
      ["c5-unknown", "+97455100005", "unknown", []], ["c6-out", "+97455100006", "opted_out", []],
    ];
    for (const [name, phone, st, tags] of rows) {
      await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status, tags) values (${TEAM_A}, ${name}, ${phone}, ${st}, ${JSON.stringify(tags)}::jsonb)`);
    }
    await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_B}, 'other-team', '+97455199999', 'opted_in')`);
    const a = await audienceMod.resolveAudience(TEAM_A, { tags: [] });
    assert.equal(a.eligible.length, 2);
    assert.equal(a.matched, 6);
    assert.deepEqual(a.exclusions, { notOptedIn: 1, optedOut: 1, invalidPhone: 1, duplicate: 1 });
    assert.ok(a.eligible.every((c: any) => c.id));
    const t = await audienceMod.resolveAudience(TEAM_A, { tags: ["vip"] });
    assert.equal(t.eligible.length, 2);
    const none = await audienceMod.resolveAudience(TEAM_A, { tags: ["nope"] });
    assert.equal(none.matched, 0);
    const tags = await audienceMod.getTeamTags(TEAM_A);
    assert.deepEqual(tags, [{ tag: "vip", count: 2 }]);
  });

  console.log("\nsender: happy path");
  await check("5 recipients are all sent exactly once; campaign completes; stats mirror", async () => {
    graph = () => okSend();
    const c = await newCampaign({ name: "happy", tpl: TPL, conn: CONN });
    const tos = ["97450000001", "97450000002", "97450000003", "97450000004", "97450000005"];
    await addRecipients(c, tos);
    calls.length = 0;
    await sender.processCampaigns({ campaignId: c });
    for (const to of tos) {
      assert.equal(acceptedTo(to), 1, `to ${to}`);
      const s = await statusOf(c, to);
      assert.equal(s.status, "sent");
      assert.match(s.wa_message_id, /^wamid\.T/);
    }
    const camp = await one(sql`select status, stats, completed_at from campaigns where id = ${c}`);
    assert.equal(camp.status, "SENT");
    assert.ok(camp.completed_at);
    assert.equal(camp.stats.total, 5);
    assert.equal(camp.stats.sent, 5);
    const p = sends()[0];
    assert.equal(p.url, "https://graph.facebook.com/v21.0/111/messages");
    assert.equal(p.body.type, "template");
    assert.equal(p.body.template.name, "promo_one");
    assert.deepEqual(p.body.template.language, { code: "en" });
    assert.deepEqual(p.body.template.components[0], { type: "body", parameters: [{ type: "text", text: "Sara" }] });
  });

  console.log("\nsender: retries and double-send safety");
  await check("transient 130429 is retried later and the customer still gets exactly ONE accepted message", async () => {
    const c = await newCampaign({ name: "retry", tpl: TPL, conn: CONN });
    await addRecipients(c, ["97451000001", "97451000002", "97451000003"]);
    let first = true;
    graph = (call) => {
      if (call.body.to === "97451000002" && first) { first = false; return metaError(400, 130429, "rate"); }
      return okSend();
    };
    calls.length = 0;
    await sender.processCampaigns({ campaignId: c });
    const s = await statusOf(c, "97451000002");
    assert.equal(s.status, "queued");
    assert.equal(s.attempts, 1);
    assert.ok(new Date(s.next_attempt_at).getTime() > Date.now() + 20_000, "backoff in the future");
    assert.match(s.error, /retry/i);
    assert.equal((await one(sql`select status from campaigns where id = ${c}`)).status, "SENDING");
    await sender.processCampaigns({ campaignId: c }); // not due yet: nothing happens
    assert.equal(acceptedTo("97451000002"), 1);
    await q(sql`update campaign_recipients set next_attempt_at = now() - interval '1 second' where campaign_id = ${c} and to_address = '97451000002'`);
    await sender.processCampaigns({ campaignId: c });
    assert.equal((await statusOf(c, "97451000002")).status, "sent");
    assert.equal(sends().filter((x) => x.body.to === "97451000002").length, 2); // 1 rejected + 1 accepted
    assert.equal((await one(sql`select status from campaigns where id = ${c}`)).status, "SENT");
  });
  await check("retries stop after the attempt limit and the recipient is marked failed with a plain reason", async () => {
    const c = await newCampaign({ name: "retry-limit", tpl: TPL, conn: CONN });
    await addRecipients(c, ["97451100001"]);
    graph = () => metaError(500, 131016, "down");
    for (let i = 0; i < 6; i++) {
      await sender.processCampaigns({ campaignId: c });
      await q(sql`update campaign_recipients set next_attempt_at = now() - interval '1 second' where campaign_id = ${c}`);
    }
    const s = await statusOf(c, "97451100001");
    assert.equal(s.status, "failed");
    assert.equal(s.attempts, 4);
    assert.equal(s.error_code, "131016");
  });
  await check("a timeout is 'unknown' and is NEVER sent again", async () => {
    const c = await newCampaign({ name: "unknown", tpl: TPL, conn: CONN });
    await addRecipients(c, ["97452000001"]);
    graph = () => "throw";
    calls.length = 0;
    await sender.processCampaigns({ campaignId: c });
    assert.equal((await statusOf(c, "97452000001")).status, "unknown");
    graph = () => okSend();
    await sender.processCampaigns({ campaignId: c });
    await sender.processCampaigns({ campaignId: c });
    assert.equal(sends().length, 1, "no resend");
    assert.equal((await one(sql`select status from campaigns where id = ${c}`)).status, "SENT");
  });
  await check("a 2xx with no message id is 'unknown', not a guess", async () => {
    const c = await newCampaign({ name: "noid", tpl: TPL, conn: CONN });
    await addRecipients(c, ["97452100001"]);
    graph = () => Response.json({ messages: [] });
    await sender.processCampaigns({ campaignId: c });
    assert.equal((await statusOf(c, "97452100001")).status, "unknown");
  });
  await check("a server that died mid-send leaves 'sending' rows: they become unknown, not re-queued", async () => {
    const c = await newCampaign({ name: "stuck", tpl: TPL, conn: CONN });
    await addRecipients(c, ["97452200001"]);
    await q(sql`update campaign_recipients set status = 'sending', locked_at = now() - interval '30 minutes' where campaign_id = ${c}`);
    calls.length = 0;
    await sender.processCampaigns({ campaignId: c });
    assert.equal((await statusOf(c, "97452200001")).status, "unknown");
    assert.equal(sends().length, 0);
  });
  await check("two overlapping runs never double-send (120 recipients, parallel)", async () => {
    const c = await newCampaign({ name: "parallel", tpl: TPL, conn: CONN });
    const tos = Array.from({ length: 120 }, (_, i) => `9746${String(i).padStart(7, "0")}`);
    await q(sql`insert into campaign_recipients (campaign_id, to_address, status, template_variables)
      select ${c}, '9746' || lpad(g::text, 7, '0'), 'queued', '{"body":["Sara"]}'::jsonb from generate_series(0, 119) g`);
    graph = () => okSend();
    calls.length = 0;
    await Promise.all([sender.processCampaigns({ campaignId: c }), sender.processCampaigns({ campaignId: c }), sender.processCampaigns({})]);
    const per = new Map<string, number>();
    for (const s of sends()) per.set(s.body.to, (per.get(s.body.to) ?? 0) + 1);
    assert.equal(per.size, 120);
    assert.ok([...per.values()].every((n) => n === 1), "every customer exactly one request");
    assert.equal((await one(sql`select count(*)::int n from campaign_recipients where campaign_id = ${c} and status = 'sent'`)).n, 120);
    assert.ok(tos.length === 120);
  });

  console.log("\nsender: campaign-level protection");
  await check("a template problem (132001) pauses the campaign instead of failing everyone; nobody is lost", async () => {
    const c = await newCampaign({ name: "halt", tpl: TPL, conn: CONN });
    await addRecipients(c, ["97453000001", "97453000002", "97453000003", "97453000004"]);
    graph = () => metaError(400, 132001, "template missing");
    await sender.processCampaigns({ campaignId: c });
    const camp = await one(sql`select status, stats from campaigns where id = ${c}`);
    assert.equal(camp.status, "PAUSED");
    assert.match(camp.stats.pauseReason, /approved/i);
    const rows = await q(sql`select status, attempts from campaign_recipients where campaign_id = ${c}`);
    assert.ok(rows.every((r) => r.status === "queued" && r.attempts === 0), JSON.stringify(rows));
  });
  await check("a template that is no longer APPROVED pauses the campaign before sending anything", async () => {
    await q(sql`update wa_templates set status = 'PAUSED' where id = ${TPL}`);
    const c = await newCampaign({ name: "tpl-paused", tpl: TPL, conn: CONN });
    await addRecipients(c, ["97453100001"]);
    graph = () => okSend();
    calls.length = 0;
    await sender.processCampaigns({ campaignId: c });
    assert.equal((await one(sql`select status from campaigns where id = ${c}`)).status, "PAUSED");
    assert.equal(sends().length, 0);
    await q(sql`update wa_templates set status = 'APPROVED' where id = ${TPL}`);
  });
  await check("a customer who opted out while queued is skipped, not messaged", async () => {
    const [ct] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'leaver', '+97454000001', 'opted_in') returning id`);
    const c = await newCampaign({ name: "optout-mid", tpl: TPL, conn: CONN });
    await q(sql`insert into campaign_recipients (campaign_id, contact_id, to_address, status, template_variables) values (${c}, ${ct.id}, '97454000001', 'queued', '{"body":["x"]}'), (${c}, null, '97454000002', 'queued', '{"body":["x"]}')`);
    await q(sql`update contacts set wa_opt_in_status = 'opted_out' where id = ${ct.id}`);
    graph = () => okSend();
    calls.length = 0;
    await sender.processCampaigns({ campaignId: c });
    assert.equal(acceptedTo("97454000001"), 0);
    assert.equal(acceptedTo("97454000002"), 1);
    const s = await statusOf(c, "97454000001");
    assert.equal(s.status, "skipped");
    assert.match(s.error, /opted out/i);
  });
  await check("131050 (customer stopped marketing) fails that customer AND opts the contact out", async () => {
    const [ct] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'blocked-marketing', '+97454100001', 'opted_in') returning id`);
    const c = await newCampaign({ name: "131050", tpl: TPL, conn: CONN });
    await q(sql`insert into campaign_recipients (campaign_id, contact_id, to_address, status, template_variables) values (${c}, ${ct.id}, '97454100001', 'queued', '{"body":["x"]}')`);
    graph = () => metaError(400, 131050, "user stopped marketing");
    await sender.processCampaigns({ campaignId: c });
    assert.equal((await statusOf(c, "97454100001")).status, "failed");
    assert.equal((await one(sql`select wa_opt_in_status s from contacts where id = ${ct.id}`)).s, "opted_out");
  });
  await check("scheduled campaigns start only when due", async () => {
    const c = await newCampaign({ name: "sched", status: "SCHEDULED", tpl: TPL, conn: CONN });
    await q(sql`update campaigns set scheduled_at = now() + interval '1 hour' where id = ${c}`);
    await addRecipients(c, ["97455000001"]);
    graph = () => okSend();
    calls.length = 0;
    await sender.processCampaigns({});
    assert.equal((await one(sql`select status from campaigns where id = ${c}`)).status, "SCHEDULED");
    assert.equal(sends().length, 0);
    await q(sql`update campaigns set scheduled_at = now() - interval '1 minute' where id = ${c}`);
    await sender.processCampaigns({});
    assert.equal((await one(sql`select status from campaigns where id = ${c}`)).status, "SENT");
    assert.equal(acceptedTo("97455000001"), 1);
  });

  console.log("\nwebhook events: delivery statuses");
  const mkSent = async (to: string, wamid: string, contactId: string | null = null) => {
    const c = await newCampaign({ name: `ev-${wamid}`, status: "SENT", tpl: TPL, conn: CONN });
    await q(sql`insert into campaign_recipients (campaign_id, contact_id, to_address, status, wa_message_id, sent_at, template_variables) values (${c}, ${contactId}, ${to}, 'sent', ${wamid}, now(), '{}'::jsonb)`);
    return c;
  };
  await check("sent -> delivered -> read; late/duplicate/stale events never move it backwards", async () => {
    const c = await mkSent("97456000001", "wamid.EV1");
    const ev = (status: string, ts = "1760000000", errors?: any) => events.handleWhatsAppEvent({ type: "statuses", phoneNumberId: "111", statuses: [{ id: "wamid.EV1", status, timestamp: ts, errors }] });
    await ev("read");
    let s = await statusOf(c, "97456000001");
    assert.equal(s.status, "read");
    assert.ok(s.delivered_at && s.read_at, "read implies delivered");
    await ev("delivered");
    await ev("sent");
    await ev("failed", "1760000100", [{ code: 131026 }]);
    s = await statusOf(c, "97456000001");
    assert.equal(s.status, "read");
    assert.equal((await one(sql`select stats from campaigns where id = ${c}`)).stats.read, 1);
  });
  await check("a real failure webhook records a plain-English reason", async () => {
    const c = await mkSent("97456100001", "wamid.EV2");
    await events.handleWhatsAppEvent({ type: "statuses", phoneNumberId: "111", statuses: [{ id: "wamid.EV2", status: "failed", timestamp: "1760000000", errors: [{ code: 131026, title: "Message undeliverable" }] }] });
    const s = await statusOf(c, "97456100001");
    assert.equal(s.status, "failed");
    assert.match(s.error, /can't receive/);
    assert.equal(s.error_code, "131026");
  });
  await check("an 'unknown' send is resolved by a later delivered status", async () => {
    const c = await newCampaign({ name: "ev-unknown", status: "SENT", tpl: TPL, conn: CONN });
    await q(sql`insert into campaign_recipients (campaign_id, to_address, status, wa_message_id, template_variables) values (${c}, '97456200001', 'unknown', 'wamid.EV3', '{}'::jsonb)`);
    await events.handleWhatsAppEvent({ type: "statuses", phoneNumberId: "111", statuses: [{ id: "wamid.EV3", status: "delivered", timestamp: "1760000000" }] });
    assert.equal((await statusOf(c, "97456200001")).status, "delivered");
  });
  await check("events for an unknown number or another business's message change nothing", async () => {
    const c = await mkSent("97456300001", "wamid.EV4");
    const r1 = await events.handleWhatsAppEvent({ type: "statuses", phoneNumberId: "does-not-exist", statuses: [{ id: "wamid.EV4", status: "read" }] });
    assert.equal(r1.handled, false);
    await q(sql`insert into channel_connections (team_id, channel, external_id, waba_id) values (${TEAM_B}, 'whatsapp', '222', '888')`);
    await events.handleWhatsAppEvent({ type: "statuses", phoneNumberId: "222", statuses: [{ id: "wamid.EV4", status: "read" }] });
    assert.equal((await statusOf(c, "97456300001")).status, "sent");
  });

  console.log("\nwebhook events: replies, STOP, button taps");
  await check("STOP (English) opts the contact out everywhere, counts against the campaign, and cancels queued sends", async () => {
    const [ct] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'stopper', '+97457000001', 'opted_in') returning id`);
    const c1 = await mkSent("97457000001", "wamid.ST1", ct.id);
    const c2 = await newCampaign({ name: "queued-later", tpl: TPL, conn: CONN });
    await addRecipients(c2, ["97457000001"]);
    const r = await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from: "97457000001", type: "text", text: { body: " Stop. " } } });
    assert.match(r.detail, /^opted out/);
    const contact = await one(sql`select wa_opt_in_status s, wa_opt_in_source src, wa_opted_out_at at from contacts where id = ${ct.id}`);
    assert.equal(contact.s, "opted_out");
    assert.equal(contact.src, "Customer replied STOP");
    assert.ok(contact.at);
    const s1 = await statusOf(c1, "97457000001");
    assert.ok(s1.opted_out_at);
    assert.ok(!s1.replied_at, "a STOP is an opt-out, not a reply to the offer");
    assert.equal((await statusOf(c2, "97457000001")).status, "skipped");
    assert.equal((await one(sql`select stats from campaigns where id = ${c1}`)).stats.optedOut, 1);
    const a = await audienceMod.resolveAudience(TEAM_A, { tags: [] });
    assert.ok(!a.eligible.some((x: any) => x.id === ct.id), "no longer eligible");
  });
  await check("STOP in Arabic and as a button tap also opt out; a normal reply does not", async () => {
    const [ar] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'arabic', '+97457100001', 'opted_in') returning id`);
    const [bt] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'button', '+97457100002', 'opted_in') returning id`);
    const [ok] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'chatty', '+97457100003', 'opted_in') returning id`);
    await mkSent("97457100001", "wamid.AR1", ar.id);
    await mkSent("97457100002", "wamid.BT1", bt.id);
    await mkSent("97457100003", "wamid.OK1", ok.id);
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from: "97457100001", type: "text", text: { body: "إلغاء الاشتراك" } } });
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from: "97457100002", type: "button", button: { text: "Stop promotions", payload: "Stop promotions" }, context: { id: "wamid.BT1" } } });
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from: "97457100003", type: "text", text: { body: "please don't stop the delivery" } } });
    const st = async (id: string) => (await one(sql`select wa_opt_in_status s from contacts where id = ${id}`)).s;
    assert.equal(await st(ar.id), "opted_out");
    assert.equal(await st(bt.id), "opted_out");
    assert.equal(await st(ok.id), "opted_in");
  });
  await check("a reply is attributed to the right campaign message; a button tap counts as a click", async () => {
    const c = await mkSent("97458000001", "wamid.RP1");
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from: "97458000001", type: "button", button: { text: "Shop", payload: "shop" }, context: { id: "wamid.RP1" } } });
    const s = await statusOf(c, "97458000001");
    assert.ok(s.replied_at);
    assert.ok(s.clicked_at);
    assert.equal((await one(sql`select stats from campaigns where id = ${c}`)).stats.clicked, 1);
    const c2 = await mkSent("97458100001", "wamid.RP2");
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from: "97458100001", type: "text", text: { body: "what time do you open?" } } });
    const s2 = await statusOf(c2, "97458100001");
    assert.ok(s2.replied_at);
    assert.equal(s2.clicked_at, null);
  });

  console.log("\nwebhook events: template review");
  await check("template status events update the right template, with Meta's reason in plain English", async () => {
    await q(sql`update wa_templates set status = 'PENDING' where id = ${TPL}`);
    const r = await events.handleWhatsAppEvent({ type: "template_status", wabaId: "999", value: { event: "REJECTED", message_template_id: 555, reason: "INCORRECT_CATEGORY" } });
    assert.equal(r.handled, true);
    let t = await one(sql`select status, rejection_reason from wa_templates where id = ${TPL}`);
    assert.equal(t.status, "REJECTED");
    assert.match(t.rejection_reason, /^Template rejected by Meta: .*category/);
    await events.handleWhatsAppEvent({ type: "template_status", wabaId: "999", value: { event: "APPROVED", message_template_id: "555" } });
    t = await one(sql`select status, rejection_reason from wa_templates where id = ${TPL}`);
    assert.equal(t.status, "APPROVED");
    assert.equal(t.rejection_reason, null);
    const wrong = await events.handleWhatsAppEvent({ type: "template_status", wabaId: "123456", value: { event: "PAUSED", message_template_id: 555 } });
    assert.equal(wrong.handled, false);
    assert.equal((await one(sql`select status from wa_templates where id = ${TPL}`)).status, "APPROVED");
  });

  console.log("\nreports");
  await check("report numbers match the data and are scoped to the business", async () => {
    const rq = R("lib/whatsapp-campaigns/report-queries.ts");
    const c = await newCampaign({ name: "rep", status: "SENT", tpl: TPL, conn: CONN });
    await q(sql`insert into campaign_recipients (campaign_id, to_address, status, sent_at, delivered_at, read_at, clicked_at, click_count, replied_at, template_variables) values
      (${c}, '1', 'read', now(), now(), now(), now(), 2, now(), '{}'), (${c}, '2', 'delivered', now(), now(), null, null, 0, null, '{}'),
      (${c}, '3', 'sent', now(), null, null, null, 0, null, '{}'), (${c}, '4', 'failed', null, null, null, null, 0, null, '{}'),
      (${c}, '5', 'skipped', null, null, null, null, 0, null, '{}')`);
    await q(sql`update campaign_recipients set error = 'No value for: Message {{1}}.' where campaign_id = ${c} and to_address = '5'`);
    const rep = await rq.getCampaignReport(TEAM_A, c, {});
    assert.deepEqual({ total: rep.counts.total, sent: rep.counts.sent, delivered: rep.counts.delivered, read: rep.counts.read, failed: rep.counts.failed, skipped: rep.counts.skipped, clicked: rep.counts.clicked, replied: rep.counts.replied }, { total: 5, sent: 3, delivered: 2, read: 1, failed: 1, skipped: 1, clicked: 1, replied: 1 });
    assert.equal(rep.linkClicks, 2);
    assert.equal(rep.recipientTotal, 5);
    assert.ok(rep.failures.some((f: any) => /No value/.test(f.reason)));
    assert.equal((await rq.getCampaignReport(TEAM_A, c, { status: "read" })).recipients.length, 1);
    assert.equal((await rq.getCampaignReport(TEAM_A, c, { status: "clicked" })).recipients.length, 1);
    assert.equal(await rq.getCampaignReport(TEAM_B, c, {}), null, "another business must not see it");
    const list = await rq.getWaCampaigns(TEAM_A);
    assert.ok(list.length > 5);
    assert.equal((await rq.getWaCampaigns(TEAM_B)).length, 0);
  });

  console.log("\nserver actions (real code, stubbed login)");
  const contactActions = R("lib/whatsapp-campaigns/contact-actions.ts");
  const campaignActions = R("lib/whatsapp-campaigns/campaign-actions.ts");
  await q(sql`delete from contacts where team_id = ${TEAM_A}`);

  await check("CSV import: opt-in column honoured, bad rows reported, duplicates merged, opted-out never revived", async () => {
    await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'Old Out', '+97459000003', 'opted_out')`);
    const csv = [
      "name,phone,tags,opted_in,opt_in_source,plan",
      'Sara Ali,+974 5900-0001,"vip;doha",yes,Website form,Gold',
      "Omar,0551234567,,yes,,",
      "Lina,+97459000002,doha,no,,",
      "Dup,+97459000001,,yes,,",
      "Revive,+97459000003,,yes,Web,",
      "Maybe,+97459000004,,,,",
    ].join("\n");
    const r = await contactActions.importContactsCsvAction({ csv, consent: { allOptedIn: false, source: "" } });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.report.created, 3);
    assert.equal(r.report.skippedCount, 2); // national number + duplicate
    assert.equal(r.report.keptOptedOut, 1);
    assert.equal(r.report.optedIn, 2); // Sara, Revive-row counted as opted-in intent; Maybe is unknown
    const rows = await q(sql`select name, phone, wa_opt_in_status s, wa_opt_in_source src, tags, metadata from contacts where team_id = ${TEAM_A} order by name`);
    const by = Object.fromEntries(rows.map((x: any) => [x.name, x]));
    assert.equal(by["Sara Ali"].s, "opted_in");
    assert.equal(by["Sara Ali"].phone, "+97459000001");
    assert.equal(by["Sara Ali"].src, "Website form");
    assert.deepEqual(by["Sara Ali"].tags, ["vip", "doha"]);
    assert.deepEqual(by["Sara Ali"].metadata.wa_custom, { plan: "Gold" });
    assert.equal(by["Lina"].s, "opted_out");
    assert.equal(by["Maybe"].s, "unknown");
    assert.equal(by["Old Out"].s, "opted_out", "an earlier STOP is never undone by a CSV");
    assert.ok(!by["Omar"], "national-format number rejected");
  });
  await check("CSV import without an opt-in column needs a written source to treat everyone as opted in", async () => {
    const csv = "name,phone\nNoor,+97459100001\nKarim,+97459100002";
    const bad = await contactActions.importContactsCsvAction({ csv, consent: { allOptedIn: true, source: "" } });
    assert.match(bad.error, /where the consent came from/);
    const ok = await contactActions.importContactsCsvAction({ csv, consent: { allOptedIn: true, source: "Website sign-up form" } });
    assert.equal(ok.report.optedIn, 2);
    const r = await one(sql`select wa_opt_in_status s, wa_opt_in_source src, wa_opt_in_at at from contacts where team_id = ${TEAM_A} and name = 'Noor'`);
    assert.equal(r.s, "opted_in");
    assert.equal(r.src, "Website sign-up form");
    assert.ok(r.at);
    const unk = await contactActions.importContactsCsvAction({ csv: "name,phone\nZed,+97459100003", consent: { allOptedIn: false, source: "" } });
    assert.equal(unk.report.notRecorded, 1);
    assert.equal((await one(sql`select wa_opt_in_status s from contacts where team_id = ${TEAM_A} and name = 'Zed'`)).s, "unknown");
  });
  await check("CSV import: file with no phone column / empty file are refused", async () => {
    assert.match((await contactActions.importContactsCsvAction({ csv: "name,email\nA,a@x.com", consent: { allOptedIn: false, source: "" } })).error, /phone column/);
    assert.match((await contactActions.importContactsCsvAction({ csv: "", consent: { allOptedIn: false, source: "" } })).error, /empty/);
  });
  await check("manual add requires an explicit consent choice; duplicates are refused; tags and opt-in actions work", async () => {
    const base = { name: "Hana", phone: "+97459200001", tags: ["vip", " "], source: "Asked in store" };
    assert.match((await contactActions.addWaContactAction({ ...base, optedIn: null })).error, /Choose whether/);
    assert.match((await contactActions.addWaContactAction({ ...base, optedIn: true, source: "" })).error, /how they agreed/);
    assert.match((await contactActions.addWaContactAction({ ...base, phone: "0551", optedIn: true })).error, /international/);
    assert.equal((await contactActions.addWaContactAction({ ...base, optedIn: true })).success, true);
    assert.match((await contactActions.addWaContactAction({ ...base, phone: "00974 5920 0001", optedIn: true })).error, /already exists/);
    const h = await one(sql`select id, tags, wa_opt_in_status s from contacts where team_id = ${TEAM_A} and name = 'Hana'`);
    assert.deepEqual(h.tags, ["vip"]);
    assert.equal((await contactActions.setOptInAction({ contactIds: [h.id], status: "opted_out", source: "" })).changed, 1);
    assert.match((await contactActions.setOptInAction({ contactIds: [h.id], status: "opted_in", source: "" })).error, /how they agreed/);
    assert.equal((await contactActions.setOptInAction({ contactIds: [h.id], status: "opted_in", source: "Customer asked to rejoin" })).changed, 1);
    assert.equal((await contactActions.tagContactsAction({ contactIds: [h.id], tag: "eid", mode: "add" })).changed, 1);
    assert.deepEqual((await one(sql`select tags from contacts where id = ${h.id}`)).tags, ["vip", "eid"]);
    await contactActions.tagContactsAction({ contactIds: [h.id], tag: "vip", mode: "remove" });
    assert.deepEqual((await one(sql`select tags from contacts where id = ${h.id}`)).tags, ["eid"]);
    // another team's id is never touched
    const [other] = await q(sql`insert into contacts (team_id, name, phone) values (${TEAM_B}, 'foreign', '+97459299999') returning id`);
    assert.equal((await contactActions.setOptInAction({ contactIds: [other.id], status: "opted_in", source: "forged" })).changed, 0);
    assert.equal((await one(sql`select wa_opt_in_status s from contacts where id = ${other.id}`)).s, "unknown");
  });
  await check("no plan gate and no contact ceiling: any plan can import past the old 5,000-style limits", async () => {
    planId = "starter"; // the plan no longer matters
    const r = await contactActions.importContactsCsvAction({ csv: "name,phone,opted_in\nA,+97459300001,yes\nB,+97459300002,yes\nC,+97459300003,yes", consent: { allOptedIn: false, source: "" } });
    assert.equal(r.error, undefined, JSON.stringify(r));
    assert.equal((await one(sql`select count(*)::int n from contacts where team_id = ${TEAM_A} and phone in ('+97459300001','+97459300002','+97459300003') and wa_opt_in_status = 'opted_in'`)).n, 3);
    assert.equal((await contactActions.setOptInAction({ contactIds: [crypto.randomUUID()], status: "opted_out", source: "" })).error, undefined);
    planId = "growth";
  });

  console.log("\ncreate + send campaign (real action → queue → fake Meta)");
  await q(sql`delete from contacts where team_id = ${TEAM_A}`);
  for (const [n, p] of [["Sara Ali", "+97460000001"], ["Omar Khan", "+97460000002"], ["Lina", "+97460000003"]]) {
    await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status, tags) values (${TEAM_A}, ${n}, ${p}, 'opted_in', '["eid"]'::jsonb)`);
  }
  await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'NoConsent', '+97460000009', 'unknown'), (${TEAM_A}, 'Gone', '+97460000008', 'opted_out')`);
  const mapping = { "1": { type: "field", value: "first_name" }, link_1: { type: "text", value: "https://shop.example/offer" } };
  let CAMP = "";
  await check("tier preview and create: eligible count, exclusions, link tokens and frozen variables", async () => {
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const pv = await campaignActions.previewAudienceAction({ tags: [], templateId: TPL });
    assert.equal(pv.preview.eligible, 3);
    assert.deepEqual(pv.preview.exclusions, { notOptedIn: 1, optedOut: 1, invalidPhone: 0, duplicate: 0 });
    assert.equal(pv.preview.tier.limit, 250);
    // the template's tracked button is index 0 -> slot key link_0
    const m = { "1": mapping["1"], link_0: mapping.link_1 };
    const bad = await campaignActions.createCampaignAction({ name: "Eid", templateId: TPL, tags: [], mapping: { "1": mapping["1"] }, schedule: { mode: "now" } });
    assert.match(bad.error, /Where should “Shop” go\?/);
    const badUrl = await campaignActions.createCampaignAction({ name: "Eid", templateId: TPL, tags: [], mapping: { "1": mapping["1"], link_0: { type: "text", value: "http://insecure.example" } }, schedule: { mode: "now" } });
    assert.match(badUrl.error, /https/);
    const r = await campaignActions.createCampaignAction({ name: "Eid offer", templateId: TPL, tags: [], mapping: m, schedule: { mode: "now" } });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.queued, 3);
    CAMP = r.campaignId;
    const rows = await q(sql`select to_address, status, link_token, template_variables v from campaign_recipients where campaign_id = ${CAMP} order by to_address`);
    assert.equal(rows.length, 3);
    for (const x of rows) {
      assert.equal(x.status, "queued");
      assert.match(x.link_token, /^[0-9a-f]{20}$/);
      assert.equal(x.v.urlSuffix["0"], `${x.link_token}x0`);
    }
    assert.deepEqual(rows[0].v.body, ["Sara"]);
    assert.deepEqual((await one(sql`select link_targets t from campaigns where id = ${CAMP}`)).t, { "0": "https://shop.example/offer" });
    // "send now" kicked the sender via after()
    assert.equal(pendingAfter.length, 1);
    calls.length = 0;
    await pendingAfter.splice(0).reduce((p, f) => p.then(() => f()), Promise.resolve());
    assert.equal(sends().length, 3);
    const p = sends().find((s) => s.body.to === "97460000001")!;
    const btn = p.body.template.components.find((c: any) => c.type === "button");
    assert.equal(btn.sub_type, "url");
    assert.equal(btn.parameters[0].text, `${rows[0].link_token}x0`);
    assert.equal((await one(sql`select status from campaigns where id = ${CAMP}`)).status, "SENT");
  });
  await check("click tracking: the tracked link records the click and redirects only to the stored https target", async () => {
    const route = R("app/public/r/[token]/route.ts");
    const { link_token } = await one(sql`select link_token from campaign_recipients where campaign_id = ${CAMP} and to_address = '97460000001'`);
    const bot = await route.GET(new Request("https://x/", { headers: { "user-agent": "WhatsApp/2.24 preview" } }), { params: Promise.resolve({ token: `${link_token}x0` }) });
    assert.equal(bot.status, 302);
    assert.equal(bot.headers.get("location"), "https://shop.example/offer");
    assert.equal((await one(sql`select click_count c from campaign_recipients where link_token = ${link_token}`)).c, 0, "bots are not counted");
    const person = await route.GET(new Request("https://x/", { headers: { "user-agent": "Mozilla/5.0 (iPhone) Safari" } }), { params: Promise.resolve({ token: `${link_token}x0` }) });
    assert.equal(person.status, 302);
    await route.GET(new Request("https://x/", { headers: { "user-agent": "Mozilla/5.0 (iPhone) Safari" } }), { params: Promise.resolve({ token: `${link_token}x0` }) });
    const r = await one(sql`select click_count c, clicked_at from campaign_recipients where link_token = ${link_token}`);
    assert.equal(r.c, 2);
    assert.ok(r.clicked_at);
    for (const bad of ["nonsense", `${link_token}x9`, `${"0".repeat(20)}x0`, `${link_token}`]) {
      const res = await route.GET(new Request("https://x/", { headers: { "user-agent": "Mozilla/5.0 Safari" } }), { params: Promise.resolve({ token: bad }) });
      assert.equal(res.status, 404, bad);
    }
    const head = await route.HEAD(new Request("https://x/", { headers: { "user-agent": "Mozilla/5.0 Safari" } }), { params: Promise.resolve({ token: `${link_token}x0` }) });
    assert.equal(head.status, 302);
    assert.equal((await one(sql`select click_count c from campaign_recipients where link_token = ${link_token}`)).c, 2, "HEAD not counted");
    await pendingAfter.splice(0).reduce((p, f) => p.then(() => f()), Promise.resolve());
    assert.equal((await one(sql`select stats from campaigns where id = ${CAMP}`)).stats.clicked, 1);
  });
  await check("a customer missing a template value is skipped with the reason, others still go", async () => {
    await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status, tags) values (${TEAM_A}, null, '+97460000010', 'opted_in', '["noname"]'::jsonb), (${TEAM_A}, 'Hind', '+97460000011', 'opted_in', '["noname"]'::jsonb)`);
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const r = await campaignActions.createCampaignAction({ name: "Names", templateId: TPL, tags: ["noname"], mapping: { "1": { type: "field", value: "first_name" }, link_0: { type: "text", value: "https://shop.example/x" } }, schedule: { mode: "now" } });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.queued, 1);
    assert.equal(r.skipped, 1);
    const s = await one(sql`select status, error from campaign_recipients where campaign_id = ${r.campaignId} and status = 'skipped'`);
    assert.match(s.error, /No value for: Message \{\{1\}\}/);
    pendingAfter.length = 0;
  });
  await check("nobody eligible / unapproved template / bad schedule are refused with plain messages", async () => {
    const m = { "1": { type: "text", value: "x" }, link_0: { type: "text", value: "https://a.example/x" } };
    assert.match((await campaignActions.createCampaignAction({ name: "E", templateId: TPL, tags: ["none-such"], mapping: m, schedule: { mode: "now" } })).error, /No contacts in this audience/);
    await q(sql`update wa_templates set status = 'PENDING' where id = ${TPL}`);
    assert.match((await campaignActions.createCampaignAction({ name: "E", templateId: TPL, tags: [], mapping: m, schedule: { mode: "now" } })).error, /Only approved templates/);
    await q(sql`update wa_templates set status = 'APPROVED' where id = ${TPL}`);
    const past = await campaignActions.createCampaignAction({ name: "E", templateId: TPL, tags: [], mapping: m, schedule: { mode: "later", date: "2020-01-01", time: "10:00", timezone: "Asia/Qatar" } });
    assert.match(past.error, /few minutes from now/);
    assert.match((await campaignActions.createCampaignAction({ name: "E", templateId: TPL, tags: [], mapping: m, schedule: { mode: "later", date: "2026-13-40", time: "10:00", timezone: "Asia/Qatar" } })).error, /valid date/);
    assert.match((await campaignActions.createCampaignAction({ name: "E", templateId: TPL, tags: [], mapping: m, schedule: { mode: "later", date: "2030-01-01", time: "10:00", timezone: "Mars/Base" } })).error, /time zone/);
    assert.match((await campaignActions.createCampaignAction({ name: " ", templateId: TPL, tags: [], mapping: m, schedule: { mode: "now" } })).error, /name/);
  });
  await check("scheduling stores the correct UTC instant for the client's time zone", async () => {
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const d30 = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const r = await campaignActions.createCampaignAction({ name: "Later", templateId: TPL, tags: ["eid"], mapping: { "1": { type: "field", value: "first_name" }, link_0: { type: "text", value: "https://shop.example/y" } }, schedule: { mode: "later", date: d30, time: "10:00", timezone: "Asia/Qatar" } });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.startsAt, `${d30}T07:00:00.000Z`);
    const c = await one(sql`select status, timezone, scheduled_at, started_at from campaigns where id = ${r.campaignId}`);
    assert.equal(c.status, "SCHEDULED");
    assert.equal(c.timezone, "Asia/Qatar");
    assert.equal(c.started_at, null);
    assert.equal(pendingAfter.length, 0, "a scheduled campaign does not start now");
    // pause / resume / delete rules
    assert.equal((await campaignActions.pauseCampaignAction(r.campaignId)).success, true);
    assert.match((await campaignActions.pauseCampaignAction(r.campaignId)).error, /Only a running or scheduled/);
    assert.equal((await campaignActions.resumeCampaignAction(r.campaignId)).success, true);
    pendingAfter.length = 0;
    assert.match((await campaignActions.deleteCampaignAction(r.campaignId)).error, /Pause the campaign/);
    await campaignActions.pauseCampaignAction(r.campaignId);
    assert.equal((await campaignActions.deleteCampaignAction(r.campaignId)).success, true);
    assert.equal((await one(sql`select count(*)::int n from campaign_recipients where campaign_id = ${r.campaignId} and status = 'queued'`)).n, 0, "deleted campaign sends nothing");
    assert.match((await campaignActions.pauseCampaignAction(crypto.randomUUID())).error, /wasn't found/);
  });
  await check("Meta's 24h messaging limit blocks a campaign that would exceed it", async () => {
    await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status, tags) select ${TEAM_A}, 'bulk' || g, '+9746100' || lpad(g::text, 4, '0'), 'opted_in', '["bulk"]'::jsonb from generate_series(1, 300) g`);
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const r = await campaignActions.createCampaignAction({ name: "Too many", templateId: TPL, tags: ["bulk"], mapping: { "1": { type: "text", value: "x" }, link_0: { type: "text", value: "https://a.example/z" } }, schedule: { mode: "now" } });
    assert.match(r.error, /250 different customers/);
  });
  await check("no monthly campaign cap: more than the old 20 campaigns a month are accepted", async () => {
    planId = "starter";
    for (let n = 0; n < 21; n++) {
      await newCampaign({ name: "cap-check " + n, status: "SENT", tpl: TPL, conn: CONN });
    }
    const r = await campaignActions.createCampaignAction({ name: "Twenty-second", templateId: TPL, tags: ["noname"], mapping: { "1": { type: "text", value: "x" }, link_0: { type: "text", value: "https://a.example/z" } }, schedule: { mode: "now" } });
    assert.equal(r.success, true, JSON.stringify(r));
    await q(sql`delete from campaigns where team_id = ${TEAM_A} and (name like 'cap-check %' or name = 'Twenty-second')`);
    planId = "growth";
  });
  await check("test send goes to one number with the real payload", async () => {
    graph = () => okSend();
    calls.length = 0;
    const r = await campaignActions.sendTestMessageAction({ templateId: TPL, phone: "+974 5500 0000", mapping: { "1": { type: "text", value: "Tester" }, link_0: { type: "text", value: "https://a.example" } }, sample: null });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(sends()[0].body.to, "97455000000");
    assert.match((await campaignActions.sendTestMessageAction({ templateId: TPL, phone: "12", mapping: {}, sample: null })).error, /country code/);
  });
  console.log("\nGetGabs-parity features: retarget, retry failed, exports, country-code import");
  await q(sql`delete from contacts where team_id = ${TEAM_A}`);
  const mk = async (name: string, phone: string, status = "opted_in") => (await one(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, ${name}, ${phone}, ${status}) returning id`)).id as string;
  const ids: Record<string, string> = {};
  for (const [k, ph] of [["a", "+97470000001"], ["b", "+97470000002"], ["c", "+97470000003"], ["d", "+97470000004"], ["e", "+97470000005"], ["f", "+97470000006"], ["g", "+97470000007"], ["h", "+97470000008"]]) ids[k] = await mk(`rt-${k}`, ph);
  const RT = await newCampaign({ name: "retarget-source", status: "SENT", tpl: TPL, conn: CONN });
  const rec = async (k: string, status: string, extra = "") => q(sql`insert into campaign_recipients (campaign_id, contact_id, to_address, status, clicked_at, replied_at, template_variables)
    values (${RT}, ${ids[k]}, ${"9747000000" + (k.charCodeAt(0) - 96)}, ${status}, ${extra === "click" ? sql`now()` : null}, ${extra === "reply" ? sql`now()` : null}, '{}'::jsonb)`);
  await rec("a", "read"); await rec("b", "read", "click"); await rec("c", "delivered"); await rec("d", "sent");
  await rec("e", "failed"); await rec("f", "unknown"); await rec("g", "delivered", "reply"); await rec("h", "skipped");
  const names = async (segment: string, campaignId = RT, team = TEAM_A) =>
    (await audienceMod.resolveAudience(team, { tags: [], retarget: { campaignId, segment } })).eligible.map((c: any) => c.name.replace("rt-", "")).sort().join("");
  await check("retarget picks exactly the right people for each outcome", async () => {
    assert.equal(await names("not_read"), "cdg");
    assert.equal(await names("not_delivered"), "def");
    assert.equal(await names("failed"), "e");
    assert.equal(await names("read_not_clicked"), "a");
    assert.equal(await names("not_clicked"), "acdg");
    assert.equal(await names("clicked"), "b");
    assert.equal(await names("replied"), "g");
    assert.equal(await names("not_replied"), "abcd");
  });
  await check("retarget never leaks: another business's campaign gives nobody; opt-outs since then are excluded; bad segments are refused", async () => {
    assert.equal(await names("not_read", RT, TEAM_B), "");
    await q(sql`update contacts set wa_opt_in_status = 'opted_out' where id = ${ids.c}`);
    assert.equal(await names("not_read"), "dg");
    await q(sql`update contacts set wa_opt_in_status = 'opted_in' where id = ${ids.c}`);
    const m = { "1": { type: "text", value: "x" }, link_0: { type: "text", value: "https://a.example/z" } };
    const bad = await campaignActions.createCampaignAction({ name: "bad", templateId: TPL, tags: [], retarget: { campaignId: RT, segment: "1; drop table contacts" as any }, mapping: m, schedule: { mode: "now" } });
    assert.match(bad.error, /earlier campaign/);
    const pv = await campaignActions.previewAudienceAction({ tags: [], retarget: { campaignId: RT, segment: "not_read" } });
    assert.equal(pv.preview.eligible, 3);
  });
  await check("a retarget campaign is created for exactly those people and remembers where they came from", async () => {
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const m = { "1": { type: "text", value: "Hello" }, link_0: { type: "text", value: "https://a.example/follow" } };
    const r = await campaignActions.createCampaignAction({ name: "Follow up", templateId: TPL, tags: [], retarget: { campaignId: RT, segment: "not_read" }, mapping: m, schedule: { mode: "now" } });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.queued, 3);
    const tos = (await q(sql`select to_address t from campaign_recipients where campaign_id = ${r.campaignId} order by 1`)).map((x: any) => x.t);
    assert.deepEqual(tos, ["97470000003", "97470000004", "97470000007"]);
    assert.deepEqual((await one(sql`select audience_filter f from campaigns where id = ${r.campaignId}`)).f.retarget, { campaignId: RT, segment: "not_read" });
    pendingAfter.length = 0;
  });

  console.log("  retry failed");
  const RF = await newCampaign({ name: "retry-source", status: "SENT", tpl: TPL, conn: CONN });
  await q(sql`insert into campaign_recipients (campaign_id, to_address, status, error_code, error, template_variables) values
    (${RF}, '97471000001', 'failed', '130429', 'rate', '{"body":["x"]}'), (${RF}, '97471000002', 'failed', '131016', 'down', '{"body":["x"]}'),
    (${RF}, '97471000003', 'failed', '131026', 'not on whatsapp', '{"body":["x"]}'), (${RF}, '97471000004', 'failed', null, 'unknown failure', '{"body":["x"]}'),
    (${RF}, '97471000005', 'unknown', null, 'no answer', '{"body":["x"]}'), (${RF}, '97471000006', 'sent', null, null, '{"body":["x"]}'),
    (${RF}, '97471000007', 'failed', '131049', 'ecosystem', '{"body":["x"]}')`);
  await check("retry failed re-sends only what a retry can fix, once, and never touches unknown/permanent/already-sent", async () => {
    graph = () => okSend();
    pendingAfter.length = 0;
    const r = await campaignActions.retryFailedAction(RF);
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.requeued, 3, "130429, 131016 and the null-code failure");
    assert.equal((await one(sql`select status from campaigns where id = ${RF}`)).status, "SENDING");
    calls.length = 0;
    await pendingAfter.splice(0).reduce((p, f) => p.then(() => f()), Promise.resolve());
    assert.deepEqual(sends().map((x) => x.body.to).sort(), ["97471000001", "97471000002", "97471000004"]);
    const st = async (to: string) => (await statusOf(RF, to)).status;
    assert.equal(await st("97471000001"), "sent");
    assert.equal(await st("97471000003"), "failed", "not on WhatsApp stays failed");
    assert.equal(await st("97471000007"), "failed", "131049 must wait 24h");
    assert.equal(await st("97471000005"), "unknown", "never re-sent");
    assert.equal(await st("97471000006"), "sent");
    assert.match((await campaignActions.retryFailedAction(RF)).error, /nothing to retry/i);
    assert.equal(sends().length, 3, "second click sent nothing");
  });
  await check("retry failed: a customer who opted out meanwhile is skipped, scheduled/foreign campaigns are refused", async () => {
    const [ct] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'retry-stop', '+97472000001', 'opted_in') returning id`);
    const c = await newCampaign({ name: "retry-optout", status: "SENT", tpl: TPL, conn: CONN });
    await q(sql`insert into campaign_recipients (campaign_id, contact_id, to_address, status, error_code, template_variables) values (${c}, ${ct.id}, '97472000001', 'failed', '130429', '{"body":["x"]}')`);
    await q(sql`update contacts set wa_opt_in_status = 'opted_out' where id = ${ct.id}`);
    graph = () => okSend();
    pendingAfter.length = 0;
    assert.equal((await campaignActions.retryFailedAction(c)).success, true);
    calls.length = 0;
    await pendingAfter.splice(0).reduce((p, f) => p.then(() => f()), Promise.resolve());
    assert.equal(sends().length, 0);
    assert.equal((await statusOf(c, "97472000001")).status, "skipped");
    const sched = await newCampaign({ name: "not-started", status: "SCHEDULED", tpl: TPL, conn: CONN });
    assert.match((await campaignActions.retryFailedAction(sched)).error, /hasn't started/);
    const foreign = await newCampaign({ name: "foreign", status: "SENT", tpl: TPL, conn: CONN, team: TEAM_B });
    assert.match((await campaignActions.retryFailedAction(foreign)).error, /wasn't found/);
  });

  console.log("  exports");
  await check("campaign report CSV: one row per customer with status, times and reasons; foreign campaigns refused", async () => {
    const r = await campaignActions.exportCampaignCsvAction(RF);
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.rows, 7);
    assert.ok(r.csv.startsWith("﻿name,phone,email,tags,status,sent_at,delivered_at,read_at,link_clicks,first_click_at,links_opened,buttons_tapped,replied_at,reply_text,cart,form_submitted_at,unsubscribed_at,unsubscribe_text,reason"));
    assert.ok(/\+97471000003,,,rejected/.test(r.csv) || r.csv.includes("+97471000003"), "a rejected number is in the file");
    assert.ok(r.csv.includes("rejected"), "failed is written as rejected");
    assert.ok(r.csv.includes("not on whatsapp"));
    assert.match(r.filename, /^campaign-[0-9a-f]{8}-report\.csv$/);
    const foreign = await newCampaign({ name: "foreign2", status: "SENT", tpl: TPL, conn: CONN, team: TEAM_B });
    assert.match((await campaignActions.exportCampaignCsvAction(foreign)).error, /wasn't found/);
  });
  await check("contacts CSV: all or only unsubscribers, formulas defused, importable again", async () => {
    await mk("=SUM(1+1)", "+97473000001", "opted_out");
    const all = await contactActions.exportContactsCsvAction({});
    const out = await contactActions.exportContactsCsvAction({ status: "opted_out" });
    assert.equal(all.success && out.success, true);
    assert.ok(all.rows > out.rows && out.rows >= 1);
    assert.equal(out.filename, "whatsapp-unsubscribers.csv");
    assert.ok(out.csv.includes("'=SUM(1+1)"), "formula defused");
    assert.ok(!out.csv.includes("+97470000001"), "opted-in people are not in the unsubscribers file");
    assert.ok(all.csv.startsWith("﻿name,phone,email,tags,opted_in,opt_in_date,opt_in_source,opted_out_date"));
    // round trip: the export imports back without errors
    const back = await contactActions.importContactsCsvAction({ csv: all.csv.replace(/^﻿/, ""), consent: { allOptedIn: false, source: "" } });
    assert.equal(back.success, true, JSON.stringify(back));
    assert.equal(back.report.skippedCount, 0, JSON.stringify(back.report.skipped));
    assert.equal(back.report.created, 0, "everything already exists");
  });

  console.log("  country-code import");
  await check("numbers without a country code are completed with the chosen country; without it they are rejected", async () => {
    const csv = "name,phone,opted_in\nHamad,55123456,yes\nNoor,0551234567,yes\nSaleh,+97455999999,yes";
    const no = await contactActions.importContactsCsvAction({ csv, consent: { allOptedIn: false, source: "" } });
    assert.equal(no.report.created, 1, "only the + number");
    assert.equal(no.report.skippedCount, 2);
    assert.match(no.report.skipped[0].reason, /country these numbers are from/);
    await q(sql`delete from contacts where team_id = ${TEAM_A} and name in ('Saleh')`);
    const yes = await contactActions.importContactsCsvAction({ csv, consent: { allOptedIn: false, source: "", defaultDial: "974" } });
    assert.equal(yes.report.created, 3, JSON.stringify(yes.report));
    const ph = (await q(sql`select phone from contacts where team_id = ${TEAM_A} and name in ('Hamad','Noor','Saleh') order by name`)).map((x: any) => x.phone);
    assert.deepEqual(ph, ["+97455123456", "+974551234567", "+97455999999"]);
    const add = await contactActions.addWaContactAction({ name: "Manual", phone: "55000111", tags: [], optedIn: true, source: "Asked in store", defaultDial: "974" });
    assert.equal(add.success, true, JSON.stringify(add));
    assert.equal((await one(sql`select phone from contacts where team_id = ${TEAM_A} and name = 'Manual'`)).phone, "+97455000111");
  });

  console.log("  import into a named list");
  await check("importing into a list tags everyone, merges with existing lists, and the list becomes a campaign audience", async () => {
    await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status, tags) values (${TEAM_A}, 'Existing Vip', '+97480000001', 'opted_in', '["vip"]'::jsonb)`);
    const csv = "name,phone,tags,opted_in\nEvent One,+97480000002,doha,yes\nExisting Vip,+97480000001,,yes\nEvent Two,+97480000003,,yes";
    const r = await contactActions.importContactsCsvAction({ csv, consent: { allOptedIn: false, source: "", addTags: [" Events contacts ", "events contacts", "Leads", ""] } });
    assert.equal(r.success, true, JSON.stringify(r));
    const tagsOf = async (name: string) => (await one(sql`select tags from contacts where team_id = ${TEAM_A} and name = ${name}`)).tags;
    assert.deepEqual(await tagsOf("Event One"), ["doha", "Events contacts", "Leads"]);
    assert.deepEqual(await tagsOf("Event Two"), ["Events contacts", "Leads"]);
    assert.deepEqual(await tagsOf("Existing Vip"), ["vip", "Events contacts", "Leads"], "existing lists are kept");
    const a = await audienceMod.resolveAudience(TEAM_A, { tags: ["Events contacts"] });
    assert.deepEqual(a.eligible.map((c: any) => c.name).sort(), ["Event One", "Event Two", "Existing Vip"]);
    const tags = (await audienceMod.getTeamTags(TEAM_A)).map((t: any) => t.tag);
    assert.ok(tags.includes("Events contacts") && tags.includes("Leads"));
    // at most 15 lists per import, over-long names are cut
    const many = Array.from({ length: 20 }, (_, i) => `list${i}`);
    await contactActions.importContactsCsvAction({ csv: "name,phone,opted_in\nMany Lists,+97480000009,yes", consent: { allOptedIn: false, source: "", addTags: [...many, "x".repeat(60)] } });
    const t = await tagsOf("Many Lists");
    assert.equal(t.length, 15);
    const longOne = await contactActions.importContactsCsvAction({ csv: "name,phone,opted_in\nLong Name,+97480000010,yes", consent: { allOptedIn: false, source: "", addTags: ["y".repeat(60)] } });
    assert.equal(longOne.success, true);
    assert.equal((await tagsOf("Long Name"))[0].length, 40);
  });

  console.log("\nautomations: STOP confirmation, reminders, drips");
  const automations = R("lib/whatsapp-campaigns/automations.ts");
  const autoActions = R("lib/whatsapp-campaigns/automation-actions.ts");
  const planMod = R("lib/whatsapp-campaigns/plan.ts");
  const reportMod = R("lib/whatsapp-campaigns/report-queries.ts");
  const autoComponents = [{ type: "BODY", text: "Happy birthday {{1}}, enjoy a treat on us!", example: { body_text: [["Sara"]] } }];
  const [at] = await q(sql`insert into wa_templates (team_id, connection_id, name, language, category, status, meta_template_id, components) values (${TEAM_A}, ${CONN}, 'auto_birthday', 'en', 'MARKETING', 'APPROVED', null, ${JSON.stringify(autoComponents)}::jsonb) returning id`);
  const AT = at.id as string;
  const nm = { "1": { type: "field", value: "first_name" } };
  const cust = (obj: Record<string, string>) => JSON.stringify({ wa_custom: obj });
  const mkc = async (name: string, phone: string, opts: { status?: string; tags?: string[]; custom?: Record<string, string>; ageDays?: number } = {}) =>
    (await one(sql`insert into contacts (team_id, name, phone, wa_opt_in_status, tags, metadata, updated_at) values (${TEAM_A}, ${name}, ${phone}, ${opts.status ?? "opted_in"}, ${JSON.stringify(opts.tags ?? [])}::jsonb, ${cust(opts.custom ?? {})}::jsonb, now() - make_interval(days => ${opts.ageDays ?? 0})) returning id`)).id as string;
  const textSends = () => sends().filter((c) => c.body?.type === "text");

  await check("STOP: the customer is unsubscribed AND told so, once, in their language", async () => {
    graph = () => okSend();
    await autoActions.saveWaSettingsAction({ unsubscribeReplyEnabled: true, unsubscribeReplyText: "" });
    const en = await mkc("Stopper", "+97490000001");
    const ar = await mkc("Arabic Stopper", "+97490000002");
    await mkSent("97490000001", "wamid.U1", en);
    await mkSent("97490000002", "wamid.U2", ar);
    calls.length = 0;
    const ev = (from: string, body: string) => events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from, type: "text", text: { body } } });
    const r1 = await ev("97490000001", "STOP");
    assert.equal(r1.detail, "opted out, confirmation sent");
    assert.equal(textSends().length, 1);
    assert.equal(textSends()[0].body.to, "97490000001");
    assert.match(textSends()[0].body.text.body, /unsubscribed.*START/);
    assert.equal((await one(sql`select wa_opt_in_status s from contacts where id = ${en}`)).s, "opted_out");
    await ev("97490000001", "STOP");           // Meta redelivers the same webhook
    assert.equal(textSends().length, 1, "no second confirmation");
    await ev("97490000002", "إلغاء الاشتراك");
    assert.equal(textSends().length, 2);
    assert.match(textSends()[1].body.text.body, /تم إلغاء اشتراكك/);
    await ev("97499999999", "STOP");           // not a contact: nothing to confirm
    assert.equal(textSends().length, 2);
    const [never] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'Never Messaged', '+97490000009', 'opted_in') returning id`);
    const nr = await ev("97490000009", "STOP");   // never received a campaign: this is not about marketing
    assert.equal(nr.detail, "no campaign match");
    assert.equal((await one(sql`select wa_opt_in_status s from contacts where id = ${never.id}`)).s, "opted_in");
    assert.equal(textSends().length, 2);
    assert.ok(ar);
  });
  await check("STOP confirmation: custom wording, switch off, and a Meta failure never breaks the opt-out", async () => {
    const ev = (from: string, body: string) => events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from, type: "text", text: { body } } });
    await autoActions.saveWaSettingsAction({ unsubscribeReplyEnabled: true, unsubscribeReplyText: "  Done - you're off our list.  " });
    const a = await mkc("Custom", "+97490000003");
    await mkSent("97490000003", "wamid.U3", a);
    calls.length = 0;
    await ev("97490000003", "stop");
    assert.equal(textSends()[0].body.text.body, "Done - you're off our list.");
    await autoActions.saveWaSettingsAction({ unsubscribeReplyEnabled: false, unsubscribeReplyText: "" });
    const b = await mkc("Quiet", "+97490000004");
    await mkSent("97490000004", "wamid.U4", b);
    calls.length = 0;
    await ev("97490000004", "STOP");
    assert.equal(textSends().length, 0);
    assert.equal((await one(sql`select wa_opt_in_status s from contacts where id = ${b}`)).s, "opted_out");
    await autoActions.saveWaSettingsAction({ unsubscribeReplyEnabled: true, unsubscribeReplyText: "" });
    graph = () => metaError(500, 131016, "down");
    const c = await mkc("Meta down", "+97490000005");
    await mkSent("97490000005", "wamid.U5", c);
    const r = await ev("97490000005", "STOP");
    assert.equal(r.handled, true);
    assert.equal((await one(sql`select wa_opt_in_status s from contacts where id = ${c}`)).s, "opted_out");
    graph = () => okSend();
    assert.ok(a);
  });

  await check("STOP only counts for customers who received a campaign: ordinary chats are never unsubscribed, ambiguous words need a recent campaign or a direct reply, and the confirmation is OFF unless switched on", async () => {
    const ev = (from: string, body: string, context?: { id: string }) => events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from, type: "text", text: { body }, ...(context ? { context } : {}) } });
    const st = async (id: string) => (await one(sql`select wa_opt_in_status s from contacts where id = ${id}`)).s;
    // never received a campaign: even a clear STOP, and "cancel", change nothing
    const chat = await mkc("Just Chatting", "+97490100001");
    await ev("97490100001", "STOP"); await ev("97490100001", "cancel");
    assert.equal(await st(chat), "opted_in");
    // received a campaign 3 days ago: STOP counts, bare "cancel" does not
    const old = await mkc("Old Recipient", "+97490100002");
    await mkSent("97490100002", "wamid.OLD1", old);
    await q(sql`update campaign_recipients set sent_at = now() - interval '3 days' where wa_message_id = 'wamid.OLD1'`);
    await ev("97490100002", "cancel");
    assert.equal(await st(old), "opted_in", "ambiguous word, no recent campaign");
    await ev("97490100002", "cancel my booking");
    assert.equal(await st(old), "opted_in");
    await ev("97490100002", "STOP");
    assert.equal(await st(old), "opted_out", "clear STOP after any earlier campaign");
    // "cancel" counts when answering that campaign message, or right after receiving one
    const direct = await mkc("Direct Reply", "+97490100003");
    await mkSent("97490100003", "wamid.DIR1", direct);
    await q(sql`update campaign_recipients set sent_at = now() - interval '5 days' where wa_message_id = 'wamid.DIR1'`);
    await ev("97490100003", "cancel", { id: "wamid.DIR1" });
    assert.equal(await st(direct), "opted_out", "replying to the campaign message");
    const fresh = await mkc("Fresh Recipient", "+97490100004");
    await mkSent("97490100004", "wamid.FRESH1", fresh);
    await ev("97490100004", "cancel");
    assert.equal(await st(fresh), "opted_out", "campaign received in the last 24 hours");
    // default: no confirmation message unless the business turned it on
    await q(sql`delete from wa_settings where team_id = ${TEAM_A}`);
    const quiet = await mkc("Default Off", "+97490100005");
    await mkSent("97490100005", "wamid.Q1", quiet);
    calls.length = 0;
    const r = await ev("97490100005", "STOP");
    assert.equal(r.detail, "opted out");
    assert.equal(textSends().length, 0);
    assert.equal(await st(quiet), "opted_out");
  });

  /* ───────── reminders ───────── */
  const NOW = new Date("2026-12-01T10:00:00Z"); // 09:00 reminders are due
  const reminderCfg = (over: Record<string, unknown> = {}) => ({ templateId: AT, mapping: nm, tags: [], dateField: "birthday", dateFormat: "DMY", repeat: "yearly", daysBefore: 0, sendTime: "09:00", timezone: "UTC", ...over });
  let birthdayToday = "", birthdayTomorrow = "";
  await check("reminders: only today's opted-in birthdays are queued, once, and sent by the normal queue", async () => {
    await q(sql`delete from contacts where team_id = ${TEAM_A}`);
    birthdayToday = await mkc("Sara Today", "+97491000001", { custom: { birthday: "01/12/1990" } });
    birthdayTomorrow = await mkc("Omar Tomorrow", "+97491000002", { custom: { birthday: "02/12/1985" } });
    await mkc("Out Today", "+97491000003", { status: "opted_out", custom: { birthday: "01/12/1992" } });
    await mkc("Bad Date", "+97491000004", { custom: { birthday: "soon" } });
    await mkc("No Date", "+97491000005");
    await mkc("Iso Today", "+97491000006", { custom: { birthday: "1988-12-01" } });
    const bad = await autoActions.saveReminderAction({ name: "x", config: reminderCfg({ templateId: "" }), activate: true });
    assert.match(bad.error, /approved template/);
    const noMap = await autoActions.saveReminderAction({ name: "x", config: reminderCfg({ mapping: {} }), activate: true });
    assert.match(noMap.error, /choose a value/i);
    const saved = await autoActions.saveReminderAction({ name: "Birthday wishes", config: reminderCfg(), activate: true });
    assert.equal(saved.success, true, JSON.stringify(saved));
    assert.equal(saved.status, "active");
    const early = await automations.runAutomations(new Date("2026-12-01T08:59:00Z"));
    assert.equal(early.reminders, 0, "not yet 09:00");
    const run = await automations.runAutomations(NOW);
    assert.equal(run.remindersQueued, 2);
    const camp = await one(sql`select id, name, status, automation_key k from campaigns where automation_id = ${saved.automationId}`);
    assert.equal(camp.k, "2026-12-01");
    assert.match(camp.name, /Birthday wishes · 2026-12-01/);
    const tos = (await q(sql`select to_address t from campaign_recipients where campaign_id = ${camp.id} order by 1`)).map((x: any) => x.t);
    assert.deepEqual(tos, ["97491000001", "97491000006"]);
    const again = await automations.runAutomations(NOW);
    assert.equal(again.reminders, 0, "already ran today");
    await q(sql`update wa_automations set config = config - 'lastRun' where id = ${saved.automationId}`);
    const forced = await automations.runAutomations(NOW);
    assert.equal(forced.remindersQueued, 0, "even a forced re-run cannot queue them twice");
    calls.length = 0;
    await sender.processCampaigns({ campaignId: camp.id });
    assert.deepEqual(sends().map((s) => s.body.to).sort(), ["97491000001", "97491000006"]);
    assert.deepEqual(sends().find((s) => s.body.to === "97491000001")!.body.template.components[0].parameters, [{ type: "text", text: "Sara" }]);
    const list = await reportMod.getWaCampaigns(TEAM_A);
    assert.ok(!list.some((c: any) => c.id === camp.id), "automated sends stay out of the campaigns list");
  });
  await check("reminders: days before, time zones, 'once', leap day, and paused / unapproved never fire", async () => {
    // 3 days before 02/12 birthday... use 1 day before: Omar (02/12) is reminded on 01/12
    const d1 = await autoActions.saveReminderAction({ name: "Heads-up", config: reminderCfg({ daysBefore: 1 }), activate: true });
    const run = await automations.runAutomations(NOW);
    assert.equal(run.remindersQueued, 1);
    const tos = (await q(sql`select r.to_address t from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${d1.automationId}`)).map((x: any) => x.t);
    assert.deepEqual(tos, ["97491000002"]);
    // time zone: 22:30 UTC on 30 Nov is 01:30 on 1 Dec in Qatar -> a 01:00 reminder is due there
    const qa = await autoActions.saveReminderAction({ name: "Qatar early", config: reminderCfg({ timezone: "Asia/Qatar", sendTime: "01:00" }), activate: true });
    const before = await automations.runAutomations(new Date("2026-11-30T22:30:00Z"));
    assert.equal(before.remindersQueued >= 2, true, "Sara and Iso Today are queued for 1 Dec in Qatar");
    const qaKey = (await one(sql`select automation_key k from campaigns where automation_id = ${qa.automationId}`)).k;
    assert.equal(qaKey, "2026-12-01");
    // once: only the exact date counts
    await mkc("Renews", "+97491000010", { custom: { renewal: "2026-12-01" } });
    await mkc("Renewed Last Year", "+97491000011", { custom: { renewal: "2025-12-01" } });
    const once = await autoActions.saveReminderAction({ name: "Renewal", config: reminderCfg({ dateField: "renewal", repeat: "once" }), activate: true });
    await automations.runAutomations(NOW);
    const onceTos = (await q(sql`select r.to_address t from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${once.automationId}`)).map((x: any) => x.t);
    assert.deepEqual(onceTos, ["97491000010"]);
    // leap day: 29 Feb is celebrated on 28 Feb in a common year
    await mkc("Leapling", "+97491000012", { custom: { dob: "29/02/2000" } });
    const leap = await autoActions.saveReminderAction({ name: "Leap", config: reminderCfg({ dateField: "dob" }), activate: true });
    await automations.runAutomations(new Date("2027-02-28T10:00:00Z"));
    const leapTos = (await q(sql`select r.to_address t from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${leap.automationId}`)).map((x: any) => x.t);
    assert.deepEqual(leapTos, ["97491000012"]);
    // paused: nothing; unapproved template: nothing and it will retry (no lastRun)
    await autoActions.setAutomationStatusAction(d1.automationId, "paused");
    const pausedRun = await automations.runAutomations(new Date("2026-12-02T10:00:00Z"));
    assert.equal((await q(sql`select 1 from campaigns where automation_id = ${d1.automationId} and automation_key = '2026-12-02'`)).length, 0);
    assert.ok(pausedRun);
    await q(sql`update wa_templates set status = 'PAUSED' where id = ${AT}`);
    await q(sql`update wa_automations set config = config - 'lastRun' where id = ${leap.automationId}`);
    const noTpl = await automations.runAutomations(new Date("2027-02-28T11:00:00Z"));
    assert.equal(noTpl.remindersQueued, 0);
    assert.equal(((await one(sql`select config c from wa_automations where id = ${leap.automationId}`)).c).lastRun, undefined);
    await q(sql`update wa_templates set status = 'APPROVED' where id = ${AT}`);
    // saving against an unapproved template is refused up front
    await q(sql`update wa_templates set status = 'PENDING' where id = ${AT}`);
    assert.match((await autoActions.saveReminderAction({ name: "x", config: reminderCfg(), activate: true })).error, /only approved templates/);
    await q(sql`update wa_templates set status = 'APPROVED' where id = ${AT}`);
  });

  /* ───────── drips ───────── */
  const dripCfg = (over: Record<string, unknown> = {}) => ({ tag: "Leads", enrolExisting: false, exitOnReply: true, exitOnClick: false, steps: [{ templateId: AT, mapping: nm, delayHours: 0 }, { templateId: AT, mapping: nm, delayHours: 48 }], ...over });
  const enrol = async (dripId: string, contactId: string) => one(sql`select status, step_index, exit_reason, next_run_at from wa_automation_enrollments where automation_id = ${dripId} and contact_id = ${contactId}`);
  const stepRecipients = async (dripId: string, contactId: string) => (await q(sql`select c.automation_key k, r.status s from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${dripId} and r.contact_id = ${contactId} order by c.automation_key`)).map((r: any) => ({ k: r.k, s: r.s }));
  let DRIP = "";
  await check("drip: enrols only contacts added after it was switched on; sends step 1, waits, sends step 2, then completes", async () => {
    await q(sql`delete from contacts where team_id = ${TEAM_A}`);
    const old1 = await mkc("Old Lead", "+97492000001", { tags: ["Leads"], ageDays: 3 });
    assert.match((await autoActions.saveDripAction({ name: "x", config: dripCfg({ tag: "" }), activate: true })).error, /list that starts/);
    assert.match((await autoActions.saveDripAction({ name: "x", config: dripCfg({ steps: [] }), activate: true })).error, /at least one/);
    assert.match((await autoActions.saveDripAction({ name: "x", config: dripCfg({ steps: [{ templateId: AT, mapping: {}, delayHours: 0 }] }), activate: true })).error, /choose a value/i);
    const saved = await autoActions.saveDripAction({ name: "Welcome series", config: dripCfg(), activate: true });
    assert.equal(saved.success, true, JSON.stringify(saved));
    DRIP = saved.automationId;
    const fresh = await mkc("New Lead", "+97492000002", { tags: ["Leads"] });
    await mkc("Not A Lead", "+97492000003", { tags: ["Customers"] });
    await mkc("Unconsented Lead", "+97492000004", { tags: ["Leads"], status: "unknown" });
    const r1 = await automations.runAutomations(NOW);
    assert.equal(r1.dripsEnrolled, 1, "only the new, opted-in lead");
    assert.equal(r1.dripsAdvanced, 1);
    assert.equal((await q(sql`select 1 from wa_automation_enrollments where automation_id = ${DRIP} and contact_id = ${old1}`)).length, 0, "pre-existing members are not enrolled");
    assert.deepEqual(await stepRecipients(DRIP, fresh), [{ k: "step-0", s: "queued" }]);
    const e1 = await enrol(DRIP, fresh);
    assert.equal(e1.step_index, 1);
    assert.ok(new Date(e1.next_run_at).getTime() > Date.now() + 47 * 3600_000, "waits 48 hours");
    const r2 = await automations.runAutomations(NOW);
    assert.equal(r2.dripsAdvanced, 0, "step 2 is not due yet");
    await q(sql`update wa_automation_enrollments set next_run_at = now() - interval '1 minute' where automation_id = ${DRIP}`);
    const r3 = await automations.runAutomations(NOW);
    assert.equal(r3.dripsAdvanced, 1);
    assert.deepEqual(await stepRecipients(DRIP, fresh), [{ k: "step-0", s: "queued" }, { k: "step-1", s: "queued" }]);
    assert.equal((await enrol(DRIP, fresh)).status, "completed");
    await automations.runAutomations(NOW);
    assert.equal((await stepRecipients(DRIP, fresh)).length, 2, "never a third message");
    calls.length = 0;
    await sender.processCampaigns({});
    assert.equal(sends().filter((s) => s.body.to === "97492000002").length, 2, "exactly two messages reached Meta");
    assert.ok(!(await reportMod.getWaCampaigns(TEAM_A)).some((c: any) => c.name.startsWith("Welcome series")));
  });
  await check("drip: a reply stops the sequence, so does opting out, and a clicked rule is honoured", async () => {
    const dripId = DRIP;
    const replier = await mkc("Replier", "+97492000010", { tags: ["Leads"] });
    const leaver = await mkc("Leaver", "+97492000011", { tags: ["Leads"] });
    await automations.runAutomations(NOW);
    graph = () => okSend();
    await sender.processCampaigns({});
    assert.equal((await stepRecipients(dripId, replier)).length, 1);
    // the customer answers step 1 ...
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from: "97492000010", type: "text", text: { body: "yes please" } } });
    // ... and the other opts out
    await q(sql`update contacts set wa_opt_in_status = 'opted_out' where id = ${leaver}`);
    await q(sql`update wa_automation_enrollments set next_run_at = now() - interval '1 minute' where automation_id = ${dripId} and status = 'active'`);
    const r = await automations.runAutomations(NOW);
    assert.equal(r.dripsExited, 2);
    assert.deepEqual([(await enrol(dripId, replier)).status, (await enrol(dripId, replier)).exit_reason], ["exited", "replied"]);
    assert.equal((await enrol(dripId, leaver)).exit_reason, "opted out");
    assert.equal((await stepRecipients(dripId, replier)).length, 1, "no step 2 for the replier");
    assert.equal((await stepRecipients(dripId, leaver)).length, 1, "no step 2 for the leaver");
    // click rule
    const clicker = await mkc("Clicker", "+97492000012", { tags: ["Leads"] });
    const d2 = await autoActions.saveDripAction({ name: "Click drip", config: dripCfg({ exitOnReply: false, exitOnClick: true, enrolExisting: true, tag: "Leads" }), activate: true });
    await automations.runAutomations(NOW);
    await q(sql`update campaign_recipients r set clicked_at = now() from campaigns c where r.campaign_id = c.id and c.automation_id = ${d2.automationId} and r.contact_id = ${clicker}`);
    await q(sql`update wa_automation_enrollments set next_run_at = now() - interval '1 minute' where automation_id = ${d2.automationId} and status = 'active'`);
    await automations.runAutomations(NOW);
    assert.equal((await enrol(d2.automationId, clicker)).exit_reason, "clicked");
  });
  await check("drip: 'enrol existing' picks up the current list; paused drips are idle; deleting cancels what was queued", async () => {
    await q(sql`delete from contacts where team_id = ${TEAM_A}`);
    const a = await mkc("Existing A", "+97493000001", { tags: ["VIP"], ageDays: 10 });
    const b = await mkc("Existing B", "+97493000002", { tags: ["VIP"], ageDays: 10 });
    const d = await autoActions.saveDripAction({ name: "VIP series", config: dripCfg({ tag: "VIP", enrolExisting: true, steps: [{ templateId: AT, mapping: nm, delayHours: 2 }] }), activate: true });
    const r = await automations.runAutomations(NOW);
    assert.equal(r.dripsEnrolled >= 2, true);
    assert.ok(await enrol(d.automationId, a) && await enrol(d.automationId, b));
    assert.equal((await stepRecipients(d.automationId, a)).length, 0, "first message waits 2 hours");
    await q(sql`update wa_automation_enrollments set next_run_at = now() - interval '1 minute' where automation_id = ${d.automationId}`);
    await autoActions.setAutomationStatusAction(d.automationId, "paused");
    await automations.runAutomations(NOW);
    assert.equal((await stepRecipients(d.automationId, a)).length, 0, "paused = idle");
    await autoActions.setAutomationStatusAction(d.automationId, "active");
    await automations.runAutomations(NOW);
    assert.equal((await stepRecipients(d.automationId, a)).length, 1, "resumes where it left off");
    assert.equal((await autoActions.deleteAutomationAction(d.automationId)).success, true);
    assert.equal((await q(sql`select 1 from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${d.automationId} and r.status = 'queued'`)).length, 0, "deleted automation sends nothing");
    assert.match((await autoActions.setAutomationStatusAction(d.automationId, "active")).error, /wasn't found/);
    assert.match((await autoActions.saveDripAction({ automationId: d.automationId, name: "x", config: dripCfg(), activate: true })).error, /wasn't found/);
  });
  await check("automated sends don't use up the monthly campaign allowance; other businesses can't touch these automations", async () => {
    const before = await planMod.countBroadcastsThisMonth(TEAM_A);
    const all = await q(sql`select count(*)::int n from campaigns where team_id = ${TEAM_A} and automation_id is not null`);
    assert.ok(all[0].n > 0);
    const manual = await q(sql`select count(*)::int n from campaigns where team_id = ${TEAM_A} and channel = 'WHATSAPP' and is_deleted = false and automation_id is null and status in ('SCHEDULED','SENDING','SENT','PAUSED','FAILED') and coalesce(started_at, scheduled_at, created_at) >= date_trunc('month', now() at time zone 'utc')`);
    assert.equal(before, manual[0].n);
    const [foreign] = await q(sql`insert into wa_automations (team_id, kind, name, status, config) values (${TEAM_B}, 'drip', 'Theirs', 'paused', '{}') returning id`);
    assert.match((await autoActions.setAutomationStatusAction(foreign.id, "active")).error, /wasn't found/);
    assert.match((await autoActions.deleteAutomationAction(foreign.id)).error, /wasn't found/);
  });

  /* ───────── journeys ───────── */
  console.log("\njourneys: branches, wait for a reaction, tags, report");
  const journeyActions = R("lib/whatsapp-campaigns/journey-actions.ts");
  const journeyQueries = R("lib/whatsapp-campaigns/journey-queries.ts");
  // The same message with a reply button: a journey may only wait for a tap after a message that has one.
  const [bt] = await q(sql`insert into wa_templates (team_id, connection_id, name, language, category, status, meta_template_id, components) values (${TEAM_A}, ${CONN}, 'auto_birthday_btn', 'en', 'MARKETING', 'APPROVED', null, ${JSON.stringify([...autoComponents, { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Yes please" }] }])}::jsonb) returning id`);
  const JS = (id: string) => ({ id, type: "send", templateId: bt.id as string, mapping: nm });
  const jcfg = (over: Record<string, unknown> = {}) => ({
    tag: "JLeads", enrolExisting: false,
    steps: [JS("a"), { id: "wf", type: "wait_for", hours: 72, condition: { kind: "button", label: "Yes please" }, yes: [JS("b"), { id: "t1", type: "tag", action: "add", tag: "interested" }], no: [{ id: "t2", type: "tag", action: "add", tag: "cold" }, JS("c")] }],
    ...over,
  });
  const jEnrol = async (jid: string, cid: string) => one(sql`select status, node_id, exit_reason, wait_event, wait_deadline, next_run_at from wa_automation_enrollments where automation_id = ${jid} and contact_id = ${cid}`);
  const jKeys = async (jid: string, cid: string) => (await stepRecipients(jid, cid)).map((x: any) => x.k);
  const jHistory = async (jid: string, cid: string) => (await q(sql`select node_id n, outcome o from wa_journey_steps where automation_id = ${jid} and contact_id = ${cid} order by at, node_id`)).map((x: any) => `${x.n}/${x.o}`);
  const contactTags = async (cid: string) => (await one(sql`select tags from contacts where id = ${cid}`)).tags as string[];
  const dueNow = (jid: string) => q(sql`update wa_automation_enrollments set next_run_at = now() - interval '1 minute', wait_deadline = case when wait_deadline is null then null else now() - interval '1 minute' end where automation_id = ${jid} and status = 'active'`);
  const tap = (from: string, text: string) => events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from, type: "button", button: { text, payload: text } } });
  const say = (from: string, text: string) => events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { from, type: "text", text: { body: text } } });
  let JID = "";
  let jTapper = "", jSilent = "", jReplier = "", jLeaver = "";

  await check("journey: a bad journey is refused with a plain reason; a good one is saved", async () => {
    const save = (config: any, extra: any = {}) => journeyActions.saveJourneyAction({ name: "x", config, activate: true, ...extra });
    assert.match((await save(jcfg({ tag: "" }))).error, /list that starts/);
    assert.match((await save(jcfg({ steps: [] }))).error, /at least one step/);
    assert.match((await save(jcfg({ steps: [{ id: "a", type: "send", templateId: "", mapping: {} }] }))).error, /choose an approved template/);
    assert.match((await save(jcfg({ steps: [{ id: "a", type: "send", templateId: AT, mapping: {} }] }))).error, /choose a value/i);
    assert.match((await save(jcfg({ steps: [JS("a"), { id: "e", type: "end" }, JS("z")] }))).error, /nothing can come after/);
    assert.match((await save(jcfg({ steps: [{ id: "a", type: "send", templateId: crypto.randomUUID(), mapping: nm }] }))).error, /wasn't found/);
    assert.match((await save(jcfg(), { name: " " })).error, /name/);
    assert.match((await save(jcfg(), { automationId: crypto.randomUUID() })).error, /wasn't found/);
    const saved = await journeyActions.saveJourneyAction({ name: "Welcome journey", config: jcfg(), activate: true });
    assert.equal(saved.success, true, JSON.stringify(saved));
    JID = saved.automationId;
    assert.equal((await one(sql`select kind, status from wa_automations where id = ${JID}`)).kind, "journey");
  });

  await check("journey: sends message 1, then waits for a button tap; a tap wakes it early and takes the 'yes' path", async () => {
    jTapper = await mkc("J Tapper", "+97494000001", { tags: ["JLeads"] });
    jSilent = await mkc("J Silent", "+97494000002", { tags: ["JLeads"] });
    jReplier = await mkc("J Replier", "+97494000003", { tags: ["JLeads"] });
    jLeaver = await mkc("J Leaver", "+97494000004", { tags: ["JLeads"] });
    await mkc("J Not A Lead", "+97494000005", { tags: ["Other"] });
    const r1 = await automations.runAutomations(NOW);
    assert.equal(r1.journeysEnrolled, 4);
    assert.equal(r1.journeysAdvanced, 4, "message 1 queued for each");
    for (const c of [jTapper, jSilent, jReplier, jLeaver]) {
      const e = await jEnrol(JID, c);
      assert.equal(e.node_id, "wf");
      assert.equal(e.wait_event, "button");
      assert.ok(new Date(e.wait_deadline).getTime() > Date.now() + 71 * 3600_000, "waits up to 72 hours");
      assert.deepEqual(await jKeys(JID, c), ["node-a"]);
    }
    graph = () => okSend();
    await sender.processCampaigns({});
    await say("97494000004", "STOP");   // a real STOP message: opts them out and wakes their journey
    assert.equal((await one(sql`select wa_opt_in_status s from contacts where id = ${jLeaver}`)).s, "opted_out");
    // The tapper taps the button; the replier only writes text (not what the journey waits for).
    await tap("97494000001", "Yes please");
    await say("97494000003", "what time?");
    assert.ok(new Date((await jEnrol(JID, jTapper)).next_run_at).getTime() <= Date.now() + 2000, "the tap woke the journey");
    assert.ok(new Date((await jEnrol(JID, jReplier)).next_run_at).getTime() > Date.now() + 71 * 3600_000, "a text reply does not wake a wait for a button");
    calls.length = 0;
    const r2 = await automations.runAutomations(NOW);
    assert.equal(r2.journeysEnrolled, 0, "nobody is enrolled twice");
    assert.deepEqual(await jKeys(JID, jTapper), ["node-a", "node-b"], "yes path: message B");
    assert.ok((await contactTags(jTapper)).includes("interested"));
    assert.equal((await jEnrol(JID, jTapper)).status, "completed");
    assert.deepEqual(await jHistory(JID, jTapper), ["a/sent", "wf/reacted", "b/sent", "t1/tagged"]);
    const left = await jEnrol(JID, jLeaver);
    assert.deepEqual([left.status, left.exit_reason], ["exited", "opted out"]);
    assert.equal((await jEnrol(JID, jSilent)).status, "active", "still waiting");
  });

  await check("journey: if time runs out the 'no' path runs; nothing is ever sent twice", async () => {
    await dueNow(JID);
    const r = await automations.runAutomations(NOW);
    assert.equal(r.journeysExited, 0);
    for (const c of [jSilent, jReplier]) {
      assert.deepEqual(await jKeys(JID, c), ["node-a", "node-c"], "no path: message C");
      assert.ok((await contactTags(c)).includes("cold"));
      assert.equal((await jEnrol(JID, c)).status, "completed");
      assert.deepEqual(await jHistory(JID, c).then((h) => h.filter((x) => x.startsWith("wf/"))), ["wf/timed_out"]);
    }
    assert.ok(!(await contactTags(jTapper)).includes("cold"));
    const again = await automations.runAutomations(NOW);
    assert.equal(again.journeysAdvanced, 0, "finished customers are left alone");
    calls.length = 0;
    await sender.processCampaigns({});
    assert.equal(acceptedTo("97494000001"), 1, "tapper: only message B reached Meta now");
    assert.equal(acceptedTo("97494000002"), 1, "silent: only message C");
    assert.equal(acceptedTo("97494000004"), 0, "the customer who opted out gets nothing");
  });

  await check("journey: the report counts who went each way, and other businesses can't read it", async () => {
    const rep = await journeyQueries.getJourneyReport(TEAM_A, JID);
    assert.equal(rep.people.total, 4);
    assert.equal(rep.people.completed, 3);
    assert.equal(rep.people.exited, 1);
    assert.deepEqual(rep.exitReasons, [{ reason: "opted out", count: 1 }]);
    assert.equal(rep.steps.a.outcomes.sent, 4);
    assert.equal(rep.steps.wf.outcomes.reacted, 1);
    assert.equal(rep.steps.wf.outcomes.timed_out, 2);
    assert.equal(rep.steps.b.outcomes.sent, 1);
    assert.equal(rep.steps.c.outcomes.sent, 2);
    assert.equal(rep.steps.t1.outcomes.tagged, 1);
    assert.equal(rep.steps.t2.outcomes.tagged, 2);
    assert.equal(rep.steps.a.entered, 4);
    assert.ok(rep.messages.a?.campaignId && rep.messages.b?.campaignId && rep.messages.c?.campaignId, "each message step has its own campaign report");
    assert.equal(rep.messages.a.sent, 4);
    assert.equal(rep.recent.length, 4);
    assert.equal(await journeyQueries.getJourneyReport(TEAM_B, JID), null);
    assert.equal(await journeyQueries.getJourneyReport(TEAM_A, crypto.randomUUID()), null);
    // the per-message campaigns also appear as ordinary automated campaigns, not in the manual campaign list
    assert.ok(!(await reportMod.getWaCampaigns(TEAM_A)).some((c: any) => c.name.startsWith("Welcome journey")));
  });

  await check("journey: wait, then an if/else on whether they replied (yes ends it, no sends message B)", async () => {
    const saved = await journeyActions.saveJourneyAction({
      name: "Follow-up", activate: true,
      config: { tag: "J2Leads", enrolExisting: false, steps: [JS("a2"), { id: "w", type: "wait", hours: 2 }, { id: "br", type: "branch", condition: { kind: "reply" }, yes: [{ id: "e", type: "end" }], no: [JS("b2")] }] },
    });
    assert.equal(saved.success, true, JSON.stringify(saved));
    const J2 = saved.automationId;
    const talker = await mkc("J2 Talker", "+97495000001", { tags: ["J2Leads"] });
    const quiet = await mkc("J2 Quiet", "+97495000002", { tags: ["J2Leads"] });
    await automations.runAutomations(NOW);
    for (const c of [talker, quiet]) {
      const e = await jEnrol(J2, c);
      assert.equal(e.node_id, "w");
      assert.equal(e.wait_event, null, "a plain wait is not woken by replies");
      const hrs = (new Date(e.wait_deadline).getTime() - Date.now()) / 3600_000;
      assert.ok(hrs > 1.9 && hrs < 2.1, `waits 2 hours, got ${hrs}`);
    }
    graph = () => okSend();
    await sender.processCampaigns({});
    await say("97495000001", "hello");
    assert.equal((await automations.runAutomations(NOW)).journeysAdvanced, 0, "the 2 hours are not over");
    await dueNow(J2);
    await automations.runAutomations(NOW);
    assert.deepEqual(await jKeys(J2, talker), ["node-a2"], "they replied: yes path ends, no message B");
    assert.deepEqual(await jKeys(J2, quiet), ["node-a2", "node-b2"], "no reply: message B");
    assert.deepEqual(await jHistory(J2, talker), ["a2/sent", "w/waited", "br/yes", "e/ended"]);
    assert.deepEqual(await jHistory(J2, quiet), ["a2/sent", "w/waited", "br/no", "b2/sent"]);
    assert.equal((await jEnrol(J2, talker)).status, "completed");
  });

  await check("journey and drip: a brand-new contact (no updated-at date, as when added in the app or by CSV) is enrolled", async () => {
    const j = await journeyActions.saveJourneyAction({ name: "Fresh leads", config: { tag: "J4Leads", enrolExisting: false, steps: [JS("a4")] }, activate: true });
    const d = await autoActions.saveDripAction({ name: "Fresh drip", config: dripCfg({ tag: "J4Leads" }), activate: true });
    const [fresh] = await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status, tags) values (${TEAM_A}, 'Brand New', '+97497000001', 'opted_in', '["J4Leads"]'::jsonb) returning id, updated_at`);
    assert.equal(fresh.updated_at, null, "this is how the app inserts a new contact");
    const r = await automations.runAutomations(NOW);
    assert.ok(await jEnrol(j.automationId, fresh.id), "journey enrolled the new contact");
    assert.ok(await enrol(d.automationId, fresh.id), "drip enrolled the new contact");
    assert.ok(r.journeysEnrolled >= 1 && r.dripsEnrolled >= 1);
  });

  await check("journey: editing a live journey never moves anyone to the wrong step; a removed step ends it for those on it", async () => {
    const cfgWait = { tag: "J3Leads", enrolExisting: false, steps: [JS("a3"), { id: "w3", type: "wait", hours: 5 }, JS("b3")] };
    const saved = await journeyActions.saveJourneyAction({ name: "Editable", config: cfgWait, activate: true });
    const J3 = saved.automationId;
    const waiting = await mkc("J3 Waiting", "+97496000001", { tags: ["J3Leads"] });
    await automations.runAutomations(NOW);
    assert.equal((await jEnrol(J3, waiting)).node_id, "w3");
    // change the wait length: they keep their place (same step id) and the new rules apply
    const edited = await journeyActions.saveJourneyAction({ automationId: J3, name: "Editable", config: { ...cfgWait, steps: [JS("a3"), { id: "w3", type: "wait", hours: 1 }, JS("b3"), ] }, activate: true });
    assert.equal(edited.success, true);
    await dueNow(J3);
    await automations.runAutomations(NOW);
    assert.deepEqual(await jKeys(J3, waiting), ["node-a3", "node-b3"]);
    // remove the step someone is on
    const second = await mkc("J3 Second", "+97496000002", { tags: ["J3Leads"] });
    await automations.runAutomations(NOW);
    assert.equal((await jEnrol(J3, second)).node_id, "w3");
    await journeyActions.saveJourneyAction({ automationId: J3, name: "Editable", config: { ...cfgWait, steps: [JS("a3")] }, activate: true });
    await dueNow(J3);
    await automations.runAutomations(NOW);
    assert.equal((await jEnrol(J3, second)).exit_reason, "journey changed");
    // pause = idle; delete cancels anything queued and others can't touch it
    const third = await mkc("J3 Third", "+97496000003", { tags: ["J3Leads"] });
    await autoActions.setAutomationStatusAction(J3, "paused");
    await automations.runAutomations(NOW);
    assert.equal((await q(sql`select 1 from wa_automation_enrollments where automation_id = ${J3} and contact_id = ${third}`)).length, 0, "paused journeys enrol nobody");
    await autoActions.setAutomationStatusAction(J3, "active");
    await automations.runAutomations(NOW);
    assert.deepEqual(await jKeys(J3, third), ["node-a3"]);
    assert.equal((await autoActions.deleteAutomationAction(J3)).success, true);
    assert.equal((await q(sql`select 1 from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${J3} and r.status = 'queued'`)).length, 0);
    assert.match((await journeyActions.saveJourneyAction({ automationId: J3, name: "x", config: cfgWait, activate: true })).error, /wasn't found/);
  });

  console.log("\njourney builder: dates, sending hours, stop rules, entering again, drafts");
  const clock = (iso: string) => new Date(iso);
  const mkj = async (name: string, config: Record<string, unknown>) => {
    const r = await journeyActions.saveJourneyAction({ name, config: { enrolExisting: false, timezone: "UTC", ...config }, activate: true });
    assert.equal(r.success, true, JSON.stringify(r));
    return r.automationId as string;
  };

  await check("builder: a half-built draft is kept with all its settings, but can't be switched on", async () => {
    const config = { tag: "", enrolExisting: false, steps: [{ id: "a", type: "send", templateId: "", mapping: {} }], description: "Half done", timezone: "Asia/Qatar", sendFrom: "09:00", sendTo: "21:00", onEnd: "finish", reentry: true };
    const r = await journeyActions.saveJourneyAction({ name: "Half", config, activate: false });
    assert.equal(r.success, true, JSON.stringify(r));
    const row = await one(sql`select status, config from wa_automations where id = ${r.automationId}`);
    assert.equal(row.status, "draft");
    for (const k of ["description", "timezone", "sendFrom", "sendTo", "onEnd", "reentry"] as const) assert.equal(row.config[k], (config as any)[k], k);
    assert.match((await autoActions.setAutomationStatusAction(r.automationId, "active")).error, /list that starts/);
    assert.match((await journeyActions.saveJourneyAction({ name: "Late", activate: true, config: jcfg({ endAt: "2020-01-01T00:00" }) })).error, /already passed/);
    assert.match((await journeyActions.saveJourneyAction({ name: "Clash", activate: true, config: jcfg({ stopOnReply: true }) })).error, /Stop if the customer replies/);
  });

  await check("builder: nothing happens before the start date", async () => {
    const id = await mkj("Starts later", { tag: "K1", steps: [JS("a")], startAt: "2026-12-02T09:00" });
    const c = await mkc("K1 One", "+97498000001", { tags: ["K1"] });
    await automations.runAutomations(NOW);
    assert.equal((await q(sql`select 1 from wa_automation_enrollments where automation_id = ${id}`)).length, 0);
    await automations.runAutomations(clock("2026-12-02T09:01:00Z"));
    assert.deepEqual(await jKeys(id, c), ["node-a"]);
  });

  await check("builder: messages wait for the sending hours", async () => {
    const id = await mkj("Office hours", { tag: "K2", steps: [JS("a")], sendFrom: "12:00", sendTo: "13:00" });
    const c = await mkc("K2 One", "+97498000002", { tags: ["K2"] });
    await automations.runAutomations(NOW); // 10:00, before the window
    assert.deepEqual(await jKeys(id, c), []);
    assert.equal(new Date((await jEnrol(id, c)).next_run_at).toISOString(), "2026-12-01T12:00:00.000Z");
    await dueNow(id);
    await automations.runAutomations(clock("2026-12-01T12:30:00Z"));
    assert.deepEqual(await jKeys(id, c), ["node-a"]);
  });

  const waitThenSend = [JS("a"), { id: "w", type: "wait", hours: 5 }, JS("b")];
  await check("builder: at the end date everyone is stopped and nothing queued goes out; or those inside finish", async () => {
    const stop = await mkj("Ends, stop", { tag: "K3", steps: waitThenSend, endAt: "2030-01-01T00:00" });
    const finish = await mkj("Ends, finish", { tag: "K3", steps: waitThenSend, endAt: "2030-01-01T00:00", onEnd: "finish" });
    const c = await mkc("K3 One", "+97498000003", { tags: ["K3"] });
    await automations.runAutomations(NOW);
    assert.deepEqual(await jKeys(stop, c), ["node-a"]);
    const late = await mkc("K3 Late", "+97498000004", { tags: ["K3"] });
    await dueNow(stop);
    await dueNow(finish);
    await automations.runAutomations(clock("2030-02-01T00:00:00Z"));
    const e = await jEnrol(stop, c);
    assert.deepEqual([e.status, e.exit_reason], ["exited", "journey ended"]);
    assert.equal((await stepRecipients(stop, c)).filter((r: any) => r.s === "queued").length, 0);
    assert.deepEqual(await jKeys(finish, c), ["node-a", "node-b"]);
    for (const id of [stop, finish]) assert.equal((await q(sql`select 1 from wa_automation_enrollments where automation_id = ${id} and contact_id = ${late}`)).length, 0, "nobody new after the end");
  });

  await check("builder: 'stop if the customer replies' ends it before the next message", async () => {
    const id = await mkj("Stop on reply", { tag: "K4", steps: waitThenSend, stopOnReply: true });
    const talker = await mkc("K4 Talker", "+97498000005", { tags: ["K4"] });
    const quiet = await mkc("K4 Quiet", "+97498000006", { tags: ["K4"] });
    await automations.runAutomations(NOW);
    graph = () => okSend();
    await sender.processCampaigns({});
    await say("97498000005", "thanks");
    await dueNow(id);
    await automations.runAutomations(NOW);
    assert.equal((await jEnrol(id, talker)).exit_reason, "replied");
    assert.deepEqual(await jKeys(id, talker), ["node-a"]);
    assert.deepEqual(await jKeys(id, quiet), ["node-a", "node-b"]);
  });

  await check("builder: a date start sends on the day, once, and again the next year", async () => {
    const id = await mkj("Birthday journey", { tag: "K5", steps: [JS("a")], start: { type: "date", dateField: "birthday", dateFormat: "DMY", repeat: "yearly", daysBefore: 0, sendTime: "09:00" } });
    const today = await mkc("K5 Today", "+97498000007", { tags: ["K5"], custom: { birthday: "01/12/1990" } });
    const other = await mkc("K5 Other", "+97498000008", { tags: ["K5"], custom: { birthday: "05/05/1990" } });
    await automations.runAutomations(clock("2026-12-01T08:00:00Z"));
    assert.deepEqual(await jKeys(id, today), [], "not before the start time");
    await automations.runAutomations(NOW);
    await automations.runAutomations(NOW);
    assert.deepEqual(await jKeys(id, today), ["node-a@2026-12-01"]);
    assert.deepEqual(await jKeys(id, other), []);
    await automations.runAutomations(clock("2027-12-01T10:00:00Z"));
    assert.deepEqual(await jKeys(id, today), ["node-a@2026-12-01", "node-a@2027-12-01"]);
    const rep = await journeyQueries.getJourneyReport(TEAM_A, id);
    assert.ok(rep.messages.a?.campaignId, "both years are reported under the same message");
    // an edit keeps the "already ran" mark, so saving at noon doesn't send twice
    const row = await one(sql`select config from wa_automations where id = ${id}`);
    assert.equal(row.config.lastRun, "2027-12-01");
    await journeyActions.saveJourneyAction({ automationId: id, name: "Birthday journey", config: { ...row.config, lastRun: undefined }, activate: false });
    assert.equal((await one(sql`select config from wa_automations where id = ${id}`)).config.lastRun, "2027-12-01");
  });

  await check("builder: 'can enter again' sends again after the customer is removed from the list and re-added", async () => {
    const again = await mkj("Again", { tag: "K6", steps: [JS("a")], reentry: true });
    const once = await mkj("Once only", { tag: "K6", steps: [JS("a")] });
    const c = await mkc("K6 One", "+97498000009", { tags: ["K6"] });
    await automations.runAutomations(NOW);
    await automations.runAutomations(NOW);
    assert.deepEqual(await jKeys(again, c), ["node-a"], "still in the list: not again");
    await q(sql`update contacts set tags = '[]'::jsonb, updated_at = now() where id = ${c}`);
    await automations.runAutomations(NOW);
    await q(sql`update contacts set tags = '["K6"]'::jsonb, updated_at = now() where id = ${c}`);
    await automations.runAutomations(NOW);
    assert.deepEqual(await jKeys(again, c), ["node-a", "node-a~1"]);
    assert.deepEqual(await jKeys(once, c), ["node-a"]);
  });

  console.log("\ntemplates: draft, submit to Meta, errors, edit, sync, duplicate, delete");
  const tplActions = R("lib/whatsapp-campaigns/template-actions.ts");
  const schema = R("lib/whatsapp-campaigns/template-schema.ts");
  const form = (over: any = {}) => ({ ...schema.emptyTemplateForm(), name: "summer_sale", language: "en", body: "Hi {{1}}, enjoy {{2}} off this week at our store.", bodySamples: ["Sara", "20%"], footer: "Reply STOP to opt out", buttons: [{ type: "quick_reply", text: "Stop promotions" }], ...over });
  const metaCalls = () => calls.filter((c) => c.url.includes("message_templates") || /\/tmpl-/.test(c.url));
  let TID = "";
  await check("save as draft stores the form and never calls Meta", async () => {
    calls.length = 0;
    const r = await tplActions.saveTemplateAction({ connectionId: CONN, form: form(), submit: false });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.status, "DRAFT");
    TID = r.templateId;
    assert.equal(metaCalls().length, 0);
    const row = await one(sql`select status, name, language, category, components, form from wa_templates where id = ${TID}`);
    assert.equal(row.status, "DRAFT");
    assert.equal(row.form.body, form().body);
    assert.equal(row.components[0].type, "BODY");
    assert.match((await tplActions.saveTemplateAction({ connectionId: CONN, form: form({ name: "Bad Name" }), submit: false })).error, /lowercase letters/);
  });
  await check("submit sends exactly Meta's create payload and stores PENDING + Meta's template id", async () => {
    graph = (c) => (c.method === "POST" && c.url.endsWith("/999/message_templates") ? Response.json({ id: "tmpl-100", status: "PENDING", category: "MARKETING" }) : Response.json({}));
    calls.length = 0;
    const r = await tplActions.saveTemplateAction({ templateId: TID, connectionId: CONN, form: form(), submit: true });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.status, "PENDING");
    const c = metaCalls();
    assert.equal(c.length, 1);
    assert.equal(c[0].url, "https://graph.facebook.com/v21.0/999/message_templates");
    assert.deepEqual(c[0].body, {
      name: "summer_sale", language: "en", category: "MARKETING",
      components: [
        { type: "BODY", text: form().body, example: { body_text: [["Sara", "20%"]] } },
        { type: "FOOTER", text: "Reply STOP to opt out" },
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Stop promotions" }] },
      ],
    });
    const row = await one(sql`select status, meta_template_id, submitted_at from wa_templates where id = ${TID}`);
    assert.equal(row.status, "PENDING");
    assert.equal(row.meta_template_id, "tmpl-100");
    assert.ok(row.submitted_at);
  });
  await check("invalid forms are stopped server-side before Meta is called", async () => {
    calls.length = 0;
    const r = await tplActions.saveTemplateAction({ connectionId: CONN, form: form({ name: "needs_sample", bodySamples: ["Sara", ""] }), submit: true });
    assert.match(r.error, /example value for \{\{2\}\}/);
    assert.equal(metaCalls().length, 0);
    const big = await tplActions.saveTemplateAction({ connectionId: CONN, form: form({ name: "too_long", body: "x".repeat(1025), bodySamples: [] }), submit: true });
    assert.match(big.error, /1024/);
  });
  await check("a duplicate name+language on the same number is refused", async () => {
    const r = await tplActions.saveTemplateAction({ connectionId: CONN, form: form(), submit: false });
    assert.match(r.error, /already have a template with this name and language/);
  });
  await check("Meta's refusals are shown in plain English and the user's work is kept as a draft", async () => {
    graph = () => Response.json({ error: { message: "Invalid parameter", code: 100, error_subcode: 2388024, error_user_msg: "Content in this language already exists" } }, { status: 400 });
    const r = await tplActions.saveTemplateAction({ connectionId: CONN, form: form({ name: "meta_refuses" }), submit: true });
    assert.match(r.error, /already have a template with this name and language/);
    const row = await one(sql`select status, meta_template_id from wa_templates where name = 'meta_refuses'`);
    assert.equal(row.status, "DRAFT");
    assert.equal(row.meta_template_id, null);
    graph = () => Response.json({ error: { message: "Invalid OAuth access token", code: 190 } }, { status: 401 });
    assert.match((await tplActions.saveTemplateAction({ connectionId: CONN, form: form({ name: "token_bad" }), submit: true })).error, /expired/);
    graph = () => "throw";
    assert.match((await tplActions.saveTemplateAction({ connectionId: CONN, form: form({ name: "no_net" }), submit: true })).error, /Couldn't reach Meta/);
  });
  await check("only approved/rejected/paused templates can be edited; an edit POSTs components to the template id", async () => {
    graph = () => Response.json({ success: true });
    assert.match((await tplActions.saveTemplateAction({ templateId: TID, connectionId: CONN, form: form({ body: "Hello {{1}}, new text for the week {{2}}." }), submit: true })).error, /only allows editing/);
    await q(sql`update wa_templates set status = 'APPROVED' where id = ${TID}`);
    calls.length = 0;
    const r = await tplActions.saveTemplateAction({ templateId: TID, connectionId: CONN, form: form({ body: "Hello {{1}}, new text for the week {{2}}." }), submit: true });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.status, "PENDING");
    const c = metaCalls();
    assert.equal(c.length, 1);
    assert.equal(c[0].url, "https://graph.facebook.com/v21.0/tmpl-100");
    assert.equal(c[0].body.components[0].text, "Hello {{1}}, new text for the week {{2}}.");
    assert.match((await tplActions.saveTemplateAction({ templateId: TID, connectionId: CONN, form: form(), submit: false })).error, /already with Meta/);
  });
  await check("sync pulls statuses + rejection reasons, imports unknown templates, drops ones deleted at Meta", async () => {
    await q(sql`update wa_templates set status = 'PENDING' where id = ${TID}`);
    graph = (c) => c.method === "GET" && c.url.includes("/999/message_templates")
      ? Response.json({ data: [
          { id: "tmpl-100", name: "summer_sale", language: "en", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: "Hello {{1}}, new text for the week {{2}}." }] },
          { id: "tmpl-200", name: "imported_one", language: "ar", status: "REJECTED", category: "UTILITY", rejected_reason: "INCORRECT_CATEGORY", components: [{ type: "BODY", text: "مرحبا {{1}}", example: { body_text: [["سارة"]] } }] },
          { id: "tmpl-300", name: "otp_code", language: "en", status: "APPROVED", category: "AUTHENTICATION", components: [] },
        ] })
      : Response.json({});
    const r = await tplActions.syncTemplatesAction();
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.updated, 1);
    assert.equal(r.added, 1, "authentication templates are not imported");
    assert.equal(r.removed, 1, "promo_one (555) is gone at Meta");
    assert.equal((await one(sql`select status from wa_templates where id = ${TID}`)).status, "APPROVED");
    const imp = await one(sql`select id, status, rejection_reason, language, category from wa_templates where name = 'imported_one'`);
    assert.equal(imp.status, "REJECTED");
    assert.match(imp.rejection_reason, /^Template rejected by Meta: .*category/);
    assert.equal(imp.language, "ar");
    assert.equal(imp.category, "UTILITY");
    assert.equal((await one(sql`select is_deleted d from wa_templates where meta_template_id = '555'`)).d, true);
    // the wizard can open a synced template
    const f = await tplActions.getTemplateFormAction(imp.id);
    assert.equal(f.success, true);
    assert.equal(f.form.body, "مرحبا {{1}}");
    assert.deepEqual(f.form.bodySamples, ["سارة"]);
    assert.equal(f.onMeta, true);
  });
  await check("duplicate makes a fresh local draft with a unique name (never touches Meta)", async () => {
    const imp = await one(sql`select id from wa_templates where name = 'imported_one'`);
    calls.length = 0;
    const a = await tplActions.duplicateTemplateAction(imp.id);
    const b = await tplActions.duplicateTemplateAction(imp.id);
    assert.equal(a.success && b.success, true);
    assert.equal(metaCalls().length, 0);
    const names = (await q(sql`select name, status, meta_template_id m from wa_templates where name like 'imported_one_copy%' order by name`));
    assert.deepEqual(names.map((n: any) => n.name), ["imported_one_copy", "imported_one_copy2"]);
    assert.ok(names.every((n: any) => n.status === "DRAFT" && n.m === null));
  });
  await check("delete: a draft is removed locally; an approved template is deleted at Meta by name + id; one in use by a campaign is protected", async () => {
    const draft = await one(sql`select id from wa_templates where name = 'imported_one_copy2'`);
    calls.length = 0;
    assert.equal((await tplActions.deleteTemplateAction(draft.id)).success, true);
    assert.equal(metaCalls().length, 0);
    // protected by an active campaign
    const c = await newCampaign({ name: "uses-tpl", status: "SCHEDULED", tpl: TID, conn: CONN });
    assert.match((await tplActions.deleteTemplateAction(TID)).error, /scheduled or sending/);
    await q(sql`update campaigns set status = 'SENT' where id = ${c}`);
    graph = () => Response.json({ success: true });
    calls.length = 0;
    assert.equal((await tplActions.deleteTemplateAction(TID)).success, true);
    const del = calls.find((x) => x.method === "DELETE")!;
    assert.ok(del, "DELETE sent to Meta");
    assert.equal(del.url, "https://graph.facebook.com/v21.0/999/message_templates?name=summer_sale&hsm_id=tmpl-100");
    assert.equal((await one(sql`select is_deleted d from wa_templates where id = ${TID}`)).d, true);
    // Meta says it is already gone -> still removed locally; another error is shown and keeps the row
    const imp = await one(sql`select id from wa_templates where name = 'imported_one'`);
    graph = () => Response.json({ error: { message: "Template not found", code: 100 } }, { status: 404 });
    assert.equal((await tplActions.deleteTemplateAction(imp.id)).success, true);
    const keep = await one(sql`select id from wa_templates where name = 'imported_one_copy'`);
    await q(sql`update wa_templates set meta_template_id = 'tmpl-999' where id = ${keep.id}`);
    graph = () => Response.json({ error: { message: "nope", code: 200 } }, { status: 403 });
    assert.match((await tplActions.deleteTemplateAction(keep.id)).error, /permission/);
    assert.equal((await one(sql`select is_deleted d from wa_templates where id = ${keep.id}`)).d, false);
  });

  console.log("\ntemplate types: offer, carousel, authentication, location (create -> approve -> send)");
  await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status, tags) values (${TEAM_A}, 'Offer Tester', '+97461000001', 'opted_in', '["offer-test"]'::jsonb)`);
  const approve = async (id: string) => q(sql`update wa_templates set status = 'APPROVED' where id = ${id}`);
  const typed = (type: string, over: any = {}) => ({ ...schema.emptyTemplateForm(type), language: "en", ...over });
  let LTO_ID = "";
  await check("a limited-time offer is submitted as Meta's documented payload, then sent with an expiry", async () => {
    graph = (c) => (c.method === "POST" && c.url.endsWith("/999/message_templates") ? Response.json({ id: "lto-1", status: "PENDING", category: "MARKETING" }) : Response.json({}));
    calls.length = 0;
    const f = typed("lto", {
      name: "offer_week",
      lto: { text: "Expiring offer!", hasExpiration: true },
      header: { type: "image", text: "", textSample: "", mediaHandle: "4::handle", mediaFileName: "a.jpg", mediaPreview: "" },
      body: "Good news {{1}}, use code {{2}} to enjoy 25% off everything in store.",
      bodySamples: ["Pablo", "SAVE25"],
      buttons: [{ type: "copy_code", text: "", code: "SAVE25" }],
    });
    const r = await tplActions.saveTemplateAction({ connectionId: CONN, form: f, submit: true });
    assert.equal(r.success, true, JSON.stringify(r));
    LTO_ID = r.templateId;
    const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/999/message_templates"))!;
    assert.deepEqual(post.body.components.map((x: any) => x.type), ["HEADER", "LIMITED_TIME_OFFER", "BODY", "BUTTONS"]);
    assert.deepEqual(post.body.components[1].limited_time_offer, { text: "Expiring offer!", has_expiration: true });
    await approve(LTO_ID);

    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const mapping: any = { "1": { type: "field", value: "first_name" }, "2": { type: "text", value: "SAVE25" }, coupon: { type: "text", value: "SAVE25" } };
    const missing = await campaignActions.createCampaignAction({ name: "Offer", templateId: LTO_ID, tags: ["offer-test"], mapping, headerMediaUrl: "https://shop.example/a.jpg", schedule: { mode: "now" } });
    assert.match(missing.error, /When does the offer end\?/);
    const past = await campaignActions.createCampaignAction({ name: "Offer", templateId: LTO_ID, tags: ["offer-test"], mapping: { ...mapping, lto_expiry: { type: "text", value: new Date(Date.now() + 60_000).toISOString() } }, headerMediaUrl: "https://shop.example/a.jpg", schedule: { mode: "now" } });
    assert.match(past.error, /at least 10 minutes/);
    const end = Date.now() + 3 * 86_400_000;
    const ok = await campaignActions.createCampaignAction({ name: "Offer", templateId: LTO_ID, tags: ["offer-test"], mapping: { ...mapping, lto_expiry: { type: "text", value: new Date(end).toISOString() } }, headerMediaUrl: "https://shop.example/a.jpg", schedule: { mode: "now" } });
    assert.equal(ok.success, true, JSON.stringify(ok));
    calls.length = 0;
    await pendingAfter.splice(0).reduce((p, fn) => p.then(() => fn()), Promise.resolve());
    const sent = sends().find((x) => x.body.to === "97461000001")!;
    const comps = sent.body.template.components;
    assert.deepEqual(comps.map((x: any) => x.type), ["header", "body", "limited_time_offer", "button"]);
    assert.equal(comps[2].parameters[0].limited_time_offer.expiration_time_ms, end);
    assert.equal(comps[3].parameters[0].coupon_code, "SAVE25");
  });
  await check("a carousel is created with two cards and sent card by card", async () => {
    graph = (c) => (c.method === "POST" && c.url.endsWith("/999/message_templates") ? Response.json({ id: "car-1", status: "PENDING", category: "MARKETING" }) : Response.json({}));
    const card = () => ({ headerType: "image", mediaHandle: "4::card", mediaFileName: "c.jpg", mediaPreview: "", body: "", bodySamples: [], buttons: [{ type: "url", text: "Shop", url: "https://shop.example/{{1}}", urlSample: "plant-1" }] });
    const f = typed("carousel", { name: "range_cards", body: "Rare plants are back in stock, take a look at our new range today.", carousel: { cards: [card(), card()] } });
    const r = await tplActions.saveTemplateAction({ connectionId: CONN, form: f, submit: true });
    assert.equal(r.success, true, JSON.stringify(r));
    await approve(r.templateId);
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const mapping: any = {
      card_0_media: { type: "text", value: "https://shop.example/0.jpg" }, card_0_u0: { type: "text", value: "plant one" },
      card_1_media: { type: "text", value: "https://shop.example/1.jpg" }, card_1_u0: { type: "text", value: "plant-two" },
    };
    const bad = await campaignActions.createCampaignAction({ name: "Range", templateId: r.templateId, tags: ["offer-test"], mapping: { ...mapping, card_0_media: { type: "text", value: "http://insecure" } }, schedule: { mode: "now" } });
    assert.match(bad.error, /https/);
    const ok = await campaignActions.createCampaignAction({ name: "Range", templateId: r.templateId, tags: ["offer-test"], mapping, schedule: { mode: "now" } });
    assert.equal(ok.success, true, JSON.stringify(ok));
    calls.length = 0;
    await pendingAfter.splice(0).reduce((p, fn) => p.then(() => fn()), Promise.resolve());
    const car = sends().find((x) => x.body.to === "97461000001")!.body.template.components.find((c: any) => c.type === "carousel");
    assert.equal(car.cards.length, 2);
    assert.equal(car.cards[1].card_index, 1);
    assert.equal(car.cards[0].components[0].parameters[0].image.link, "https://shop.example/0.jpg");
    assert.equal(car.cards[0].components[1].parameters[0].text, "plant%20one");
  });
  await check("authentication templates are saved with Meta's OTP button and refused by campaigns", async () => {
    graph = (c) => (c.method === "POST" && c.url.endsWith("/999/message_templates") ? Response.json({ id: "otp-1", status: "PENDING", category: "AUTHENTICATION" }) : Response.json({}));
    calls.length = 0;
    const r = await tplActions.saveTemplateAction({ connectionId: CONN, form: typed("auth", { name: "login_code" }), submit: true });
    assert.equal(r.success, true, JSON.stringify(r));
    const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/999/message_templates"))!;
    assert.equal(post.body.category, "AUTHENTICATION");
    assert.deepEqual(post.body.components[2].buttons[0], { type: "OTP", otp_type: "COPY_CODE", text: "Copy code" });
    assert.equal((await one(sql`select category from wa_templates where id = ${r.templateId}`)).category, "AUTHENTICATION");
    await approve(r.templateId);
    const camp = await campaignActions.createCampaignAction({ name: "OTP", templateId: r.templateId, tags: ["offer-test"], mapping: {}, schedule: { mode: "now" } });
    assert.match(camp.error, /OTP/);
  });
  await check("the name check, favourites and the location header work against the real database", async () => {
    const free = await tplActions.checkTemplateNameAction({ name: "brand_new_name", language: "en", connectionId: CONN });
    assert.equal(free.available, true);
    const taken = await tplActions.checkTemplateNameAction({ name: "offer_week", language: "en", connectionId: CONN });
    assert.equal(taken.available, false);
    const same = await tplActions.checkTemplateNameAction({ name: "offer_week", language: "en", connectionId: CONN, templateId: LTO_ID });
    assert.equal(same.available, true);
    assert.equal((await tplActions.toggleFavoriteTemplateAction(LTO_ID, true)).success, true);
    assert.equal((await one(sql`select is_favorite from wa_templates where id = ${LTO_ID}`)).is_favorite, true);
    graph = (c) => (c.method === "POST" && c.url.endsWith("/999/message_templates") ? Response.json({ id: "loc-1", status: "PENDING", category: "MARKETING" }) : Response.json({}));
    calls.length = 0;
    const f = typed("custom", { name: "opening_day", header: { type: "location", text: "", textSample: "", mediaHandle: "", mediaFileName: "", mediaPreview: "" }, body: "Visit us on opening day for a special welcome gift for you." });
    const r = await tplActions.saveTemplateAction({ connectionId: CONN, form: f, submit: true });
    assert.equal(r.success, true, JSON.stringify(r));
    const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/999/message_templates"))!;
    assert.deepEqual(post.body.components[0], { type: "HEADER", format: "LOCATION" });
  });

  console.log("\nglobal: library, starters in every language");
  const libActions = R("lib/whatsapp-campaigns/library-actions.ts");
  const starters = R("lib/whatsapp-campaigns/starters.ts");
  const libTpl = { name: "delivery_update_1", language: "en_US", category: "UTILITY", topic: "ORDER_MANAGEMENT", usecase: "DELIVERY_UPDATE", industry: ["E_COMMERCE"], body: "Your order {{1}} is on its way.", body_params: ["12345"], body_param_types: ["TEXT"], buttons: [{ type: "URL", text: "Track order", url: "https://example.com/{{1}}" }], id: "L1" };
  const libFlow = { ...libTpl, name: "feedback_flow", buttons: [{ type: "FLOW", text: "Open" }] };
  await check("library search sends Meta's filters and returns normalised utility templates", async () => {
    graph = (c) => (c.method === "GET" && c.url.includes("/message_template_library") ? Response.json({ data: [libTpl, libFlow] }) : Response.json({}));
    calls.length = 0;
    const r = await libActions.searchLibraryAction({ search: "order", topic: "ORDER_MANAGEMENT", language: "en_US", usecase: "" });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.templates.length, 2);
    assert.equal(calls[0].url, "https://graph.facebook.com/v21.0/message_template_library?search=order&topic=ORDER_MANAGEMENT&language=en_US");
    assert.equal(r.templates[0].buttons[0].type, "URL");
    graph = () => Response.json({ error: { message: "Unknown path", code: 100 } }, { status: 404 });
    assert.match((await libActions.searchLibraryAction({})).error, /library didn't answer/);
    graph = () => Response.json({ error: { message: "Invalid OAuth access token", code: 190 } }, { status: 401 });
    assert.match((await libActions.searchLibraryAction({})).error, /expired/);
  });
  await check("create from the library: exact Meta request, template read back and stored with its real status", async () => {
    const lib = (await libActions.searchLibraryAction({})) && { name: "delivery_update_1", language: "en_US", category: "UTILITY", topic: "ORDER_MANAGEMENT", usecase: "DELIVERY_UPDATE", industry: [], header: "", body: "Your order {{1}} is on its way.", bodyParams: ["12345"], buttons: [{ type: "URL", text: "Track order", url: "https://example.com/{{1}}", phoneNumber: "" }] };
    graph = (c) => {
      if (c.method === "POST" && c.url.endsWith("/999/message_templates")) return Response.json({ id: "lib-1", status: "APPROVED", category: "UTILITY" });
      if (c.method === "GET" && c.url.includes("/lib-1")) return Response.json({ id: "lib-1", name: "my_delivery", status: "APPROVED", category: "UTILITY", language: "en_US", components: [{ type: "BODY", text: "Your order {{1}} is on its way.", example: { body_text: [["12345"]] } }] });
      return Response.json({});
    };
    calls.length = 0;
    const r = await libActions.createFromLibraryAction({ library: lib, name: "my_delivery", inputs: { urls: { 0: "https://shop.example/track" }, phones: {} } });
    assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.status, "APPROVED");
    const post = calls.find((c) => c.method === "POST")!;
    assert.deepEqual(post.body, { name: "my_delivery", category: "UTILITY", language: "en_US", library_template_name: "delivery_update_1",
      library_template_button_inputs: [{ type: "URL", url: { base_url: "https://shop.example/track/{{1}}", url_suffix_example: "https://shop.example/track/order_update" } }] });
    const row = await one(sql`select status, category, meta_template_id, components, created_by from wa_templates where name = 'my_delivery'`);
    assert.equal(row.status, "APPROVED");
    assert.equal(row.category, "UTILITY");
    assert.equal(row.meta_template_id, "lib-1");
    assert.equal(row.components[0].type, "BODY");
    // guards
    assert.match((await libActions.createFromLibraryAction({ library: lib, name: "my_delivery", inputs: { urls: { 0: "https://shop.example/x" }, phones: {} } })).error, /already have a template/);
    calls.length = 0;
    assert.match((await libActions.createFromLibraryAction({ library: lib, name: "other_name", inputs: { urls: { 0: "shop.example" }, phones: {} } })).error, /https/);
    assert.match((await libActions.createFromLibraryAction({ library: lib, name: "Bad Name", inputs: { urls: {}, phones: {} } })).error, /lowercase/);
    assert.match((await libActions.createFromLibraryAction({ library: { ...lib, category: "MARKETING" }, name: "mkt_try", inputs: { urls: {}, phones: {} } })).error, /utility/i);
    assert.match((await libActions.createFromLibraryAction({ library: { ...lib, buttons: [{ type: "FLOW", text: "Open", url: "", phoneNumber: "" }] }, name: "flow_try", inputs: { urls: {}, phones: {} } })).error, /isn't supported/);
    assert.equal(calls.length, 0, "nothing reached Meta");
    graph = () => Response.json({ error: { message: "x", code: 100, error_subcode: 2388024 } }, { status: 400 });
    assert.match((await libActions.createFromLibraryAction({ library: lib, name: "dup_try", inputs: { urls: { 0: "https://shop.example/x" }, phones: {} } })).error, /already have a template/);
  });
  await check("every starter, in every language it is written in, is accepted by the real submit path and sent to Meta in the right language", async () => {
    let n = 0;
    graph = (c) => (c.method === "POST" && c.url.endsWith("/999/message_templates") ? Response.json({ id: `st-${++n}`, status: "PENDING", category: "MARKETING" }) : Response.json({}));
    calls.length = 0;
    let expected = 0;
    for (const st of starters.STARTERS) {
      for (const l of starters.starterLanguages(st)) {
        const form = starters.starterForm(st.id, l.code);
        const r = await tplActions.saveTemplateAction({ connectionId: CONN, form, submit: true });
        if (st.carousel) {
          // Carousel cards need the person's own pictures, so a starter is refused until they upload them.
          assert.match(String(r.error), /upload an example (image|video)/, `${st.id}/${l.code}: ${JSON.stringify(r)}`);
          continue;
        }
        expected++;
        assert.equal(r.success, true, `${st.id}/${l.code}: ${JSON.stringify(r)}`);
      }
    }
    const posts = calls.filter((c) => c.method === "POST");
    assert.equal(posts.length, expected);
    assert.ok(expected >= 30 + 4 * 12 - 4, `expected a full gallery, got ${expected}`);
    assert.deepEqual([...new Set(posts.map((p) => p.body.language))].sort(), starters.STARTER_LANGUAGES.map((l: any) => l.code).sort());
    assert.ok(posts.every((p) => p.body.category === "MARKETING" && p.body.components.some((c: any) => c.type === "BODY" && c.example.body_text[0].length > 0)));
    assert.ok(posts.some((p) => p.body.components.some((c: any) => c.type === "LIMITED_TIME_OFFER")), "the flash-sale starter is a limited-time offer");
    assert.equal((await one(sql`select count(*)::int n from wa_templates where name like 'seasonal_offer_%' and status = 'PENDING'`)).n, 10);
  });
  await check("templates in other languages are saved, listed and read back (Arabic RTL, Hindi, Japanese code)", async () => {
    const f = starters.starterForm("new_arrivals", "ar");
    const row = await one(sql`select language, form from wa_templates where name = 'new_arrivals_ar'`);
    assert.equal(row.language, "ar");
    assert.equal(row.form.body, f.body);
    const jp = await tplActions.saveTemplateAction({ connectionId: CONN, form: { ...f, name: "tokyo_promo", language: "ja", body: "{{1}}様、今週限定で{{2}}を割引中です。ぜひお越しください。", bodySamples: ["Sara", "20%"], footer: "" }, submit: false });
    assert.equal(jp.success, true, JSON.stringify(jp));
    assert.equal((await one(sql`select language from wa_templates where name = 'tokyo_promo'`)).language, "ja");
  });

  console.log("\nflows (forms): build -> Meta -> template -> send with a token -> answers in the campaign report");
  const flowActions = R("lib/whatsapp-campaigns/flow-actions.ts");
  const flowSchema = R("lib/whatsapp-campaigns/flow-schema.ts");
  const reportQ = R("lib/whatsapp-campaigns/report-queries.ts");
  const flowForm = (over: any = {}) => ({
    ...flowSchema.emptyFlowForm(),
    name: "Class sign-up",
    heading: "Join our studio",
    fields: [
      { ...flowSchema.emptyField("text"), label: "Full name" },
      { ...flowSchema.emptyField("email"), label: "Email" },
      { ...flowSchema.emptyField("dropdown"), label: "Class", options: ["Yoga", "Pilates"] },
      { ...flowSchema.emptyField("checkbox"), label: "Days", options: ["Mon", "Tue"], required: false },
    ],
    ...over,
  });
  let flowRowId = "";
  let metaFlowId = "";
  await check("saving a form sends Meta a DRAFT Flow with the generated Flow JSON (string) and keeps our own copy", async () => {
    calls.length = 0;
    graph = (c) => {
      if (c.method === "POST" && c.url.endsWith("/999/flows")) return Response.json({ id: "7001", success: true, validation_errors: [] });
      if (c.method === "GET" && c.url.includes("/7001")) return Response.json({ id: "7001", status: "DRAFT", preview: { preview_url: "https://prev.example/7001", expires_at: "2099-01-01T00:00:00+0000" } });
      return Response.json({});
    };
    const r = await flowActions.saveFlowAction({ connectionId: CONN, form: flowForm() });
    assert.equal(r.success, true, JSON.stringify(r));
    flowRowId = r.flowId;
    const create = calls.find((c) => c.method === "POST" && c.url.endsWith("/999/flows"))!;
    assert.equal(create.body.name, "Class sign-up");
    assert.deepEqual(create.body.categories, ["LEAD_GENERATION"]);
    assert.equal(create.body.publish, undefined, "a save never publishes");
    assert.equal(typeof create.body.flow_json, "string");
    const j = JSON.parse(create.body.flow_json);
    assert.equal(j.screens[0].terminal, true);
    assert.equal(j.screens[0].layout.children.at(-1).children.at(-1)["on-click-action"].name, "complete");
    const row = await one(sql`select status, meta_flow_id, preview_url, form->>'name' n from wa_flows where id = ${flowRowId}`);
    assert.deepEqual([row.status, row.meta_flow_id, row.preview_url, row.n], ["DRAFT", "7001", "https://prev.example/7001", "Class sign-up"]);
    metaFlowId = row.meta_flow_id;
  });
  await check("a bad form is stopped before Meta is called; Meta's own validation errors are kept and block publishing", async () => {
    calls.length = 0;
    const bad = await flowActions.saveFlowAction({ connectionId: CONN, form: flowForm({ fields: [] }) });
    assert.match(bad.error, /at least one question/);
    assert.equal(calls.length, 0);
    graph = (c) => {
      if (c.url.endsWith("/7001/assets")) return Response.json({ success: true, validation_errors: [{ error: "INVALID_PROPERTY_VALUE", message: "Invalid value", pointers: [{ path: "screens[0].title" }] }] });
      if (c.method === "GET") return Response.json({ id: "7001", status: "DRAFT", validation_errors: [{ error: "X", message: "Invalid value", pointers: [{ path: "screens[0].title" }] }] });
      return Response.json({});
    };
    const r = await flowActions.saveFlowAction({ flowId: flowRowId, form: flowForm({ title: "Your details" }) });
    assert.equal(r.success, true);
    assert.deepEqual(r.problems, ["Invalid value (screens[0].title)"]);
    const pub = await flowActions.publishFlowAction(flowRowId);
    assert.match(pub.error, /Meta found a problem/);
    assert.equal(calls.some((c) => c.url.endsWith("/7001/publish")), false, "never published with problems");
  });
  await check("publishing a clean draft publishes it at Meta; a published form can't be edited or deleted, only retired", async () => {
    let published = false;
    graph = (c) => {
      if (c.url.endsWith("/7001/assets")) return Response.json({ success: true, validation_errors: [] });
      if (c.url.endsWith("/7001/publish")) { published = true; return Response.json({ success: true }); }
      if (c.method === "GET" && c.url.includes("/7001")) return Response.json({ id: "7001", status: published ? "PUBLISHED" : "DRAFT", validation_errors: [] });
      if (c.method === "POST" && c.url.endsWith("/7001/deprecate")) return Response.json({ success: true });
      return Response.json({});
    };
    await flowActions.saveFlowAction({ flowId: flowRowId, form: flowForm() }); // clears the stored problem
    const pub = await flowActions.publishFlowAction(flowRowId);
    assert.equal(pub.success, true, JSON.stringify(pub));
    assert.equal((await one(sql`select status from wa_flows where id = ${flowRowId}`)).status, "PUBLISHED");
    assert.match((await flowActions.saveFlowAction({ flowId: flowRowId, form: flowForm() })).error, /can't be changed/);
    const rm = await flowActions.removeFlowAction(flowRowId);
    assert.equal(rm.retired, true);
    assert.equal((await one(sql`select status from wa_flows where id = ${flowRowId}`)).status, "DEPRECATED");
    assert.ok(calls.some((c) => c.method === "POST" && c.url.endsWith("/7001/deprecate")));
    await q(sql`update wa_flows set status = 'PUBLISHED' where id = ${flowRowId}`); // back to published for the next checks
  });
  await check("the form picker lists our published forms plus those made in Meta; Meta being down still lists ours", async () => {
    graph = (c) => (c.method === "GET" && c.url.includes("/999/flows") ? Response.json({ data: [{ id: "7001", name: "Class sign-up", status: "PUBLISHED" }, { id: "8002", name: "Made in Meta", status: "PUBLISHED" }, { id: "8003", name: "Draft in Meta", status: "DRAFT" }] }) : Response.json({}));
    const r = await flowActions.listAvailableFlowsAction(CONN);
    assert.deepEqual(r.flows.map((f: any) => [f.metaId, f.mine]), [["7001", true], ["8002", false]]);
    graph = () => "throw";
    const down = await flowActions.listAvailableFlowsAction(CONN);
    assert.deepEqual(down.flows.map((f: any) => f.metaId), ["7001"]);
    assert.match(down.note, /Couldn't/);
  });

  // A template that opens the form (the payload Meta documents for Flows templates), approved.
  const flowComponents = [
    { type: "BODY", text: "Reserve your spot in 30 seconds." },
    { type: "BUTTONS", buttons: [{ type: "FLOW", text: "Open form", flow_id: "7001", flow_action: "navigate", navigate_screen: "FORM" }] },
  ];
  const [flowTpl] = await q(sql`insert into wa_templates (team_id, connection_id, name, language, category, status, meta_template_id, components)
    values (${TEAM_A}, ${CONN}, 'class_signup_t', 'en', 'MARKETING', 'APPROVED', '556', ${JSON.stringify(flowComponents)}::jsonb) returning id`);
  await check("a Flows template is no longer refused: the campaign sends the documented flow button with the recipient's id as token", async () => {
    const tplSummary = require(`${ROOT}/lib/whatsapp-campaigns/template-schema.ts`).summarizeComponents(flowComponents);
    assert.equal(tplSummary.unsupportedReason, null);
    await q(sql`delete from contacts where team_id = ${TEAM_A}`);
    await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'Emma', '+97455300001', 'opted_in'), (${TEAM_A}, 'Omar', '+97455300002', 'opted_in')`);
    calls.length = 0;
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const r = await campaignActions.createCampaignAction({ name: "Form campaign", templateId: flowTpl.id, tags: [], mapping: {}, schedule: { mode: "now" } });
    assert.equal(r.success, true, JSON.stringify(r));
    await sender.processCampaigns();
    const sent = sends().filter((c) => ["97455300001", "97455300002"].includes(c.body?.to));
    assert.equal(sent.length, 2);
    for (const s of sent) {
      const btn = s.body.template.components.find((c: any) => c.type === "button");
      assert.equal(btn.sub_type, "flow");
      assert.equal(btn.index, "0");
      const token = btn.parameters[0].action.flow_token;
      const rec = await one(sql`select id from campaign_recipients where to_address = ${s.body.to} and campaign_id = ${r.campaignId}`);
      assert.equal(token, rec.id, "flow_token is the recipient id");
    }
  });
  let formCampaign = "";
  await check("a submitted form is stored against the right recipient and campaign, once, with the answers", async () => {
    formCampaign = (await one(sql`select id from campaigns where name = 'Form campaign'`)).id;
    const rec = await one(sql`select r.id, r.wa_message_id, r.to_address from campaign_recipients r where r.campaign_id = ${formCampaign} and r.to_address = '97455300001'`);
    const msg = (token: string | null, id = "wamid.FLOWREPLY1") => ({
      id, from: "97455300001", type: "interactive", context: { id: rec.wa_message_id },
      interactive: { type: "nfm_reply", nfm_reply: { name: "flow", body: "Sent", response_json: JSON.stringify({ ...(token ? { flow_token: token } : {}), full_name: "Emma Johnson", email: "emma@example.com", class: "pilates", days: ["mon", "tue"] }) } },
    });
    const r1 = await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: msg(rec.id) });
    assert.equal(r1.detail, "form answers saved");
    // the same delivery again (Meta retries webhooks) stores nothing new
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: msg(rec.id) });
    const rows = await q(sql`select recipient_id, campaign_id, flow_id, from_address, answers from wa_flow_responses where team_id = ${TEAM_A}`);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].recipient_id, rec.id);
    assert.equal(rows[0].campaign_id, formCampaign);
    assert.equal(rows[0].flow_id, flowRowId, "linked to the form we built");
    assert.equal(rows[0].answers.full_name, "Emma Johnson");
    assert.equal(rows[0].answers.flow_token, undefined, "the token is not stored as an answer");
    assert.deepEqual(rows[0].answers.days, ["mon", "tue"]);
    assert.equal((await one(sql`select stats->>'formAnswers' n from campaigns where id = ${formCampaign}`)).n, "1");
  });
  await check("without a usable token the answer is matched to the latest message the customer got; junk and empty submissions are ignored", async () => {
    const rec = await one(sql`select wa_message_id from campaign_recipients where campaign_id = ${formCampaign} and to_address = '97455300002'`);
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { id: "wamid.FLOWREPLY2", from: "97455300002", type: "interactive", context: { id: rec.wa_message_id }, interactive: { type: "nfm_reply", nfm_reply: { response_json: JSON.stringify({ full_name: "Omar Ali", email: "omar@example.com" }) } } } });
    const o = await one(sql`select recipient_id, campaign_id from wa_flow_responses where from_address = '97455300002'`);
    assert.equal(o.campaign_id, formCampaign);
    assert.ok(o.recipient_id);
    const before = (await one(sql`select count(*)::int n from wa_flow_responses`)).n;
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { id: "wamid.FLOWREPLY3", from: "97455300002", type: "interactive", interactive: { type: "nfm_reply", nfm_reply: { response_json: "not json" } } } });
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { id: "wamid.FLOWREPLY4", from: "97455300002", type: "interactive", interactive: { type: "nfm_reply", nfm_reply: { response_json: "{}" } } } });
    assert.equal((await one(sql`select count(*)::int n from wa_flow_responses`)).n, before);
  });
  await check("the campaign report shows the answers with the questions as columns and option titles, and can filter and export them", async () => {
    const rep = await reportQ.getCampaignReport(TEAM_A, formCampaign, {});
    assert.ok(rep.flow, "a Flows campaign has a form section");
    assert.equal(rep.flow.submitted, 2);
    assert.equal(rep.flow.flowName, "Class sign-up");
    assert.deepEqual(rep.flow.columns.map((c: any) => c.label), ["Full name", "Email", "Class", "Days"]);
    const emma = rep.flow.responses.find((r: any) => r.phone === "97455300001");
    assert.equal(emma.name, "Emma");
    assert.deepEqual([emma.answers.full_name, emma.answers.class, emma.answers.days], ["Emma Johnson", "Pilates", "Mon, Tue"]);
    assert.equal(rep.recipients.filter((r: any) => r.submittedAt).length, 2);
    const only = await reportQ.getCampaignReport(TEAM_A, formCampaign, { status: "submitted" });
    assert.equal(only.recipientTotal, 2);
    const csv = await campaignActions.exportFlowAnswersCsvAction(formCampaign);
    assert.equal(csv.success, true, JSON.stringify(csv));
    assert.match(csv.csv.split("\n")[0], /name,phone,submitted_at,Full name,Email,Class,Days/);
    assert.match(csv.csv, /Emma Johnson/);
    assert.match(csv.csv, /Pilates/);
    // a campaign whose template has no form has no form section
    const plain = await one(sql`select id from campaigns where team_id = ${TEAM_A} and wa_template_id = ${TPL} limit 1`);
    if (plain) assert.equal((await reportQ.getCampaignReport(TEAM_A, plain.id, {})).flow, null);
  });
  await check("another business never sees these answers", async () => {
    assert.equal(await reportQ.getCampaignReport(TEAM_B, formCampaign, {}), null);
    const csv = await campaignActions.exportFlowAnswersCsvAction(crypto.randomUUID());
    assert.match(csv.error, /wasn't found/);
  });

  console.log("\nreport: everything a customer does with a message");
  await check("replies, button taps and unsubscribes are kept with their text and shown per customer; the same webhook twice is one event", async () => {
    const rec1 = await one(sql`select wa_message_id from campaign_recipients where campaign_id = ${formCampaign} and to_address = '97455300001'`);
    const rec2 = await one(sql`select wa_message_id from campaign_recipients where campaign_id = ${formCampaign} and to_address = '97455300002'`);
    const text = (id: string, from: string, body: string, ctx: string) => ({ id, from, type: "text", text: { body }, context: { id: ctx } });
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: text("wamid.R1", "97455300001", "What time do you open?", rec1.wa_message_id) });
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: text("wamid.R1", "97455300001", "What time do you open?", rec1.wa_message_id) });
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { id: "wamid.B1", from: "97455300001", type: "button", button: { text: "More info", payload: "more" }, context: { id: rec1.wa_message_id } } });
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: text("wamid.S1", "97455300002", "STOP", rec2.wa_message_id) });

    const rep = await reportQ.getCampaignReport(TEAM_A, formCampaign, {});
    const emma = rep.recipients.find((r: any) => r.phone === "97455300001");
    const omar = rep.recipients.find((r: any) => r.phone === "97455300002");
    const kinds = (r: any) => r.events.map((e: any) => `${e.kind}:${e.detail ?? ""}`);
    assert.deepEqual(kinds(emma).filter((k: string) => k.startsWith("reply") || k.startsWith("button")), ["reply:What time do you open?", "button:More info"], "the repeat delivery did not duplicate the reply");
    assert.ok(kinds(emma).includes("form:Filled in and sent the form"));
    assert.deepEqual(kinds(omar).filter((k: string) => k.startsWith("opted_out")), ["opted_out:STOP"]);
    assert.ok(omar.optedOutAt, "the customer shows as unsubscribed");
    assert.equal(emma.email, null);
    assert.ok(Array.isArray(emma.tags));
    assert.equal(rep.counts.optedOut, 1);
    // another team's events never leak
    assert.equal((await reportQ.getCampaignReport(TEAM_B, formCampaign, {})), null);
  });
  await check("a click on a tracked link is kept with the link that was opened", async () => {
    const rec = await one(sql`select id from campaign_recipients where campaign_id = ${formCampaign} and to_address = '97455300001'`);
    const recipientEvents = R("lib/whatsapp-campaigns/recipient-events.ts");
    await recipientEvents.recordRecipientEvent({ teamId: TEAM_A, campaignId: formCampaign, recipientId: rec.id, kind: "link", detail: "https://shop.example/offer" });
    const rep = await reportQ.getCampaignReport(TEAM_A, formCampaign, {});
    const emma = rep.recipients.find((r: any) => r.phone === "97455300001");
    assert.ok(emma.events.some((e: any) => e.kind === "link" && e.detail === "https://shop.example/offer"));
  });
  await check("'not delivered' lists rejected, unconfirmed and sent-but-not-delivered customers, each with the reason", async () => {
    const rep = await reportQ.getCampaignReport(TEAM_A, RF, { status: "notdelivered" });
    const statuses = rep.recipients.map((r: any) => r.status);
    assert.ok(statuses.includes("failed") && statuses.includes("unknown") && statuses.includes("sent"));
    assert.ok(!statuses.includes("delivered") && !statuses.includes("read"));
    const failed = rep.recipients.find((r: any) => r.status === "failed" && r.error);
    assert.ok(failed.error.length > 0, "a rejected customer carries the reason");
    const rejectedOnly = await reportQ.getCampaignReport(TEAM_A, RF, { status: "failed" });
    assert.ok(rejectedOnly.recipients.every((r: any) => r.status === "failed"));
  });
  await check("the report CSV carries customer details, replies, buttons, links, unsubscribes and form answers", async () => {
    const r = await campaignActions.exportCampaignCsvAction(formCampaign);
    assert.equal(r.success, true, JSON.stringify(r));
    assert.ok(r.csv.includes("What time do you open?"), "reply text");
    assert.ok(r.csv.includes("More info"), "button tapped");
    assert.ok(r.csv.includes("https://shop.example/offer"), "link opened");
    assert.ok(/STOP/.test(r.csv) && /unsubscribed_at/.test(r.csv), "unsubscribe");
    assert.ok(r.csv.includes("Emma"), "customer name");
  });

  console.log("\ncatalog and multi-product: products from Meta, sends, customer carts");
  const catalogActions = R("lib/whatsapp-campaigns/catalog-actions.ts");
  await check("the catalog status and product list come from Meta; a failure is explained and never breaks the page", async () => {
    graph = (c) => {
      if (c.url.includes("/999/product_catalogs")) return Response.json({ data: [{ id: "9001", name: "Burger House catalog" }] });
      if (c.url.includes("/111/whatsapp_commerce_settings")) return Response.json({ data: [{ is_cart_enabled: true, is_catalog_visible: false, id: "1" }] });
      if (c.url.includes("/9001/products")) return Response.json({ data: [{ retailer_id: "b1", name: "Burger", price: "QAR 13.50", image_url: "https://i.example/b1.jpg", availability: "in stock" }, { name: "no id" }] });
      return Response.json({});
    };
    const st = await catalogActions.getCatalogStatusAction(CONN);
    assert.equal(st.success, true, JSON.stringify(st));
    assert.deepEqual(st.catalogs, [{ id: "9001", name: "Burger House catalog" }]);
    assert.equal(st.catalogVisible, false);
    assert.match(st.note, /isn't visible/);
    const list = await catalogActions.listCatalogProductsAction({ connectionId: CONN });
    assert.equal(list.success, true, JSON.stringify(list));
    assert.deepEqual(list.products.map((p: any) => [p.retailerId, p.name, p.price]), [["b1", "Burger", "QAR 13.50"]], "items without an id are dropped");
    graph = () => metaError(403, 200, "Permissions error");
    const down = await catalogActions.listCatalogProductsAction({ connectionId: CONN });
    assert.match(down.error, /by hand/);
    const st2 = await catalogActions.getCatalogStatusAction(CONN);
    assert.equal(st2.success, true);
    assert.match(st2.note, /enter products by their ID/);
    graph = (c) => (c.url.includes("product_catalogs") ? Response.json({ data: [] }) : Response.json({}));
    assert.match((await catalogActions.listCatalogProductsAction({ connectionId: CONN })).error, /No product catalog/);
  });

  const catComponents = [
    { type: "BODY", text: "Browse our menu right here in WhatsApp." },
    { type: "BUTTONS", buttons: [{ type: "CATALOG", text: "View catalog" }] },
  ];
  const mpmComponents = [
    { type: "HEADER", format: "TEXT", text: "Today's menu" },
    { type: "BODY", text: "Pick your favourites in one tap." },
    { type: "BUTTONS", buttons: [{ type: "MPM", text: "View items" }] },
  ];
  const [catTpl] = await q(sql`insert into wa_templates (team_id, connection_id, name, language, category, status, meta_template_id, components) values (${TEAM_A}, ${CONN}, 'menu_catalog', 'en', 'MARKETING', 'APPROVED', '701', ${JSON.stringify(catComponents)}::jsonb) returning id`);
  const [mpmTpl] = await q(sql`insert into wa_templates (team_id, connection_id, name, language, category, status, meta_template_id, components) values (${TEAM_A}, ${CONN}, 'menu_items', 'en', 'MARKETING', 'APPROVED', '702', ${JSON.stringify(mpmComponents)}::jsonb) returning id`);
  let catCampaign = "";
  let mpmCampaign = "";
  await check("a campaign sends a catalog template with the chosen thumbnail product; without one it is refused before anything is sent", async () => {
    await q(sql`delete from contacts where team_id = ${TEAM_A}`);
    await q(sql`insert into contacts (team_id, name, phone, wa_opt_in_status) values (${TEAM_A}, 'Lina', '+97455400001', 'opted_in')`);
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const none = await campaignActions.createCampaignAction({ name: "Catalog no product", templateId: catTpl.id, tags: [], mapping: {}, schedule: { mode: "now" } });
    assert.match(none.error, /Thumbnail product/);
    const bad = await campaignActions.createCampaignAction({ name: "Catalog bad", templateId: catTpl.id, tags: [], mapping: { thumb: { type: "text", value: "has space" } }, schedule: { mode: "now" } });
    assert.match(bad.error, /thumbnail/i);
    calls.length = 0;
    const r = await campaignActions.createCampaignAction({ name: "Catalog campaign", templateId: catTpl.id, tags: [], mapping: { thumb: { type: "text", value: "b1" } }, schedule: { mode: "now" } });
    assert.equal(r.success, true, JSON.stringify(r));
    catCampaign = r.campaignId;
    await sender.processCampaigns();
    const sent = sends().filter((c) => c.body?.to === "97455400001");
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].body.template.components, [{ type: "button", sub_type: "CATALOG", index: 0, parameters: [{ type: "action", action: { thumbnail_product_retailer_id: "b1" } }] }]);
  });
  await check("a campaign sends a multi-product template with its sections; bad sections are refused with the reason", async () => {
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const sections = (v: unknown) => ({ thumb: { type: "text" as const, value: "b1" }, sections: { type: "text" as const, value: JSON.stringify(v) } });
    const tooMany = await campaignActions.createCampaignAction({ name: "MPM many", templateId: mpmTpl.id, tags: [], mapping: sections([{ title: "A", productIds: Array.from({ length: 31 }, (_, i) => `p${i}`) }]), schedule: { mode: "now" } });
    assert.match(tooMany.error, /At most 30 products/);
    const noTitle = await campaignActions.createCampaignAction({ name: "MPM title", templateId: mpmTpl.id, tags: [], mapping: sections([{ title: "", productIds: ["b1"] }]), schedule: { mode: "now" } });
    assert.match(noTitle.error, /title/);
    calls.length = 0;
    const r = await campaignActions.createCampaignAction({ name: "MPM campaign", templateId: mpmTpl.id, tags: [], mapping: sections([{ title: "Burgers", productIds: ["b1", "b2"] }, { title: "Rolls", productIds: ["r1"] }]), schedule: { mode: "now" } });
    assert.equal(r.success, true, JSON.stringify(r));
    mpmCampaign = r.campaignId;
    await sender.processCampaigns();
    const sent = sends().filter((c) => c.body?.to === "97455400001");
    assert.equal(sent.length, 1);
    const btn = sent[0].body.template.components.find((c: any) => c.type === "button");
    assert.equal(btn.sub_type, "mpm");
    assert.deepEqual(btn.parameters[0].action.sections, [
      { title: "Burgers", product_items: [{ product_retailer_id: "b1" }, { product_retailer_id: "b2" }] },
      { title: "Rolls", product_items: [{ product_retailer_id: "r1" }] },
    ]);
    assert.equal(btn.parameters[0].action.thumbnail_product_retailer_id, "b1");
  });
  await check("a customer's cart is kept with the campaign message: items, quantities and total, in the report and the CSV", async () => {
    const rec = await one(sql`select wa_message_id from campaign_recipients where campaign_id = ${catCampaign}`);
    const cart = { id: "wamid.ORDER1", from: "97455400001", type: "order", context: { id: rec.wa_message_id }, order: { catalog_id: "9001", text: "no onions please", product_items: [{ product_retailer_id: "b1", quantity: 2, item_price: 13.5, currency: "QAR" }, { product_retailer_id: "fries", quantity: 1, item_price: 6, currency: "QAR" }] } };
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: cart });
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: cart }); // webhook redelivery
    const rep = await reportQ.getCampaignReport(TEAM_A, catCampaign, {});
    const lina = rep.recipients[0];
    const orders = lina.events.filter((e: any) => e.kind === "order");
    assert.equal(orders.length, 1, "the same cart twice is one event");
    assert.match(orders[0].detail, /2 items: b1 ×2, fries ×1 · total QAR 33\.00 · note “no onions please”/);
    assert.ok(lina.repliedAt, "a cart counts as a reply");
    const csv = await campaignActions.exportCampaignCsvAction(catCampaign);
    assert.ok(csv.csv.includes("b1 ×2"), "the cart is in the file");
  });
  await check("automations still refuse catalog and multi-product templates (products are chosen per send)", async () => {
    const autoActions = R("lib/whatsapp-campaigns/automation-actions.ts");
    for (const t of [catTpl.id, mpmTpl.id]) {
      const r = await autoActions.saveReminderAction({ name: "Menu reminder", config: { templateId: t, mapping: { thumb: { type: "text", value: "b1" } }, tags: [], dateField: "birthday", dateFormat: "DMY", repeat: "yearly", daysBefore: 0, sendTime: "09:00", timezone: "UTC" }, activate: true });
      assert.match(r.error, /catalog and multi-product templates need products/);
    }
  });

  console.log("\nowner alerts");
  const OWNER = "97455123456";
  const [atpl] = await q(sql`insert into wa_templates (team_id, connection_id, name, language, category, status, meta_template_id, components)
    values (${TEAM_A}, ${CONN}, 'alert_tpl', 'en', 'MARKETING', 'APPROVED', '7777', ${JSON.stringify(components)}::jsonb) returning id`);
  const ATPL = atpl.id as string;
  const alertsMod = R("lib/whatsapp-campaigns/alerts.ts");
  const ownerSends = () => sends().filter((c) => c.body?.to === OWNER);
  await check("alerts are off by default: a template review sends the owner nothing", async () => {
    graph = () => okSend();
    await q(sql`update wa_templates set status = 'PENDING' where id = ${ATPL}`);
    calls.length = 0;
    await events.handleWhatsAppEvent({ type: "template_status", wabaId: "999", value: { event: "APPROVED", message_template_id: "7777" } });
    assert.equal(ownerSends().length, 0);
  });
  await check("with template alerts on, approval and rejection are texted once each (a repeated webhook is not)", async () => {
    graph = () => okSend();
    await q(sql`insert into wa_alert_settings (team_id, recipient_phone, notify_templates, notify_campaigns) values (${TEAM_A}, ${OWNER}, true, true)`);
    await q(sql`update wa_templates set status = 'PENDING' where id = ${ATPL}`);
    calls.length = 0;
    await events.handleWhatsAppEvent({ type: "template_status", wabaId: "999", value: { event: "APPROVED", message_template_id: "7777" } });
    await events.handleWhatsAppEvent({ type: "template_status", wabaId: "999", value: { event: "APPROVED", message_template_id: "7777" } });
    assert.equal(ownerSends().length, 1, "second identical event is silent");
    assert.equal(ownerSends()[0].body.type, "text");
    assert.match(ownerSends()[0].body.text.body, /"alert_tpl" was approved/);
    calls.length = 0;
    await events.handleWhatsAppEvent({ type: "template_status", wabaId: "999", value: { event: "REJECTED", message_template_id: "7777", reason: "INCORRECT_CATEGORY" } });
    assert.equal(ownerSends().length, 1);
    assert.match(ownerSends()[0].body.text.body, /rejected.*category/i);
    await q(sql`update wa_templates set status = 'APPROVED', rejection_reason = null where id = ${ATPL}`);
  });
  await check("a finished campaign is announced to the owner; only the campaign that just finished", async () => {
    graph = () => okSend();
    const c = await newCampaign({ name: "alert-me", tpl: ATPL, conn: CONN });
    await addRecipients(c, ["97459000001", "97459000002"]);
    calls.length = 0;
    await sender.processCampaigns({ campaignId: c });
    const msgs = ownerSends().map((x) => x.body.text.body);
    assert.equal(msgs.length, 1);
    assert.match(msgs[0], /"alert-me" finished\. 2 of 2/);
    calls.length = 0;
    await sender.processCampaigns({ campaignId: c });
    assert.equal(ownerSends().length, 0, "not announced again");
  });
  await check("when the 24-hour window is closed the named template carries the alert; with no template the failure is reported, never thrown", async () => {
    graph = (call) => (call.body?.type === "text" ? metaError(400, 131047, "Re-engagement message: more than 24 hours have passed") : okSend());
    const [s] = await q(sql`select * from wa_alert_settings where team_id = ${TEAM_A}`);
    calls.length = 0;
    const none = await alertsMod.deliverAlertText(TEAM_A, "hello", { teamId: TEAM_A, recipientPhone: OWNER, notifyTemplates: true, notifyCampaigns: true, fallbackTemplate: null, fallbackLanguage: "en", updatedAt: new Date() });
    assert.equal(none.ok, false);
    await q(sql`update wa_alert_settings set fallback_template = 'owner_alert', fallback_language = 'en_US' where team_id = ${TEAM_A}`);
    const [s2] = await q(sql`select recipient_phone as "recipientPhone", fallback_template as "fallbackTemplate", fallback_language as "fallbackLanguage" from wa_alert_settings where team_id = ${TEAM_A}`);
    calls.length = 0;
    const r = await alertsMod.deliverAlertText(TEAM_A, "hello there", { ...s, ...s2 });
    assert.deepEqual([r.ok, r.via], [true, "template"]);
    const t = ownerSends().find((x) => x.body.type === "template");
    assert.equal(t.body.template.name, "owner_alert");
    assert.equal(t.body.template.language.code, "en_US");
    assert.equal(t.body.template.components[0].parameters[0].text, "hello there");
    graph = () => metaError(500, 1, "boom");
    await q(sql`update wa_templates set status = 'PENDING' where id = ${ATPL}`);
    const ok = await events.handleWhatsAppEvent({ type: "template_status", wabaId: "999", value: { event: "APPROVED", message_template_id: "7777" } });
    assert.equal(ok.handled, true, "a failed alert never breaks the webhook");
    graph = () => okSend();
  });

  console.log("\njourney builder: WhatsApp Flow, carousel and card positions");
  await check("a journey sends a Flow template; filling it in takes the 'if yes' path", async () => {
    graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_250" }) : okSend());
    const steps = [
      { id: "f", type: "send", templateId: flowTpl.id, mapping: {}, variant: "form" },
      { id: "w", type: "wait_for", condition: { kind: "form" }, hours: 24, yes: [{ id: "y", type: "tag", action: "add", tag: "filled" }], no: [] },
    ];
    const id = await mkj("Flow journey", { tag: "KF", steps, layout: { f: -40, gone: 5, w: 0 } });
    const saved = (await one(sql`select config from wa_automations where id = ${id}`)).config;
    assert.deepEqual(saved.layout, { f: -40 }, "positions kept for real, moved cards only");
    assert.equal(saved.steps[0].variant, "form");

    const c = await mkc("KF One", "+97498000100", { tags: ["KF"] });
    calls.length = 0;
    await automations.runAutomations(NOW);
    await sender.processCampaigns();
    const sent = sends().find((x) => x.body.to === "97498000100")!;
    const btn = sent.body.template.components.find((x: any) => x.type === "button");
    assert.equal(btn.sub_type, "flow");
    const rec = await one(sql`select r.id, r.wa_message_id, r.campaign_id from campaign_recipients r join campaigns k on k.id = r.campaign_id where k.automation_id = ${id} and r.contact_id = ${c}`);
    assert.equal(btn.parameters[0].action.flow_token, rec.id);

    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { id: "wamid.JFLOW1", from: "97498000100", type: "interactive", context: { id: rec.wa_message_id }, interactive: { type: "nfm_reply", nfm_reply: { name: "flow", body: "Sent", response_json: JSON.stringify({ flow_token: rec.id, full_name: "KF One" }) } } } });
    await automations.runAutomations(clock("2026-12-01T11:00:00Z"));
    assert.deepEqual((await one(sql`select tags from contacts where id = ${c}`)).tags.sort(), ["KF", "filled"]);
    assert.equal((await reportQ.getCampaignReport(TEAM_A, rec.campaign_id, {})).flow.submitted, 1, "the answers are in the message report");
  });
  await check("a journey sends a carousel card by card; a birthday reminder still refuses one", async () => {
    const car = await one(sql`select id from wa_templates where team_id = ${TEAM_A} and name = 'range_cards'`);
    const mapping = {
      card_0_media: { type: "text", value: "https://shop.example/0.jpg" }, card_0_u0: { type: "text", value: "one" },
      card_1_media: { type: "text", value: "https://shop.example/1.jpg" }, card_1_u0: { type: "text", value: "two" },
    };
    const bad = await journeyActions.saveJourneyAction({ name: "Bad cards", activate: true, config: { enrolExisting: false, timezone: "UTC", tag: "KC", steps: [{ id: "s", type: "send", templateId: car.id, mapping: { ...mapping, card_0_media: { type: "text", value: "http://insecure" } }, variant: "cards" }] } });
    assert.match(bad.error, /https/);
    const id = await mkj("Cards journey", { tag: "KC", steps: [{ id: "s", type: "send", templateId: car.id, mapping, variant: "cards" }] });
    await mkc("KC One", "+97498000101", { tags: ["KC"] });
    calls.length = 0;
    await automations.runAutomations(NOW);
    await sender.processCampaigns();
    const comp = sends().find((x) => x.body.to === "97498000101")!.body.template.components.find((x: any) => x.type === "carousel");
    assert.equal(comp.cards.length, 2);
    assert.equal(id.length, 36);
    const reminder = await autoActions.saveReminderAction({ name: "No cards", config: reminderCfg({ templateId: car.id, mapping }), activate: true });
    assert.match(reminder.error, /carousel templates/);
  });
  await check("a blank sheet can be saved as a draft but not published", async () => {
    const config = { tag: "", enrolExisting: false, steps: [], timezone: "UTC" };
    const draft = await journeyActions.saveJourneyAction({ name: "Blank", config, activate: false });
    assert.equal(draft.success, true, JSON.stringify(draft));
    const live = await journeyActions.saveJourneyAction({ automationId: draft.automationId, name: "Blank", config: { ...config, tag: "KB" }, activate: true });
    assert.match(live.error, /at least one/i);
  });

  console.log("\nready-made journeys: every one of them, end to end");
  const tree = R("lib/whatsapp-campaigns/journey-tree.ts");
  const recipientEvents = R("lib/whatsapp-campaigns/recipient-events.ts");
  const mkTpl = async (name: string, meta: string, comps: unknown[]) =>
    (await one(sql`insert into wa_templates (team_id, connection_id, name, language, category, status, meta_template_id, components)
      values (${TEAM_A}, ${CONN}, ${name}, 'en', 'MARKETING', 'APPROVED', ${meta}, ${JSON.stringify(comps)}::jsonb) returning id`)).id as string;
  const body = { type: "BODY", text: "Hello from the shop, we have something for you today." };
  const T = {
    plain: await mkTpl("rm_plain", "801", [body]),
    button: await mkTpl("rm_button", "802", [body, { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Yes please" }] }]),
    link: await mkTpl("rm_link", "803", [body, { type: "BUTTONS", buttons: [{ type: "URL", text: "Shop", url: "https://app.test/public/r/{{1}}", example: ["abc"] }] }]),
    form: flowTpl.id as string,
    cart: catTpl.id as string,
  };
  const templateFor = (cond: string | undefined, variant: string | undefined) =>
    variant === "form" ? T.form : variant === "cards" ? T.cart : cond === "button" ? T.button : cond === "link" ? T.link : T.plain;

  /** Fill a ready-made journey the way a person would in the builder: a template on every message card. */
  const fill = async (templateId: string) => {
    const row = await one(sql`select components from wa_templates where id = ${templateId}`);
    const mapping: Record<string, unknown> = {};
    const vars = R("lib/whatsapp-campaigns/variables.ts");
    const schema = R("lib/whatsapp-campaigns/template-schema.ts");
    for (const slot of vars.mappingSlots(schema.summarizeComponents(row.components))) {
      if (slot.optional) continue;
      mapping[slot.key] = { type: "text", value: slot.kind === "link" ? "https://shop.example/offer" : slot.kind === "thumb" ? "b1" : "hello" };
    }
    return mapping;
  };
  const prepare = async (key: string, listTag: string) => {
    const preset = tree.presetJourney(key);
    const walk = async (steps: any[]) => {
      for (let i = 0; i < steps.length; i++) {
        const st = steps[i];
        if (st.type === "send") {
          // The template must offer what the next "wait for a reaction" card asks for.
          const next = steps.slice(i + 1).find((x) => x.type === "wait_for");
          st.templateId = templateFor(next?.condition.kind, st.variant);
          st.mapping = await fill(st.templateId);
        }
        if (st.yes) { await walk(st.yes); await walk(st.no); }
      }
    };
    await walk(preset.config.steps);
    preset.config.tag = preset.config.start.type === "list" ? listTag : "";
    return preset;
  };

  /** What the customer does when a journey waits for it. */
  const react = async (kind: string, journeyId: string, contactId: string, phone: string) => {
    const rec = await one(sql`select r.id, r.wa_message_id, r.campaign_id from campaign_recipients r join campaigns c on c.id = r.campaign_id
      where c.automation_id = ${journeyId} and r.contact_id = ${contactId} order by r.sent_at desc limit 1`);
    const inbound = (message: Record<string, unknown>) => events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { id: `wamid.RM${++wamidSeq}`, from: phone, context: { id: rec.wa_message_id }, ...message } });
    if (kind === "button") await inbound({ type: "button", button: { text: "Yes please", payload: "Yes please" } });
    else if (kind === "reply") await inbound({ type: "text", text: { body: "Sounds good" } });
    else if (kind === "link") await recipientEvents.recordRecipientEvent({ teamId: TEAM_A, campaignId: rec.campaign_id, recipientId: rec.id, kind: "link", detail: "https://shop.example/offer" });
    else if (kind === "form") await inbound({ type: "interactive", interactive: { type: "nfm_reply", nfm_reply: { name: "flow", body: "Sent", response_json: JSON.stringify({ flow_token: rec.id, answer: "yes" }) } } });
    else if (kind === "cart") await inbound({ type: "order", order: { catalog_id: "9001", product_items: [{ product_retailer_id: "b1", quantity: 1, item_price: 10, currency: "QAR" }] } });
  };

  /** Walk one customer through: at the n-th "wait for a reaction" they react if answers[n], else the time runs out. */
  const run = async (journeyId: string, steps: any[], contactId: string, phone: string, answers: boolean[], at: Date) => {
    const all = R("lib/whatsapp-campaigns/journey-config.ts").flattenJourney(steps);
    let asked = 0;
    for (let tick = 0; tick < 20; tick++) {
      await automations.runAutomations(at);
      await sender.processCampaigns();
      const e = await jEnrol(journeyId, contactId);
      if (!e || e.status !== "active") break;
      const node = all.find((x: any) => x.id === e.node_id);
      if (node.type === "wait_for" && e.wait_deadline && answers[asked++]) await react(node.condition.kind, journeyId, contactId, phone);
      else if (e.wait_deadline) await dueNow(journeyId);
    }
    const e = await jEnrol(journeyId, contactId);
    const sent = (await one(sql`select count(*)::int n from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${journeyId} and r.contact_id = ${contactId} and r.status in ('sent','delivered','read')`)).n;
    const tags = ((await contactTags(contactId)) ?? []).filter((t: string) => !t.startsWith("RM")).sort();
    return { status: e?.status, sent, tags };
  };

  // answers per customer -> messages they get and tags they end with.
  const EXPECT: Record<string, [boolean[], number, string[]][]> = {
    birthday: [[[], 1, []]], anniversary: [[[], 1, []]], appointment: [[[], 1, []]],
    service: [[[true], 1, ["wants-booking"]], [[false], 1, []]],
    renewal: [[[true], 1, ["renewal-interested"]], [[false], 2, []]],
    payment: [[[], 2, []]], expiry: [[[], 2, []]],
    followup: [[[true], 1, ["interested"]], [[false], 2, []]],
    welcomeoffer: [[[], 2, []]], birthdayoffer: [[[], 2, []]],
    flashsale: [[[true], 1, ["opened-sale"]], [[false], 2, []]],
    stillthinking: [[[true], 2, []], [[false], 1, []]],
    vip: [[[true], 1, ["vip-interested"]], [[false], 1, []]],
    products: [[[true], 1, ["ordered"]], [[false], 2, []]],
    welcome: [[[], 2, []]], nurture: [[[], 3, []]],
    event: [[[true], 1, ["attending"]], [[false], 2, []]],
    thankyou: [[[], 2, []]],
    feedback: [[[true], 1, ["gave-feedback"]], [[false], 2, []]],
    winback: [[[true], 1, ["re-engaged"]], [[false, true], 2, ["re-engaged"]], [[false, false], 2, ["inactive"]]],
  };
  const DATE_DAY: Record<string, number> = {};
  let phoneSeq = 0;
  graph = (c) => (c.method === "GET" ? Response.json({ whatsapp_business_manager_messaging_limit: "TIER_1K" }) : okSend());
  await check("there is an expectation for every ready-made journey", async () => {
    assert.deepEqual(tree.PRESETS.map((p: any) => p.key).sort(), Object.keys(EXPECT).sort());
  });
  for (const { key, title } of tree.PRESETS) {
    await check(`${title}: messages and tags are right on every path`, async () => {
      // Only this journey is running.
      await q(sql`update wa_automations set status = 'paused' where team_id = ${TEAM_A}`);
      for (const [index, [answers, messages, tags]] of EXPECT[key].entries()) {
        const listTag = `RM-${key}-${index}`;
        const preset = await prepare(key, listTag);
        const start = preset.config.start;
        const jid = await mkj(`${preset.name} ${index}`, preset.config);
        const phone = `9749900${String(++phoneSeq).padStart(4, "0")}`;
        const custom: Record<string, string> = {};
        const outsider: Record<string, string> = {};
        if (start.type === "date") {
          const day = new Date(Date.UTC(2026, 11, 1 + start.daysBefore));
          const [y, m, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
          const two = (n: number) => String(n).padStart(2, "0");
          // Both ways of writing a date; a yearly date may be from a past year.
          custom[start.dateField] = phoneSeq % 2 ? `${two(d)}/${two(m)}/${start.repeat === "yearly" ? 1990 : y}` : `${start.repeat === "yearly" ? 1990 : y}-${two(m)}-${two(d)}`;
          outsider[start.dateField] = `${y}-${two(m)}-${two(d === 28 ? 27 : d + 1)}`;
        }
        const cid = await mkc(`RM ${key} ${index}`, `+${phone}`, { tags: start.type === "list" ? [listTag] : [], custom });
        const other = await mkc(`RM other ${key} ${index}`, `+9749800${String(phoneSeq).padStart(4, "0")}`, { tags: [], custom: outsider });
        const got = await run(jid, preset.config.steps, cid, phone, answers, clock("2026-12-01T10:00:00Z"));
        assert.deepEqual(got, { status: "completed", sent: messages, tags: [...tags].sort() }, `${key}, answers ${JSON.stringify(answers)}`);
        assert.equal(await jEnrol(jid, other), undefined, `${key}: someone without the date or list must not enter`);
        await q(sql`update wa_automations set status = 'paused' where id = ${jid}`);
      }
    });
  }
  await check("a journey that waits for a tap cannot be published with a message that has no button", async () => {
    const preset = await prepare("followup", "RM-nobutton");
    preset.config.steps[0].templateId = T.plain;
    preset.config.steps[0].mapping = {};
    const r = await journeyActions.saveJourneyAction({ name: "No button", config: preset.config, activate: true });
    assert.match(r.error ?? "", /quick-reply button/);
  });

  await check("a tap made during a 'Wait' card still counts, and one tap does not answer two waits", async () => {
    await q(sql`update wa_automations set status = 'paused' where team_id = ${TEAM_A}`);
    const waitTap = (id: string, yes: any[], no: any[]) => ({ id, type: "wait_for", condition: { kind: "button", label: "" }, hours: 24, yes, no });
    const tagStep = (id: string, tag: string) => ({ id, type: "tag", action: "add", tag });
    const jid = await mkj("Early tap", { tag: "RM-early", steps: [
      JS("a"), { id: "w", type: "wait", hours: 24 },
      waitTap("f", [tagStep("y", "early-yes"), waitTap("g", [tagStep("y2", "twice")], [tagStep("n2", "once")])], [tagStep("n", "early-no")]),
    ] });
    const cid = await mkc("RM early", "+97499910001", { tags: ["RM-early"] });
    await automations.runAutomations(NOW);
    await sender.processCampaigns();
    await react("button", jid, cid, "97499910001"); // during the "Wait" card
    await dueNow(jid);
    await automations.runAutomations(NOW);
    assert.ok((await contactTags(cid)).includes("early-yes"), "the early tap counts, with no extra waiting");
    assert.equal((await jEnrol(jid, cid)).status, "active", "the second wait still waits for a new tap");
    await dueNow(jid);
    await automations.runAutomations(NOW);
    const tags = await contactTags(cid);
    assert.ok(tags.includes("once") && !tags.includes("twice") && !tags.includes("early-no"), JSON.stringify(tags));
  });

  console.log("\ntell my team, a path for each button, and a start when the customer writes");
  const pauseAll = () => q(sql`update wa_automations set status = 'paused' where team_id = ${TEAM_A}`);
  const OWNER_NO = "97455500000";
  const toOwner = () => sends().filter((c) => c.body?.to === OWNER_NO);
  const alertRows = async (cid: string) => (await q(sql`select type, severity, title, body from alerts where team_id = ${TEAM_A} and contact_id = ${cid}`)).map((r) => ({ ...r }));
  const tick = async () => { await automations.runAutomations(NOW); await sender.processCampaigns(); };
  const tagIt = (id: string, tag: string) => ({ id, type: "tag", action: "add", tag });
  const received = async (jid: string, cid: string) =>
    (await one(sql`select count(*)::int n from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${jid} and r.contact_id = ${cid} and r.status in ('sent','delivered','read')`)).n as number;

  await check("tell my team: a dashboard alert and a WhatsApp to the alert number; the customer gets nothing extra", async () => {
    await pauseAll();
    await q(sql`delete from wa_alert_settings where team_id = ${TEAM_A}`);
    await q(sql`insert into wa_alert_settings (team_id, recipient_phone, notify_templates, notify_campaigns) values (${TEAM_A}, ${OWNER_NO}, false, false)`);
    const jid = await mkj("Hot lead", { tag: "NT1", steps: [JS("a"), { id: "n", type: "notify", note: "  Call them today  " }, tagIt("t", "told")] });
    const cid = await mkc("Sara Notify", "+97499920101", { tags: ["NT1"] });
    graph = () => okSend();
    calls.length = 0;
    await tick();
    assert.deepEqual(await alertRows(cid), [{ type: "OTHER", severity: "INFO", title: "Hot lead: Sara Notify (+97499920101)", body: "Call them today" }]);
    assert.equal(toOwner().length, 1);
    assert.match(toOwner()[0].body.text.body, /Call them today - Sara Notify \(\+97499920101\), from your journey “Hot lead”/);
    assert.equal(acceptedTo("97499920101"), 1);
    assert.deepEqual(await jHistory(jid, cid), ["a/sent", "n/notified", "t/tagged"]);
    await tick();
    assert.equal((await alertRows(cid)).length, 1, "told once");
  });

  await check("tell my team: no alert number, or WhatsApp refusing, never stops the journey", async () => {
    await pauseAll();
    await q(sql`delete from wa_alert_settings where team_id = ${TEAM_A}`);
    const jid = await mkj("Quiet lead", { tag: "NT2", steps: [JS("a"), { id: "n", type: "notify", note: "Follow up" }, tagIt("t", "told2")] });
    const first = await mkc("NT Two", "+97499920102", { tags: ["NT2"] });
    calls.length = 0;
    await tick();
    assert.equal((await alertRows(first)).length, 1);
    assert.equal(toOwner().length, 0);
    await q(sql`insert into wa_alert_settings (team_id, recipient_phone) values (${TEAM_A}, ${OWNER_NO})`);
    const second = await mkc("NT Three", "+97499920103", { tags: ["NT2"] });
    graph = (c) => (c.body?.to === OWNER_NO ? metaError(400, 131047, "Re-engagement message") : okSend());
    await tick();
    graph = () => okSend();
    assert.equal((await alertRows(second)).length, 1);
    assert.equal((await jEnrol(jid, second)).status, "completed");
    assert.ok((await contactTags(second)).includes("told2"));
    const empty = await journeyActions.saveJourneyAction({ name: "No note", activate: true, config: { enrolExisting: false, timezone: "UTC", tag: "NT2", steps: [JS("a"), { id: "n", type: "notify", note: " " }] } });
    assert.match(empty.error, /note for your team/);
    await q(sql`delete from wa_alert_settings where team_id = ${TEAM_A}`);
  });

  const threeButtons = await mkTpl("rm_three", "804", [body, { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Book" }, { type: "QUICK_REPLY", text: "Call me" }, { type: "QUICK_REPLY", text: "Not now" }] }]);
  const ask = { id: "a", type: "send", templateId: threeButtons, mapping: {} };
  const split = (over: Record<string, unknown> = {}) => ({
    id: "b", type: "buttons", hours: 24,
    paths: [
      { id: "p1", label: "Book", steps: [tagIt("t1", "booked")] },
      { id: "p2", label: "Call me", steps: [{ id: "n", type: "notify", note: "Wants a call" }, tagIt("t2", "call")] },
      { id: "p3", label: "Not now", steps: [tagIt("t3", "later"), JS("c")] },
    ],
    no: [tagIt("t4", "silent")],
    ...over,
  });

  await check("button paths: each tap takes its own path, another reply keeps waiting, no tap goes to Else", async () => {
    await pauseAll();
    const jid = await mkj("Three buttons", { tag: "BP1", steps: [ask, split()] });
    const who = ["97499920201", "97499920202", "97499920203", "97499920204", "97499920205"];
    const ids: string[] = [];
    for (const [i, phone] of who.entries()) ids.push(await mkc(`BP ${i + 1}`, `+${phone}`, { tags: ["BP1"] }));
    await tick();
    const answer = async (i: number, message: Record<string, unknown>) => {
      const rec = await one(sql`select r.wa_message_id from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${jid} and r.contact_id = ${ids[i]} limit 1`);
      await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { id: `wamid.BP${++wamidSeq}`, from: who[i], context: { id: rec.wa_message_id }, ...message } });
    };
    const tapped = (text: string) => ({ type: "button", button: { text, payload: text } });
    await answer(0, tapped("Book"));
    await answer(1, tapped("call me"));
    await answer(2, tapped("Not now"));
    await answer(3, { type: "text", text: { body: "Book" } }); // typed, not tapped
    await tick();
    await tick();
    const tags = async (i: number) => (await contactTags(ids[i])).filter((t) => t !== "BP1").sort();
    assert.deepEqual(await tags(0), ["booked"]);
    assert.deepEqual(await tags(1), ["call"]);
    assert.equal((await alertRows(ids[1])).length, 1);
    assert.deepEqual(await tags(2), ["later"]);
    assert.equal(await received(jid, ids[2]), 2, "the follow-up on the 'Not now' path");
    for (const i of [3, 4]) {
      assert.deepEqual(await tags(i), [], `${i} still waiting`);
      assert.equal((await jEnrol(jid, ids[i])).wait_event, "button");
    }
    await dueNow(jid);
    await tick();
    for (const i of [3, 4]) assert.deepEqual(await tags(i), ["silent"]);
    const report = await journeyQueries.getJourneyReport(TEAM_A, jid);
    assert.deepEqual(report.steps.b.outcomes, { "path:p1": 1, "path:p2": 1, "path:p3": 1, timed_out: 2 });
  });

  await check("button paths: one tap answers one split, and a button the message lacks cannot be published", async () => {
    await pauseAll();
    const again = { id: "second", type: "buttons", hours: 24, paths: [{ id: "q1", label: "Book", steps: [tagIt("z1", "twice")] }], no: [tagIt("z2", "once")] };
    const jid = await mkj("Two splits", { tag: "BP2", steps: [ask, { id: "b", type: "buttons", hours: 24, paths: [{ id: "p1", label: "Book", steps: [again] }], no: [] }] });
    const cid = await mkc("BP Six", "+97499920206", { tags: ["BP2"] });
    await tick();
    await react("reply", jid, cid, "97499920206");
    const rec = await one(sql`select r.wa_message_id from campaign_recipients r join campaigns c on c.id = r.campaign_id where c.automation_id = ${jid} and r.contact_id = ${cid} limit 1`);
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "111", message: { id: `wamid.BP${++wamidSeq}`, from: "97499920206", context: { id: rec.wa_message_id }, type: "button", button: { text: "Book", payload: "Book" } } });
    await tick();
    assert.equal((await jEnrol(jid, cid)).status, "active", "the second split waits for a new tap");
    await dueNow(jid);
    await tick();
    const tags = await contactTags(cid);
    assert.ok(tags.includes("once") && !tags.includes("twice"), JSON.stringify(tags));
    const wrong = await journeyActions.saveJourneyAction({ name: "Wrong button", activate: true, config: { enrolExisting: false, timezone: "UTC", tag: "BP3", steps: [ask, { id: "b", type: "buttons", hours: 24, paths: [{ id: "p1", label: "Buy", steps: [] }], no: [] }] } });
    assert.match(wrong.error, /“Buy”/);
    const none = await journeyActions.saveJourneyAction({ name: "No buttons", activate: true, config: { enrolExisting: false, timezone: "UTC", tag: "BP3", steps: [{ id: "a", type: "send", templateId: T.plain, mapping: {} }, split()] } });
    assert.match(none.error, /reply button/);
  });

  // The name blank has its "If empty, use…" word: someone new has no name saved.
  const hello = (id: string) => ({ ...JS(id), mapping: { "1": { type: "field", value: "first_name", fallback: "there" } } });
  const onWord = (keywords: string[], over: Record<string, unknown> = {}) => ({ tag: "", start: { type: "message", keywords }, reentry: true, steps: [hello("a")], ...over });
  const people = (digits: string) => q(sql`select id, name, phone, channel, external_user_id, wa_opt_in_status from contacts where team_id = ${TEAM_A} and regexp_replace(phone, '\\D', '', 'g') = ${digits}`);
  const runs = async (jid: string, cid: string) => (await one(sql`select count(*)::int n from wa_automation_enrollments where automation_id = ${jid} and contact_id = ${cid}`)).n as number;
  const later = (jid: string) => q(sql`update wa_automation_enrollments set enrolled_at = enrolled_at - interval '1 hour' where automation_id = ${jid}`);

  await check("message start: a new person who types the word is saved once, not opted in, and answered", async () => {
    await pauseAll();
    const jid = await mkj("Price list", onWord(["price"]));
    calls.length = 0;
    await say("97499920301", "What is the PRICE?");
    const [p] = await people("97499920301");
    assert.deepEqual([p.phone, p.channel, p.external_user_id, p.wa_opt_in_status, p.name], ["97499920301", "whatsapp", "97499920301", "unknown", null]);
    await say("97499920301", "price");
    assert.equal(await runs(jid, p.id), 1, "asking again straight away does not start it twice");
    await tick();
    assert.equal(acceptedTo("97499920301"), 1);
    assert.equal((await jEnrol(jid, p.id)).status, "completed");
    await say("97499920302", "that is priceless");
    assert.equal((await people("97499920302")).length, 0, "no match, nothing saved");
  });

  await check("message start: later it can start again, unless 'enter again' is off", async () => {
    const [jid] = (await q(sql`select id from wa_automations where team_id = ${TEAM_A} and name = 'Price list'`)).map((r) => r.id);
    const [p] = await people("97499920301");
    await later(jid);
    await say("97499920301", "price");
    assert.equal(await runs(jid, p.id), 2);
    await tick();
    assert.equal(acceptedTo("97499920301"), 2, "the second answer really goes out");
    await q(sql`update wa_automations set config = jsonb_set(config, '{reentry}', 'false') where id = ${jid}`);
    await later(jid);
    await say("97499920301", "price");
    assert.equal(await runs(jid, p.id), 2);
  });

  await check("message start: existing contacts are reused; opted out, STOP, paused and list journeys never start", async () => {
    await pauseAll();
    const jid = await mkj("Menu", onWord(["menu"]));
    const known = await mkc("Known", "+97499920303");
    const gone = await mkc("Gone", "+97499920304", { status: "opted_out" });
    await say("97499920303", "menu please");
    await say("97499920304", "menu");
    await say("97499920303", "stop");
    assert.equal((await people("97499920303")).length, 1);
    assert.equal(await runs(jid, known), 1);
    assert.equal(await runs(jid, gone), 0);
    await pauseAll();
    await say("97499920305", "menu");
    assert.equal((await people("97499920305")).length, 0);
    const list = await mkj("A list one", { tag: "menu", steps: [JS("a")] });
    await say("97499920303", "menu");
    assert.equal(await runs(list, known), 0);
    await events.handleWhatsAppEvent({ type: "inbound", phoneNumberId: "999", message: { from: "97499920306", type: "text", text: { body: "menu" } } });
    assert.equal((await people("97499920306")).length, 0, "another number");
  });

  await check("message start: without marketing consent nothing goes out after 24 hours of silence", async () => {
    await pauseAll();
    const jid = await mkj("Course info", onWord(["course"], { steps: [hello("a"), { id: "w", type: "wait", hours: 48 }, hello("b")] }));
    const optedIn = await mkc("Opted In", "+97499920308");
    await say("97499920307", "course");
    await say("97499920308", "course");
    const [p] = await people("97499920307");
    await tick();
    assert.equal(await received(jid, p.id), 1);
    await q(sql`update wa_automation_enrollments set enrolled_at = now() - interval '2 days' where automation_id = ${jid}`);
    await dueNow(jid);
    await tick();
    assert.equal(await received(jid, p.id), 1);
    assert.equal((await jEnrol(jid, p.id)).exit_reason, "no marketing consent");
    assert.equal(await received(jid, optedIn), 2);
  });

  await check("message start: a name blank needs an 'If empty' word before it can be published", async () => {
    await pauseAll();
    const r = await journeyActions.saveJourneyAction({ name: "Bare name", activate: true, config: { enrolExisting: false, timezone: "UTC", ...onWord(["bare"], { steps: [JS("a")] }) } });
    assert.match(r.error, /Message 1: Fill “If empty, use…” for blank \{\{1\}\}/);
  });

  await check("message start: two journeys on one number cannot share a word, and unsubscribe words are refused", async () => {
    await pauseAll();
    await mkj("Prices", onWord(["price"]));
    const publish = (name: string, words: string[]) => journeyActions.saveJourneyAction({ name, activate: true, config: { enrolExisting: false, timezone: "UTC", ...onWord(words) } });
    assert.match((await publish("Also prices", ["price list"])).error, /“price list” would also start your journey “Prices”/);
    assert.match((await publish("Stopper", ["unsubscribe"])).error, /unsubscribe/);
    const other = await publish("Offers", ["offer"]);
    assert.equal(other.success, true, JSON.stringify(other));
    const [mine] = await q(sql`select id, config from wa_automations where team_id = ${TEAM_A} and name = 'Prices' and status = 'active'`);
    const again = await journeyActions.saveJourneyAction({ automationId: mine.id, name: "Prices", activate: true, config: mine.config });
    assert.equal(again.success, true, "a journey does not clash with itself");
    assert.deepEqual(mine.config.start, { type: "message", keywords: ["price"] });
    await pauseAll();
  });

}

main()
  .then(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  })
  .catch((e) => {
    console.error("HARNESS CRASH", e);
    process.exit(2);
  });

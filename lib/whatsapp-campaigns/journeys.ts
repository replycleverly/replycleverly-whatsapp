import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { alerts, contacts, waAutomations, type WaAutomationRow } from "@/lib/db/schema";

import { deliverAlertText, getAlertSettings } from "./alerts";
import { resolveAudience } from "./audience";
import { getOrCreateCampaign, loadApprovedTemplate, queueContacts } from "./automation-send";
import { occursOn, parseContactDate, reminderDue } from "./dates";
import {
  evalCondition,
  eventKindFor,
  flattenJourney,
  indexJourney,
  matchesKeyword,
  startOf,
  type IndexedStep,
  type JourneyConfig,
  type JourneyFacts,
} from "./journey-config";
import { journeyPhase, nextSendTime } from "./journey-schedule";
import { classifyOptOut } from "./opt-out";
import { phoneKey } from "./phone";
import { refreshCampaignStats } from "./sender";
import { readField, type ContactLike } from "./variables";

/**
 * The journey engine, run on every campaign tick (called from runAutomations).
 *
 * Customers enter a journey by being added to its list, on a date stored on them (once a day, like a
 * reminder), or by sending one of its words (see enrolFromMessage). The journey's own rules apply on top: nothing before its start date; at its end date everyone is
 * stopped (or those inside finish); messages wait for the sending hours; "stop if they reply / open a link".
 *
 * Like a drip, a journey never sends anything itself: each "send" step puts the customer into an ordinary
 * `campaigns` row (key "node-<step id>"), so opt-outs are re-checked at send time, failures retry, and every
 * message has its normal report. What a journey adds is WHERE each customer is (a step id, not a number),
 * "wait for a reaction" and yes/no branches.
 *
 * A customer is processed when `next_run_at` is due. Instant steps (send, tag, branch ...) run back to back
 * in one go; a wait stores a deadline and sleeps. A "wait for a reaction" sleeps until its deadline, but an
 * incoming reply / button tap / link open / form / cart wakes it early (see wakeJourneyWaits).
 */

export type JourneyRunSummary = { enrolled: number; advanced: number; exited: number };

/** The most steps run for one customer in one tick: a safety net against a runaway loop. */
const MAX_HOPS = 25;

type EnrolmentRow = {
  id: string;
  contact_id: string;
  node_id: string | null;
  wait_deadline: Date | string | null;
  wait_started_at: Date | string | null;
  wait_event: string | null;
  enrolled_at: Date | string;
  /** Date start: the day they entered ("2026-12-31"). Empty for a list start. */
  occurrence: string;
  /** How many times they had already been through this journey when they entered. */
  step_index: number;
};

const toDate = (v: Date | string | null): Date | null => (v == null ? null : v instanceof Date ? v : new Date(v));

async function loadFacts(teamId: string, contactId: string, since: Date, tags: string[]): Promise<JourneyFacts> {
  const rows = (await getDb().execute(sql`
    select e.kind, e.detail
      from wa_recipient_events e join campaign_recipients r on r.id = e.recipient_id
     where e.team_id = ${teamId} and r.contact_id = ${contactId} and e.at >= ${since.toISOString()}::timestamptz
     order by e.at
  `)) as unknown as { kind: string; detail: string | null }[];
  return { events: rows.map((r) => ({ kind: r.kind, detail: r.detail })), tags };
}

/**
 * "Tell my team": an alert on the dashboard, and a WhatsApp message to the alert number when one is saved in
 * Settings. The customer receives nothing. A WhatsApp that fails is only logged: the dashboard alert stands.
 */
async function tellTeam(a: WaAutomationRow, contactId: string, contact: ContactLike, digits: string, note: string): Promise<void> {
  const who = contact.name?.trim() && contact.name.trim() !== `+${digits}` ? `${contact.name.trim()} (+${digits})` : `+${digits}`;
  await getDb().insert(alerts).values({
    teamId: a.teamId,
    type: "OTHER",
    severity: "INFO",
    title: `${a.name}: ${who}`,
    body: note.trim(),
    contactId,
    metadata: { from: "WhatsApp journey", automationId: a.id },
  });
  try {
    const settings = await getAlertSettings(a.teamId);
    if (!settings?.recipientPhone) return;
    const r = await deliverAlertText(a.teamId, `${note.trim().replace(/\s+/g, " ")} - ${who}, from your journey “${a.name}”.`, settings);
    if (!r.ok) console.warn("whatsapp_journey_notify_not_delivered", { automationId: a.id, error: r.error.slice(0, 200) });
  } catch (e) {
    console.warn("whatsapp_journey_notify_failed", { automationId: a.id, error: e instanceof Error ? e.message : String(e) });
  }
}

/** The journey's end date has passed and it is set to stop everyone: end them, and send nothing still queued. */
async function stopEveryone(a: WaAutomationRow, out: JourneyRunSummary): Promise<void> {
  const db = getDb();
  const stopped = (await db.execute(sql`
    update wa_automation_enrollments
       set status = 'exited', exit_reason = 'journey ended', next_run_at = null, wait_deadline = null, wait_started_at = null, wait_event = null, updated_at = now()
     where automation_id = ${a.id} and status = 'active'
    returning id
  `)) as unknown as unknown[];
  out.exited += stopped.length;
  const unsent = (await db.execute(sql`
    update campaign_recipients r set status = 'skipped', error = 'Journey ended.'
      from campaigns c
     where c.id = r.campaign_id and c.automation_id = ${a.id} and r.status = 'queued'
    returning r.campaign_id
  `)) as unknown as { campaign_id: string }[];
  for (const id of new Set(unsent.map((r) => r.campaign_id))) await refreshCampaignStats(id);
}

/** List start: opted-in contacts in the list who aren't in the journey yet. */
async function enrolFromList(a: WaAutomationRow, cfg: JourneyConfig, firstId: string, out: JourneyRunSummary): Promise<void> {
  const db = getDb();
  if (!cfg.tag) return;
  const tag = JSON.stringify([cfg.tag]);
  if (cfg.reentry) {
    // Someone who finished and was then taken off the list may come in again when they are added back.
    await db.execute(sql`
      update wa_automation_enrollments e set occurrence = 'left:' || e.id::text, updated_at = now()
        from contacts c
       where e.automation_id = ${a.id} and e.occurrence = '' and e.status <> 'active'
         and c.id = e.contact_id and not coalesce(c.tags @> ${tag}::jsonb, false)
    `);
  }
  const enrolled = (await db.execute(sql`
    insert into wa_automation_enrollments (automation_id, team_id, contact_id, occurrence, step_index, node_id, next_run_at, status)
    select ${a.id}, ${a.teamId}, c.id, '',
           (select count(*) from wa_automation_enrollments p where p.automation_id = ${a.id} and p.contact_id = c.id),
           ${firstId}, now(), 'active'
      from contacts c
     where c.team_id = ${a.teamId} and c.is_deleted = false and c.wa_opt_in_status = 'opted_in'
       and c.tags @> ${tag}::jsonb
       and (${cfg.enrolExisting} or coalesce(c.updated_at, c.created_at) >= ${(a.activatedAt ?? new Date()).toISOString()}::timestamptz)
    on conflict (automation_id, contact_id, occurrence) do nothing
    returning id
  `)) as unknown as unknown[];
  out.enrolled += enrolled.length;
}

/** Date start: once a day, at the chosen time, everyone whose date has come up. */
async function enrolFromDate(a: WaAutomationRow, cfg: JourneyConfig, firstId: string, now: Date, out: JourneyRunSummary): Promise<void> {
  const db = getDb();
  const start = startOf(cfg);
  if (start.type !== "date") return;
  const due = reminderDue({ sendTime: start.sendTime, daysBefore: start.daysBefore, timezone: cfg.timezone || "UTC" }, now);
  if (!due.due || cfg.lastRun === due.occurrence) return;

  const audience = await resolveAudience(a.teamId, { tags: cfg.tag ? [cfg.tag] : [] });
  const matches = audience.eligible.filter((c) => {
    const p = parseContactDate(readField(c, start.dateField), start.dateFormat);
    return p !== null && occursOn(p, due.eventDate, start.repeat);
  });
  if (matches.length > 0) {
    const enrolled = (await db.execute(sql`
      insert into wa_automation_enrollments (automation_id, team_id, contact_id, occurrence, step_index, node_id, next_run_at, status)
      select ${a.id}, ${a.teamId}, x.id::uuid, ${due.occurrence}, 0, ${firstId}, now(), 'active'
        from jsonb_array_elements_text(${JSON.stringify(matches.map((m) => m.id))}::jsonb) as x(id)
      on conflict (automation_id, contact_id, occurrence) do nothing
      returning id
    `)) as unknown as unknown[];
    out.enrolled += enrolled.length;
  }
  // Done for today (even if nobody matched): don't rescan the contact list every minute.
  await db.execute(sql`update wa_automations set config = jsonb_set(config, '{lastRun}', to_jsonb(${due.occurrence}::text)), updated_at = now() where id = ${a.id}`);
}

/* ───────────────────────────── "customer sends a message" ───────────────────────────── */

/** A message may start the same journey again only after this long, so "price, price, price" gets one answer. */
const REENTRY_PAUSE_MINUTES = 10;
/** WhatsApp's own window after a customer writes in. */
const SERVICE_WINDOW_HOURS = 24;

/**
 * The sender's contact. The chat inbox saves new senders itself and handles the same message at the same
 * moment, so give it a few seconds before creating one in exactly the way it would (so it reuses ours).
 * A new contact is NOT marked as opted in to marketing.
 */
async function contactForNumber(teamId: string, digits: string): Promise<{ id: string; status: string }> {
  const db = getDb();
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000));
    const [found] = (await db.execute(sql`
      select id, wa_opt_in_status as status from contacts
       where team_id = ${teamId} and is_deleted = false and phone is not null and regexp_replace(phone, '\\D', '', 'g') = ${digits}
       order by (wa_opt_in_status = 'opted_out') desc, (wa_opt_in_status = 'opted_in') desc, created_at
       limit 1
    `)) as unknown as { id: string; status: string }[];
    if (found) return found;
  }
  const [row] = await db
    .insert(contacts)
    .values({ teamId, phone: digits, channel: "whatsapp", externalUserId: digits })
    .returning({ id: contacts.id });
  return { id: row.id, status: "unknown" };
}

/**
 * A customer wrote to the business: put them into every journey on that number that starts with one of the
 * words in their message. Never throws (the message is handled by the inbox either way). Returns how many.
 */
export async function enrolFromMessage(args: { teamId: string; connectionId: string; digits: string; text: string }): Promise<number> {
  let started = 0;
  try {
    if (!args.text.trim() || classifyOptOut(args.text)) return 0;
    const db = getDb();
    const journeys = await db
      .select()
      .from(waAutomations)
      .where(and(
        eq(waAutomations.teamId, args.teamId),
        eq(waAutomations.connectionId, args.connectionId),
        eq(waAutomations.kind, "journey"),
        eq(waAutomations.status, "active"),
        eq(waAutomations.isDeleted, false),
      ));
    const matching = journeys.filter((a) => {
      const cfg = a.config as unknown as JourneyConfig;
      const start = startOf(cfg);
      return start.type === "message" && !!cfg.steps?.length && journeyPhase(cfg, new Date()) === "running" && matchesKeyword(args.text, start.keywords);
    });
    if (matching.length === 0) return 0;

    const contact = await contactForNumber(args.teamId, args.digits);
    if (contact.status === "opted_out") return 0;
    for (const a of matching) {
      const cfg = a.config as unknown as JourneyConfig;
      const [before] = (await db.execute(sql`
        select count(*)::int as times,
               count(*) filter (where status = 'active' or enrolled_at > now() - make_interval(mins => ${REENTRY_PAUSE_MINUTES}))::int as busy
          from wa_automation_enrollments where automation_id = ${a.id} and contact_id = ${contact.id}
      `)) as unknown as { times: number; busy: number }[];
      if (before.busy > 0 || (before.times > 0 && !cfg.reentry)) continue;
      if (before.times > 0) {
        await db.execute(sql`
          update wa_automation_enrollments set occurrence = 'left:' || id::text, updated_at = now()
           where automation_id = ${a.id} and contact_id = ${contact.id} and occurrence = ''
        `);
      }
      const added = (await db.execute(sql`
        insert into wa_automation_enrollments (automation_id, team_id, contact_id, occurrence, step_index, node_id, next_run_at, status)
        values (${a.id}, ${a.teamId}, ${contact.id}, '', ${before.times}, ${cfg.steps[0].id}, now(), 'active')
        on conflict (automation_id, contact_id, occurrence) do nothing
        returning id
      `)) as unknown as unknown[];
      started += added.length;
    }
  } catch (err) {
    console.error("whatsapp_journey_message_start_failed", { error: err instanceof Error ? err.message : String(err) });
  }
  return started;
}

/**
 * Someone who has not opted in to marketing, but wrote to the business, is only answered while WhatsApp's
 * 24-hour window is open: counted from the message that started the journey, or their latest reply or tap.
 */
async function wroteRecently(a: WaAutomationRow, e: EnrolmentRow, now: Date): Promise<boolean> {
  const [row] = (await getDb().execute(sql`
    select max(ev.at) as at from wa_recipient_events ev join campaign_recipients r on r.id = ev.recipient_id
     where ev.team_id = ${a.teamId} and r.contact_id = ${e.contact_id} and ev.kind in ('reply', 'button', 'form', 'order')
  `)) as unknown as { at: Date | string | null }[];
  const last = Math.max(toDate(e.enrolled_at)!.getTime(), toDate(row?.at ?? null)?.getTime() ?? 0);
  return now.getTime() - last < SERVICE_WINDOW_HOURS * 3_600_000;
}

async function runOneJourney(a: WaAutomationRow, now: Date, out: JourneyRunSummary): Promise<void> {
  const db = getDb();
  const cfg = a.config as unknown as JourneyConfig;
  if (!cfg?.steps?.length) return;
  const phase = journeyPhase(cfg, now);
  if (phase === "before") return;
  if (phase === "ended" && cfg.onEnd !== "finish") return void (await stopEveryone(a, out));

  const index = indexJourney(cfg.steps);
  const firstId = cfg.steps[0].id;
  const sendNumber = new Map(flattenJourney(cfg.steps).filter((s) => s.type === "send").map((s, i) => [s.id, i + 1]));

  /* 1. enrol (nobody new once the end date has passed) */
  // A message start is not looked for here: customers come in the moment their message arrives.
  if (phase === "running") {
    const type = startOf(cfg).type;
    if (type === "date") await enrolFromDate(a, cfg, firstId, now, out);
    else if (type === "list") await enrolFromList(a, cfg, firstId, out);
  }

  /* 2. take the customers whose step is due (claimed with a short lease) */
  const due = (await db.execute(sql`
    update wa_automation_enrollments e
       set next_run_at = now() + interval '10 minutes', updated_at = now()
     where e.id in (
       select id from wa_automation_enrollments
        where automation_id = ${a.id} and status = 'active' and next_run_at <= now()
        order by next_run_at limit 100 for update skip locked)
    returning e.id, e.contact_id, e.node_id, e.wait_deadline, e.wait_started_at, e.wait_event, e.enrolled_at, e.occurrence, e.step_index
  `)) as unknown as EnrolmentRow[];
  if (due.length === 0) return;
  const [{ t }] = (await db.execute(sql`select now() as t`)) as unknown as { t: Date | string }[];
  const dbNow = toDate(t)!;
  const opensAt = nextSendTime(cfg, now);

  for (const e of due) {
    try {
      await processEnrolment(a, cfg, index, sendNumber, e, dbNow, opensAt, out);
    } catch (err) {
      // The lease expires and the customer is retried next time; one bad customer never stops the others.
      console.error("whatsapp_journey_step_failed", { automationId: a.id, enrolmentId: e.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
}

async function processEnrolment(
  a: WaAutomationRow,
  cfg: JourneyConfig,
  index: Map<string, IndexedStep>,
  sendNumber: Map<string, number>,
  e: EnrolmentRow,
  now: Date,
  /** Outside the sending hours: when they open again. Null = messages may go now. */
  opensAt: Date | null,
  out: JourneyRunSummary,
): Promise<void> {
  const db = getDb();
  const patch = (set: ReturnType<typeof sql>) => db.execute(sql`update wa_automation_enrollments set ${set}, updated_at = now() where id = ${e.id}`);
  const record = (nodeId: string, outcome: string) =>
    db.execute(sql`
      insert into wa_journey_steps (team_id, automation_id, enrollment_id, contact_id, node_id, outcome)
      values (${a.teamId}, ${a.id}, ${e.id}, ${e.contact_id}, ${nodeId}, ${outcome})
      on conflict (enrollment_id, node_id, outcome) do nothing
    `);
  const exit = async (reason: string) => {
    await patch(sql`status = 'exited', exit_reason = ${reason}, next_run_at = null, wait_deadline = null, wait_started_at = null, wait_event = null`);
    out.exited++;
  };
  const complete = async () => {
    await patch(sql`status = 'completed', next_run_at = null, wait_deadline = null, wait_started_at = null, wait_event = null`);
  };

  /* Is this customer still someone we may message? */
  const [contact] = (await db.execute(sql`
    select id, name, phone, email, country, metadata, tags, wa_opt_in_status as status, is_deleted as deleted
      from contacts where id = ${e.contact_id} and team_id = ${a.teamId}
  `)) as unknown as (ContactLike & { id: string; status: string; deleted: boolean; tags: string[] | null })[];
  if (!contact || contact.deleted) return void (await exit("contact removed"));
  // Someone who started it by writing in may not have opted in to marketing: see wroteRecently.
  const askedForIt = startOf(cfg).type === "message" && contact.status === "unknown";
  if (contact.status !== "opted_in" && !askedForIt) return void (await exit("opted out"));
  const digits = phoneKey(contact.phone);
  if (!digits) return void (await exit("no valid phone number"));

  if (cfg.stopOnReply || cfg.stopOnClick) {
    // Only what they did with THIS journey's messages, since they entered it.
    const [hit] = (await db.execute(sql`
      select bool_or(ev.kind in ('reply','button','form','order')) as replied, bool_or(ev.kind = 'link') as clicked
        from wa_recipient_events ev
        join campaign_recipients r on r.id = ev.recipient_id
        join campaigns c on c.id = r.campaign_id
       where c.automation_id = ${a.id} and r.contact_id = ${e.contact_id} and ev.at >= ${toDate(e.enrolled_at)!.toISOString()}::timestamptz
    `)) as unknown as { replied: boolean | null; clicked: boolean | null }[];
    if (cfg.stopOnReply && hit?.replied) return void (await exit("replied"));
    if (cfg.stopOnClick && hit?.clicked) return void (await exit("clicked"));
  }

  let nodeId = e.node_id;
  let waitDeadline = toDate(e.wait_deadline);
  let waitStartedAt = toDate(e.wait_started_at);

  /** Move on to another step now (null = the end of this path: the journey is finished for them). */
  const goto = async (next: string | null): Promise<boolean> => {
    if (!next) {
      await complete();
      return false;
    }
    await patch(sql`node_id = ${next}, next_run_at = now(), wait_deadline = null, wait_started_at = null, wait_event = null`);
    nodeId = next;
    waitDeadline = null;
    waitStartedAt = null;
    return true;
  };
  const sleepUntil = (until: Date) => patch(sql`next_run_at = ${until.toISOString()}::timestamptz`);
  /** Start (or carry on) waiting for a reaction of this kind. */
  const startWaiting = async (hours: number, kind: string) => {
    if (waitDeadline && waitStartedAt) return;
    // Count from the last message (or the last reaction already used), so a tap during a "Wait"
    // card placed in between is not lost.
    const [last] = (await db.execute(sql`
      select max(at) as at from wa_journey_steps
       where enrollment_id = ${e.id} and (outcome in ('sent', 'reacted', 'timed_out') or outcome like 'path:%')
    `)) as unknown as { at: Date | string | null }[];
    waitStartedAt = toDate(last?.at ?? null) ?? now;
    waitDeadline = new Date(now.getTime() + hours * 3_600_000);
    await patch(sql`wait_started_at = ${waitStartedAt.toISOString()}::timestamptz, wait_deadline = ${waitDeadline.toISOString()}::timestamptz, wait_event = ${kind}, next_run_at = ${waitDeadline.toISOString()}::timestamptz`);
  };

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const node = nodeId ? index.get(nodeId) : undefined;
    if (!node) return void (await exit("journey changed"));
    const step = node.step;

    switch (step.type) {
      case "send": {
        if (opensAt) return void (await sleepUntil(opensAt));
        if (askedForIt && !(await wroteRecently(a, e, now))) return void (await exit("no marketing consent"));
        const tpl = await loadApprovedTemplate(a.teamId, step.templateId);
        if (!tpl) return; // template not approved right now: the lease expires and it is tried again
        const campaignId = await getOrCreateCampaign({
          // A message campaign takes each customer once, so every new run (another year, entering again) needs its own.
          teamId: a.teamId, automationId: a.id, key: `node-${step.id}${e.occurrence ? `@${e.occurrence}` : ""}${e.step_index ? `~${e.step_index}` : ""}`,
          name: [a.name, `message ${sendNumber.get(step.id) ?? ""}`.trim(), e.occurrence].filter(Boolean).join(" · "),
          tpl, mapping: step.mapping, headerMediaUrl: step.headerMediaUrl, createdBy: a.createdBy,
        });
        await queueContacts({ campaignId, tpl, mapping: step.mapping, headerMediaUrl: step.headerMediaUrl, contacts: [{ ...contact, digits }] });
        await record(step.id, "sent");
        out.advanced++;
        if (!(await goto(node.next))) return;
        break;
      }

      case "wait": {
        if (!waitDeadline) {
          const until = new Date(now.getTime() + step.hours * 3_600_000);
          await patch(sql`wait_deadline = ${until.toISOString()}::timestamptz, next_run_at = ${until.toISOString()}::timestamptz`);
          return;
        }
        if (waitDeadline > now) return void (await sleepUntil(waitDeadline));
        await record(step.id, "waited");
        if (!(await goto(node.next))) return;
        break;
      }

      case "wait_for": {
        await startWaiting(step.hours, eventKindFor(step.condition));
        const facts = await loadFacts(a.teamId, e.contact_id, waitStartedAt!, contact.tags ?? []);
        if (evalCondition(step.condition, facts)) {
          await record(step.id, "reacted");
          if (!(await goto(node.yesFirst))) return;
        } else if (waitDeadline! <= now) {
          await record(step.id, "timed_out");
          if (!(await goto(node.noFirst))) return;
        } else {
          return void (await sleepUntil(waitDeadline!));
        }
        break;
      }

      case "buttons": {
        await startWaiting(step.hours, "button");
        const facts = await loadFacts(a.teamId, e.contact_id, waitStartedAt!, contact.tags ?? []);
        // The first tap that has its own path decides. Other replies leave the customer waiting.
        const norm = (v: string | null) => (v ?? "").trim().toLowerCase();
        const path = facts.events
          .filter((ev) => ev.kind === "button")
          .map((ev) => step.paths.find((p) => norm(p.label) === norm(ev.detail)))
          .find(Boolean);
        if (path) {
          await record(step.id, `path:${path.id}`);
          if (!(await goto(node.pathFirst[path.id]))) return;
        } else if (waitDeadline! <= now) {
          await record(step.id, "timed_out");
          if (!(await goto(node.noFirst))) return;
        } else {
          return void (await sleepUntil(waitDeadline!));
        }
        break;
      }

      case "notify": {
        await tellTeam(a, e.contact_id, contact, digits, step.note);
        await record(step.id, "notified");
        if (!(await goto(node.next))) return;
        break;
      }

      case "branch": {
        // "Did they ... since they joined the journey?"
        const facts = await loadFacts(a.teamId, e.contact_id, toDate(e.enrolled_at)!, contact.tags ?? []);
        const yes = evalCondition(step.condition, facts);
        await record(step.id, yes ? "yes" : "no");
        if (!(await goto(yes ? node.yesFirst : node.noFirst))) return;
        break;
      }

      case "tag": {
        const tag = step.tag.trim();
        if (step.action === "add") {
          await db.execute(sql`
            update contacts
               set tags = case when tags @> jsonb_build_array(${tag}::text) then tags else tags || jsonb_build_array(${tag}::text) end,
                   updated_at = now()
             where id = ${e.contact_id} and team_id = ${a.teamId}
          `);
          contact.tags = [...new Set([...(contact.tags ?? []), tag])];
        } else {
          await db.execute(sql`
            update contacts
               set tags = coalesce((select jsonb_agg(t) from jsonb_array_elements(tags) t where lower(t #>> '{}') <> lower(${tag})), '[]'::jsonb),
                   updated_at = now()
             where id = ${e.contact_id} and team_id = ${a.teamId}
          `);
          contact.tags = (contact.tags ?? []).filter((t) => t.toLowerCase() !== tag.toLowerCase());
        }
        await record(step.id, "tagged");
        if (!(await goto(node.next))) return;
        break;
      }

      case "end": {
        await record(step.id, "ended");
        await complete();
        return;
      }
    }
  }
  // Hit the safety limit: the last goto already scheduled the next tick, so the rest happens then.
}

export async function runJourneys(now = new Date()): Promise<JourneyRunSummary> {
  const out: JourneyRunSummary = { enrolled: 0, advanced: 0, exited: 0 };
  const active = await getDb()
    .select()
    .from(waAutomations)
    .where(and(eq(waAutomations.kind, "journey"), eq(waAutomations.status, "active"), eq(waAutomations.isDeleted, false)))
    .limit(200);
  for (const a of active) {
    try {
      await runOneJourney(a, now, out);
    } catch (err) {
      console.error("whatsapp_journey_failed", { automationId: a.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

/**
 * A customer just replied / tapped a button / opened a link / filled a form / sent a cart: wake every journey
 * that is waiting for that exact reaction from them, so it is handled on the next tick instead of at the
 * deadline. Never throws (the reaction is recorded either way; this only makes it faster).
 */
export async function wakeJourneyWaits(args: { teamId: string; recipientId: string; kind: string }): Promise<void> {
  try {
    await getDb().execute(sql`
      update wa_automation_enrollments e set next_run_at = now(), updated_at = now()
        from campaign_recipients r
       where r.id = ${args.recipientId} and e.contact_id = r.contact_id and e.team_id = ${args.teamId}
         and e.status = 'active' and (e.wait_event = ${args.kind} or (e.wait_event = 'reply' and ${args.kind} = 'button'))
    `);
  } catch (err) {
    console.error("whatsapp_journey_wake_failed", { error: err instanceof Error ? err.message : String(err) });
  }
}

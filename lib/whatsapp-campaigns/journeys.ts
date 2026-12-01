import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAutomations, type WaAutomationRow } from "@/lib/db/schema";

import { getOrCreateCampaign, loadApprovedTemplate, queueContacts } from "./automation-send";
import {
  evalCondition,
  eventKindFor,
  flattenJourney,
  indexJourney,
  type IndexedStep,
  type JourneyConfig,
  type JourneyFacts,
} from "./journey-config";
import { phoneKey } from "./phone";
import type { ContactLike } from "./variables";

/**
 * The journey engine, run on every campaign tick (called from runAutomations).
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
};

const toDate = (v: Date | string | null): Date | null => (v == null ? null : v instanceof Date ? v : new Date(v));

async function loadFacts(teamId: string, contactId: string, since: Date, tags: string[]): Promise<JourneyFacts> {
  const rows = (await getDb().execute(sql`
    select e.kind, e.detail
      from wa_recipient_events e join campaign_recipients r on r.id = e.recipient_id
     where e.team_id = ${teamId} and r.contact_id = ${contactId} and e.at >= ${since.toISOString()}::timestamptz
  `)) as unknown as { kind: string; detail: string | null }[];
  return { events: rows.map((r) => ({ kind: r.kind, detail: r.detail })), tags };
}

async function runOneJourney(a: WaAutomationRow, out: JourneyRunSummary): Promise<void> {
  const db = getDb();
  const cfg = a.config as unknown as JourneyConfig;
  if (!cfg?.steps?.length || !cfg.tag) return;
  const index = indexJourney(cfg.steps);
  const firstId = cfg.steps[0].id;
  const sendNumber = new Map(flattenJourney(cfg.steps).filter((s) => s.type === "send").map((s, i) => [s.id, i + 1]));

  /* 1. enrol: opted-in contacts in the list that are not enrolled yet */
  const enrolled = (await db.execute(sql`
    insert into wa_automation_enrollments (automation_id, team_id, contact_id, occurrence, step_index, node_id, next_run_at, status)
    select ${a.id}, ${a.teamId}, c.id, '', 0, ${firstId}, now(), 'active'
      from contacts c
     where c.team_id = ${a.teamId} and c.is_deleted = false and c.wa_opt_in_status = 'opted_in'
       and c.tags @> ${JSON.stringify([cfg.tag])}::jsonb
       and (${cfg.enrolExisting} or coalesce(c.updated_at, c.created_at) >= ${(a.activatedAt ?? new Date()).toISOString()}::timestamptz)
    on conflict (automation_id, contact_id, occurrence) do nothing
    returning id
  `)) as unknown as unknown[];
  out.enrolled += enrolled.length;

  /* 2. take the customers whose step is due (claimed with a short lease) */
  const due = (await db.execute(sql`
    update wa_automation_enrollments e
       set next_run_at = now() + interval '10 minutes', updated_at = now()
     where e.id in (
       select id from wa_automation_enrollments
        where automation_id = ${a.id} and status = 'active' and next_run_at <= now()
        order by next_run_at limit 100 for update skip locked)
    returning e.id, e.contact_id, e.node_id, e.wait_deadline, e.wait_started_at, e.wait_event, e.enrolled_at
  `)) as unknown as EnrolmentRow[];
  if (due.length === 0) return;
  const [{ t }] = (await db.execute(sql`select now() as t`)) as unknown as { t: Date | string }[];
  const dbNow = toDate(t)!;

  for (const e of due) {
    try {
      await processEnrolment(a, cfg, index, sendNumber, e, dbNow, out);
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
  if (contact.status !== "opted_in") return void (await exit("opted out"));
  const digits = phoneKey(contact.phone);
  if (!digits) return void (await exit("no valid phone number"));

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

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const node = nodeId ? index.get(nodeId) : undefined;
    if (!node) return void (await exit("journey changed"));
    const step = node.step;

    switch (step.type) {
      case "send": {
        const tpl = await loadApprovedTemplate(a.teamId, step.templateId);
        if (!tpl) return; // template not approved right now: the lease expires and it is tried again
        const campaignId = await getOrCreateCampaign({
          teamId: a.teamId, automationId: a.id, key: `node-${step.id}`,
          name: `${a.name} · message ${sendNumber.get(step.id) ?? ""}`.trim(),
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
        if (!waitDeadline || !waitStartedAt) {
          const until = new Date(now.getTime() + step.hours * 3_600_000);
          await patch(sql`wait_started_at = ${now.toISOString()}::timestamptz, wait_deadline = ${until.toISOString()}::timestamptz, wait_event = ${eventKindFor(step.condition)}, next_run_at = ${until.toISOString()}::timestamptz`);
          return;
        }
        // Only what the customer did AFTER the wait began counts.
        const facts = await loadFacts(a.teamId, e.contact_id, waitStartedAt, contact.tags ?? []);
        if (evalCondition(step.condition, facts)) {
          await record(step.id, "reacted");
          if (!(await goto(node.yesFirst))) return;
        } else if (waitDeadline <= now) {
          await record(step.id, "timed_out");
          if (!(await goto(node.noFirst))) return;
        } else {
          return void (await sleepUntil(waitDeadline));
        }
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

export async function runJourneys(): Promise<JourneyRunSummary> {
  const out: JourneyRunSummary = { enrolled: 0, advanced: 0, exited: 0 };
  const active = await getDb()
    .select()
    .from(waAutomations)
    .where(and(eq(waAutomations.kind, "journey"), eq(waAutomations.status, "active"), eq(waAutomations.isDeleted, false)))
    .limit(200);
  for (const a of active) {
    try {
      await runOneJourney(a, out);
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
         and e.status = 'active' and e.wait_event = ${args.kind}
    `);
  } catch (err) {
    console.error("whatsapp_journey_wake_failed", { error: err instanceof Error ? err.message : String(err) });
  }
}

import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAutomations } from "@/lib/db/schema";

import { resolveAudience } from "./audience";
import type { DripConfig, ReminderConfig } from "./automation-config";
import { occursOn, parseContactDate, reminderDue } from "./dates";
import { phoneKey } from "./phone";
import { getOrCreateCampaign, loadApprovedTemplate, queueContacts } from "./automation-send";
import { runJourneys } from "./journeys";
import { readField, type ContactLike } from "./variables";

/**
 * The automation engine, run on every campaign tick (/api/cron/whatsapp-campaigns).
 *
 * Reminders and drips never send anything themselves. They put recipients into ordinary
 * `campaigns` rows (campaigns.automation_id), and the existing sender does the rest - so
 * opt-outs are re-checked at send time, failures retry, "unknown" is never re-sent, and the
 * reports / "retry failed" work for automated sends exactly as for a campaign you launched.
 *
 *  - A reminder campaign is one per day (key "2026-12-31"); a drip campaign is one per step
 *    (key "step-0", "step-1" ...). Recipients are unique per campaign, which together with
 *    the unique enrolment row is what stops a customer getting the same reminder or step twice.
 *  - Appending a recipient to a campaign that already finished puts it back to SENDING.
 */

export type AutomationRunSummary = {
  reminders: number;
  remindersQueued: number;
  dripsEnrolled: number;
  dripsAdvanced: number;
  dripsExited: number;
  journeysEnrolled: number;
  journeysAdvanced: number;
  journeysExited: number;
};

/* ───────────────────────────── reminders ───────────────────────────── */

async function runReminders(now: Date, out: AutomationRunSummary) {
  const db = getDb();
  const active = await db
    .select()
    .from(waAutomations)
    .where(and(eq(waAutomations.kind, "reminder"), eq(waAutomations.status, "active"), eq(waAutomations.isDeleted, false)))
    .limit(200);

  for (const a of active) {
    try {
      const cfg = a.config as ReminderConfig;
      const due = reminderDue(cfg, now);
      if (!due.due || cfg.lastRun === due.occurrence) continue;
      out.reminders++;

      const tpl = await loadApprovedTemplate(a.teamId, cfg.templateId);
      if (!tpl) continue; // template not approved right now: try again next tick

      const audience = await resolveAudience(a.teamId, { tags: cfg.tags ?? [] });
      const matches = audience.eligible.filter((c) => {
        const p = parseContactDate(readField(c, cfg.dateField), cfg.dateFormat);
        return p !== null && occursOn(p, due.eventDate, cfg.repeat);
      });

      let queuedHere = 0;
      if (matches.length > 0) {
        // Claim each contact for today; only NEW claims are sent (a re-run finds none).
        const claimed = (await db.execute(sql`
          insert into wa_automation_enrollments (automation_id, team_id, contact_id, occurrence, status)
          select ${a.id}, ${a.teamId}, x.id::uuid, ${due.occurrence}, 'completed'
            from jsonb_array_elements_text(${JSON.stringify(matches.map((m) => m.id))}::jsonb) as x(id)
          on conflict (automation_id, contact_id, occurrence) do nothing
          returning contact_id
        `)) as unknown as { contact_id: string }[];
        const fresh = new Set(claimed.map((r) => r.contact_id));
        const toSend = matches.filter((m) => fresh.has(m.id));
        if (toSend.length > 0) {
          const campaignId = await getOrCreateCampaign({
            teamId: a.teamId, automationId: a.id, key: due.occurrence,
            name: `${a.name} · ${due.occurrence}`, tpl, mapping: cfg.mapping, headerMediaUrl: cfg.headerMediaUrl, createdBy: a.createdBy,
          });
          queuedHere = await queueContacts({ campaignId, tpl, mapping: cfg.mapping, headerMediaUrl: cfg.headerMediaUrl, contacts: toSend });
        }
      }
      out.remindersQueued += queuedHere;
      // Fired for today (even if nobody matched): do not rescan the contact list every minute.
      await db.execute(sql`update wa_automations set config = jsonb_set(config, '{lastRun}', to_jsonb(${due.occurrence}::text)), updated_at = now() where id = ${a.id}`);
    } catch (e) {
      console.error("whatsapp_reminder_failed", { automationId: a.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
}

/* ───────────────────────────── drips ───────────────────────────── */

type EnrolmentRow = { id: string; contact_id: string; step_index: number };

async function runDrips(out: AutomationRunSummary) {
  const db = getDb();
  const active = await db
    .select()
    .from(waAutomations)
    .where(and(eq(waAutomations.kind, "drip"), eq(waAutomations.status, "active"), eq(waAutomations.isDeleted, false)))
    .limit(200);

  for (const a of active) {
    try {
      const cfg = a.config as DripConfig;
      if (!cfg.steps?.length || !cfg.tag) continue;

      /* 1. enrol: opted-in contacts in the list that are not enrolled yet */
      const enrolled = (await db.execute(sql`
        insert into wa_automation_enrollments (automation_id, team_id, contact_id, occurrence, step_index, next_run_at, status)
        select ${a.id}, ${a.teamId}, c.id, '', 0, now() + make_interval(hours => ${Math.max(0, cfg.steps[0].delayHours)}), 'active'
          from contacts c
         where c.team_id = ${a.teamId} and c.is_deleted = false and c.wa_opt_in_status = 'opted_in'
           and c.tags @> ${JSON.stringify([cfg.tag])}::jsonb
           and (${cfg.enrolExisting} or coalesce(c.updated_at, c.created_at) >= ${(a.activatedAt ?? new Date()).toISOString()}::timestamptz)
        on conflict (automation_id, contact_id, occurrence) do nothing
        returning id
      `)) as unknown as unknown[];
      out.dripsEnrolled += enrolled.length;

      /* 2. advance enrolments whose next step is due (claimed with a short lease) */
      const due = (await db.execute(sql`
        update wa_automation_enrollments e
           set next_run_at = now() + interval '10 minutes', updated_at = now()
         where e.id in (
           select id from wa_automation_enrollments
            where automation_id = ${a.id} and status = 'active' and next_run_at <= now()
            order by next_run_at limit 100 for update skip locked)
        returning e.id, e.contact_id, e.step_index
      `)) as unknown as EnrolmentRow[];

      for (const e of due) {
        const exit = async (reason: string) => {
          await db.execute(sql`update wa_automation_enrollments set status = 'exited', exit_reason = ${reason}, next_run_at = null, updated_at = now() where id = ${e.id}`);
          out.dripsExited++;
        };

        const [contact] = (await db.execute(sql`
          select id, name, phone, email, country, metadata, wa_opt_in_status as status, is_deleted as deleted
            from contacts where id = ${e.contact_id} and team_id = ${a.teamId}
        `)) as unknown as (ContactLike & { id: string; status: string; deleted: boolean })[];
        if (!contact || contact.deleted) { await exit("contact removed"); continue; }
        if (contact.status !== "opted_in") { await exit("opted out"); continue; }
        const digits = phoneKey(contact.phone);
        if (!digits) { await exit("no valid phone number"); continue; }

        if (cfg.exitOnReply || cfg.exitOnClick) {
          const [hit] = (await db.execute(sql`
            select
              bool_or(r.replied_at is not null) as replied,
              bool_or(r.clicked_at is not null) as clicked
              from campaign_recipients r join campaigns c on c.id = r.campaign_id
             where c.automation_id = ${a.id} and r.contact_id = ${e.contact_id}
          `)) as unknown as { replied: boolean | null; clicked: boolean | null }[];
          if (cfg.exitOnReply && hit?.replied) { await exit("replied"); continue; }
          if (cfg.exitOnClick && hit?.clicked) { await exit("clicked"); continue; }
        }

        const step = cfg.steps[e.step_index];
        if (!step) { await exit("sequence changed"); continue; }
        const tpl = await loadApprovedTemplate(a.teamId, step.templateId);
        if (!tpl) continue; // template not approved now: the lease expires and it is retried

        const campaignId = await getOrCreateCampaign({
          teamId: a.teamId, automationId: a.id, key: `step-${e.step_index}`,
          name: `${a.name} · message ${e.step_index + 1}`, tpl, mapping: step.mapping, headerMediaUrl: step.headerMediaUrl, createdBy: a.createdBy,
        });
        await queueContacts({ campaignId, tpl, mapping: step.mapping, headerMediaUrl: step.headerMediaUrl, contacts: [{ ...contact, digits }] });

        const next = cfg.steps[e.step_index + 1];
        if (next) {
          await db.execute(sql`update wa_automation_enrollments set step_index = ${e.step_index + 1}, next_run_at = now() + make_interval(hours => ${Math.max(0, next.delayHours)}), updated_at = now() where id = ${e.id}`);
        } else {
          await db.execute(sql`update wa_automation_enrollments set status = 'completed', next_run_at = null, updated_at = now() where id = ${e.id}`);
        }
        out.dripsAdvanced++;
      }
    } catch (err) {
      console.error("whatsapp_drip_failed", { automationId: a.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
}

export async function runAutomations(now = new Date()): Promise<AutomationRunSummary> {
  const out: AutomationRunSummary = { reminders: 0, remindersQueued: 0, dripsEnrolled: 0, dripsAdvanced: 0, dripsExited: 0, journeysEnrolled: 0, journeysAdvanced: 0, journeysExited: 0 };
  await runReminders(now, out);
  await runDrips(out);
  try {
    const j = await runJourneys(now);
    out.journeysEnrolled = j.enrolled;
    out.journeysAdvanced = j.advanced;
    out.journeysExited = j.exited;
  } catch (e) {
    // Journeys must never stop reminders, drips or the send queue.
    console.error("whatsapp_journeys_failed", { error: e instanceof Error ? e.message : String(e) });
  }
  return out;
}

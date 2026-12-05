import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";

import type { JourneyConfig } from "./journey-config";

/** Everything the journey report shows, as plain serialisable data. */
export type JourneyReport = {
  id: string;
  name: string;
  status: "draft" | "active" | "paused";
  config: JourneyConfig;
  people: { total: number; active: number; completed: number; exited: number };
  /** Why customers stopped early: "opted out", "contact removed" ... */
  exitReasons: { reason: string; count: number }[];
  /** Per step id: how many customers passed it, which way they went, how many are there right now. */
  steps: Record<string, { outcomes: Record<string, number>; here: number; entered: number }>;
  /** Per message step id: the ordinary campaign report for that message. */
  messages: Record<string, { campaignId: string; sent: number; delivered: number; read: number; clicked: number; replied: number; failed: number }>;
  recent: { contactName: string; phone: string; status: string; exitReason: string | null; where: string | null; lastNode: string | null; lastOutcome: string | null; lastAt: string | null; enrolledAt: string }[];
};

const n = (v: unknown) => Number(v ?? 0);

export async function getJourneyReport(teamId: string, id: string): Promise<JourneyReport | null> {
  const db = getDb();
  const [a] = (await db.execute(sql`
    select id, name, status, config from wa_automations
     where id = ${id} and team_id = ${teamId} and kind = 'journey' and is_deleted = false limit 1
  `)) as unknown as { id: string; name: string; status: JourneyReport["status"]; config: JourneyConfig }[];
  if (!a) return null;

  const [hist, here, people, reasons, camps, recent] = await Promise.all([
    db.execute(sql`select node_id, outcome, count(*)::int as c from wa_journey_steps where automation_id = ${id} group by node_id, outcome`),
    db.execute(sql`select node_id, count(*)::int as c from wa_automation_enrollments where automation_id = ${id} and status = 'active' group by node_id`),
    db.execute(sql`
      select count(*)::int as total,
             count(*) filter (where status = 'active')::int as active,
             count(*) filter (where status = 'completed')::int as completed,
             count(*) filter (where status = 'exited')::int as exited
        from wa_automation_enrollments where automation_id = ${id}`),
    db.execute(sql`
      select coalesce(exit_reason, 'stopped') as reason, count(*)::int as c
        from wa_automation_enrollments where automation_id = ${id} and status = 'exited' group by 1 order by 2 desc`),
    db.execute(sql`
      select c.id, c.automation_key as key,
             coalesce((c.stats->>'sent')::int, 0) as sent, coalesce((c.stats->>'delivered')::int, 0) as delivered,
             coalesce((c.stats->>'read')::int, 0) as read, coalesce((c.stats->>'clicked')::int, 0) as clicked,
             coalesce((c.stats->>'replied')::int, 0) as replied, coalesce((c.stats->>'failed')::int, 0) as failed
        from campaigns c where c.automation_id = ${id} and c.is_deleted = false`),
    db.execute(sql`
      select coalesce(ct.name, '') as name, coalesce(ct.phone, '') as phone, e.status, e.exit_reason, e.node_id, e.enrolled_at,
             h.node_id as last_node, h.outcome as last_outcome, h.at as last_at
        from wa_automation_enrollments e
        join contacts ct on ct.id = e.contact_id
        left join lateral (select node_id, outcome, at from wa_journey_steps s where s.enrollment_id = e.id order by at desc limit 1) h on true
       where e.automation_id = ${id}
       order by e.enrolled_at desc limit 50`),
  ]);

  const steps: JourneyReport["steps"] = {};
  const slot = (node: string) => (steps[node] ??= { outcomes: {}, here: 0, entered: 0 });
  for (const r of hist as unknown as { node_id: string; outcome: string; c: number }[]) slot(r.node_id).outcomes[r.outcome] = n(r.c);
  for (const r of here as unknown as { node_id: string | null; c: number }[]) if (r.node_id) slot(r.node_id).here = n(r.c);
  // "Entered" = customers who passed the step (each is recorded with exactly one outcome per step) plus
  // those on it right now.
  for (const s of Object.values(steps)) {
    const passed = Object.values(s.outcomes).reduce((x, y) => x + y, 0);
    s.entered = passed + s.here;
  }

  const messages: JourneyReport["messages"] = {};
  for (const r of camps as unknown as Record<string, unknown>[]) {
    const key = String(r.key ?? "");
    if (!key.startsWith("node-")) continue;
    // One campaign per run ("node-a@2026-12-31", "node-a~1"): add them up per message, linking the latest.
    const m = (messages[key.slice(5).split(/[@~]/)[0]] ??= { campaignId: "", sent: 0, delivered: 0, read: 0, clicked: 0, replied: 0, failed: 0 });
    if (String(r.id) > m.campaignId) m.campaignId = String(r.id);
    for (const k of ["sent", "delivered", "read", "clicked", "replied", "failed"] as const) m[k] += n(r[k]);
  }

  const p = (people as unknown as Record<string, unknown>[])[0] ?? {};
  return {
    id: a.id,
    name: a.name,
    status: a.status,
    config: a.config,
    people: { total: n(p.total), active: n(p.active), completed: n(p.completed), exited: n(p.exited) },
    exitReasons: (reasons as unknown as { reason: string; c: number }[]).map((r) => ({ reason: r.reason, count: n(r.c) })),
    steps,
    messages,
    recent: (recent as unknown as Record<string, unknown>[]).map((r) => ({
      contactName: String(r.name ?? ""),
      phone: String(r.phone ?? ""),
      status: String(r.status),
      exitReason: r.exit_reason ? String(r.exit_reason) : null,
      where: r.node_id ? String(r.node_id) : null,
      lastNode: r.last_node ? String(r.last_node) : null,
      lastOutcome: r.last_outcome ? String(r.last_outcome) : null,
      lastAt: r.last_at ? new Date(r.last_at as string | Date).toISOString() : null,
      enrolledAt: new Date(r.enrolled_at as string | Date).toISOString(),
    })),
  };
}

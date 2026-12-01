import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAutomations } from "@/lib/db/schema";

export type AutomationListItem = {
  id: string;
  kind: "reminder" | "drip" | "journey";
  name: string;
  status: "draft" | "active" | "paused";
  config: Record<string, unknown>;
  createdAt: string;
  /** Messages the automation has sent so far, and how they did. */
  stats: { total: number; sent: number; delivered: number; read: number; clicked: number; failed: number };
  /** Drips: people at each state. */
  people: { active: number; completed: number; exited: number };
  /** The most recent step/day report, for "View report". */
  lastCampaignId: string | null;
};

export async function getAutomations(teamId: string): Promise<AutomationListItem[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(waAutomations)
    .where(and(eq(waAutomations.teamId, teamId), eq(waAutomations.isDeleted, false)))
    .orderBy(desc(waAutomations.createdAt))
    .limit(200);
  if (rows.length === 0) return [];

  const stats = (await db.execute(sql`
    select c.automation_id as id,
           coalesce(sum((c.stats->>'total')::int), 0)::int as total,
           coalesce(sum((c.stats->>'sent')::int), 0)::int as sent,
           coalesce(sum((c.stats->>'delivered')::int), 0)::int as delivered,
           coalesce(sum((c.stats->>'read')::int), 0)::int as read,
           coalesce(sum((c.stats->>'clicked')::int), 0)::int as clicked,
           coalesce(sum((c.stats->>'failed')::int), 0)::int as failed,
           (array_agg(c.id order by c.created_at desc))[1] as last_campaign
      from campaigns c
     where c.team_id = ${teamId} and c.automation_id is not null and c.is_deleted = false
     group by c.automation_id
  `)) as unknown as Record<string, unknown>[];
  const people = (await db.execute(sql`
    select automation_id as id,
           count(*) filter (where status = 'active')::int as active,
           count(*) filter (where status = 'completed')::int as completed,
           count(*) filter (where status = 'exited')::int as exited
      from wa_automation_enrollments where team_id = ${teamId} group by automation_id
  `)) as unknown as Record<string, unknown>[];

  const sBy = new Map(stats.map((r) => [String(r.id), r]));
  const pBy = new Map(people.map((r) => [String(r.id), r]));
  const n = (v: unknown) => Number(v ?? 0);
  return rows.map((a) => {
    const s = sBy.get(a.id);
    const p = pBy.get(a.id);
    return {
      id: a.id,
      kind: a.kind,
      name: a.name,
      status: a.status,
      config: (a.config ?? {}) as Record<string, unknown>,
      createdAt: a.createdAt.toISOString(),
      stats: { total: n(s?.total), sent: n(s?.sent), delivered: n(s?.delivered), read: n(s?.read), clicked: n(s?.clicked), failed: n(s?.failed) },
      people: { active: n(p?.active), completed: n(p?.completed), exited: n(p?.exited) },
      lastCampaignId: s?.last_campaign ? String(s.last_campaign) : null,
    };
  });
}

export async function getAutomation(teamId: string, id: string) {
  const [a] = await getDb()
    .select()
    .from(waAutomations)
    .where(and(eq(waAutomations.id, id), eq(waAutomations.teamId, teamId), eq(waAutomations.isDeleted, false)))
    .limit(1);
  return a ?? null;
}

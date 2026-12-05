import "server-only";

import { redirect } from "next/navigation";
import { createElement, type ReactNode } from "react";
import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { requireRoutePermission } from "@/lib/access/route-guard";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import { getDb } from "@/lib/db";
import { campaigns, waTemplates } from "@/lib/db/schema";

import { listWhatsAppConnections } from "./connection";

/**
 * Page-level guard shared by every WhatsApp Campaigns page: route permission ->
 * signed in -> a business selected. Returns either what the page needs or a
 * ready-made node to render instead (pick a business). Server actions re-check all of this themselves (see ./guard.ts).
 */
export async function getWaPageContext(): Promise<
  { ok: true; teamId: string; businessName: string } | { ok: false; node: ReactNode }
> {
  await requireRoutePermission("/dashboard/marketing");
  const auth = await getDashboardAuthSession();
  if (!auth) redirect("/auth/login");

  const teamId = auth.teamState.initialSelectedTeamId ?? null;
  if (!teamId) {
    return {
      ok: false,
      node: createElement(
        "div",
        { className: "rounded-[20px] border border-border bg-card p-8 text-sm text-muted-foreground" },
        "Select a business from the switcher to use WhatsApp Campaigns.",
      ),
    };
  }

  const businessName =
    auth.teamState.teams.find((t) => t.id === teamId)?.name ?? "Your business";
  return { ok: true, teamId, businessName };
}

export async function getTemplatesForTeam(teamId: string) {
  return getDb()
    .select()
    .from(waTemplates)
    .where(and(eq(waTemplates.teamId, teamId), eq(waTemplates.isDeleted, false)))
    .orderBy(desc(waTemplates.updatedAt), desc(waTemplates.createdAt));
}

export async function getTemplateForTeam(teamId: string, id: string) {
  const [row] = await getDb()
    .select()
    .from(waTemplates)
    .where(
      and(eq(waTemplates.id, id), eq(waTemplates.teamId, teamId), eq(waTemplates.isDeleted, false)),
    )
    .limit(1);
  return row ?? null;
}

export async function getConnectionOptions(teamId: string) {
  const all = await listWhatsAppConnections(teamId);
  return all.map((c) => ({
    id: c.id,
    label: c.displayName ? `${c.displayName} (${c.phoneNumberId})` : `WhatsApp number ${c.phoneNumberId}`,
    usable: c.usable,
    problem: c.problem,
  }));
}

/** Counts for the hub page. */
export async function getHubCounts(teamId: string) {
  const db = getDb();
  const [t] = await db
    .select({
      total: sql<number>`count(*)::int`,
      approved: sql<number>`count(*) filter (where ${waTemplates.status} = 'APPROVED')::int`,
    })
    .from(waTemplates)
    .where(and(eq(waTemplates.teamId, teamId), eq(waTemplates.isDeleted, false)));
  const [c] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(campaigns)
    .where(
      and(eq(campaigns.teamId, teamId), eq(campaigns.channel, "WHATSAPP"), eq(campaigns.isDeleted, false), isNull(campaigns.automationId)),
    );
  return {
    templates: t?.total ?? 0,
    approvedTemplates: t?.approved ?? 0,
    campaigns: c?.total ?? 0,
  };
}

/** How many (non-deleted) campaigns have used each template. */
export async function getTemplateUsage(teamId: string): Promise<Map<string, number>> {
  const rows = await getDb()
    .select({ id: campaigns.waTemplateId, n: sql<number>`count(*)::int` })
    .from(campaigns)
    .where(and(eq(campaigns.teamId, teamId), eq(campaigns.channel, "WHATSAPP"), eq(campaigns.isDeleted, false)))
    .groupBy(campaigns.waTemplateId);
  return new Map(rows.filter((r) => r.id).map((r) => [r.id as string, r.n]));
}

/** Names of the custom contact columns (from CSV imports), e.g. "birthday", "renewal". */
export async function getCustomFieldNames(teamId: string): Promise<string[]> {
  const rows = (await getDb().execute(sql`
    select distinct k as name
      from contacts c, jsonb_object_keys(coalesce(c.metadata -> 'wa_custom', '{}'::jsonb)) as k
     where c.team_id = ${teamId} and c.is_deleted = false
     order by 1 limit 100
  `)) as unknown as { name: string }[];
  return rows.map((r) => r.name);
}

/** Approved templates, in the shape the automation wizards need. */
export async function getApprovedTemplates(teamId: string) {
  const rows = await getTemplatesForTeam(teamId);
  return rows
    .filter((t) => t.status === "APPROVED")
    .map((t) => ({ id: t.id, name: t.name, language: t.language, category: t.category, components: t.components, connectionId: t.connectionId }));
}

import "server-only";

import { randomBytes } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { campaignRecipients, campaigns, waTemplates } from "@/lib/db/schema";

import { refreshCampaignStats } from "./sender";
import { summarizeComponents, type ComponentsSummary } from "./template-schema";
import { mappingSlots, resolveSendValues, storedVariables, type ContactLike, type VariableMapping } from "./variables";

/**
 * Shared by the automations (reminders, drips) and journeys: load an approved template and put recipients
 * into an ordinary `campaigns` row (campaigns.automation_id / automation_key), so the existing sender does
 * the sending and every report works unchanged.
 */

export type LoadedTemplate = { id: string; connectionId: string; summary: ComponentsSummary };

export async function loadApprovedTemplate(teamId: string, templateId: string): Promise<LoadedTemplate | null> {
  const [t] = await getDb()
    .select()
    .from(waTemplates)
    .where(
      and(eq(waTemplates.id, templateId), eq(waTemplates.teamId, teamId), eq(waTemplates.isDeleted, false), eq(waTemplates.status, "APPROVED")),
    )
    .limit(1);
  return t ? { id: t.id, connectionId: t.connectionId, summary: summarizeComponents(t.components) } : null;
}

export function linkTargetsFrom(mapping: VariableMapping, summary: ComponentsSummary): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of mappingSlots(summary)) {
    if (s.kind === "link") out[s.key.replace("link_", "")] = mapping[s.key]?.value ?? "";
  }
  return out;
}

export async function getOrCreateCampaign(args: {
  teamId: string;
  automationId: string;
  key: string;
  name: string;
  tpl: LoadedTemplate;
  mapping: VariableMapping;
  headerMediaUrl?: string;
  createdBy: string | null;
}): Promise<string> {
  const db = getDb();
  await db
    .insert(campaigns)
    .values({
      teamId: args.teamId,
      name: args.name,
      channel: "WHATSAPP",
      status: "SENDING",
      body: args.tpl.summary.bodyText || "Automated message",
      waConnectionId: args.tpl.connectionId,
      waTemplateId: args.tpl.id,
      variableMapping: { ...args.mapping, ...(args.headerMediaUrl ? { headerMediaUrl: { type: "text", value: args.headerMediaUrl } } : {}) },
      linkTargets: linkTargetsFrom(args.mapping, args.tpl.summary),
      automationId: args.automationId,
      automationKey: args.key,
      startedAt: new Date(),
      createdBy: args.createdBy,
    })
    .onConflictDoNothing();
  const [c] = await db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(and(eq(campaigns.automationId, args.automationId), eq(campaigns.automationKey, args.key)))
    .limit(1);
  return c.id;
}

/** Queue one message per contact into a campaign; returns how many were queued (not skipped). */
export async function queueContacts(args: {
  campaignId: string;
  tpl: LoadedTemplate;
  mapping: VariableMapping;
  headerMediaUrl?: string;
  contacts: (ContactLike & { id: string; digits: string })[];
}): Promise<number> {
  if (args.contacts.length === 0) return 0;
  let queued = 0;
  const hasLinks = mappingSlots(args.tpl.summary).some((s) => s.kind === "link");
  const rows: (typeof campaignRecipients.$inferInsert)[] = args.contacts.map((c) => {
    const token = randomBytes(10).toString("hex");
    const r = resolveSendValues(args.mapping, args.tpl.summary, c, args.headerMediaUrl, token);
    if (!r.ok) {
      return { campaignId: args.campaignId, contactId: c.id, toAddress: c.digits, status: "skipped", error: `No value for: ${r.missing.join(", ")}.` };
    }
    queued++;
    return {
      campaignId: args.campaignId,
      contactId: c.id,
      toAddress: c.digits,
      status: "queued",
      linkToken: hasLinks ? token : null,
      templateVariables: storedVariables(r.values),
    };
  });
  const db = getDb();
  await db.insert(campaignRecipients).values(rows).onConflictDoNothing();
  // A campaign that already finished must pick the new recipients up.
  await db
    .update(campaigns)
    .set({ status: "SENDING", completedAt: null, updatedAt: new Date() })
    .where(and(eq(campaigns.id, args.campaignId), sql`${campaigns.status} in ('SENT','FAILED')`));
  await refreshCampaignStats(args.campaignId);
  return queued;
}

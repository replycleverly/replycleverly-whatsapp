"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAutomations, waSettings, waTemplates } from "@/lib/db/schema";

import {
  validateDripConfig,
  validateReminderConfig,
  type DripConfig,
  type ReminderConfig,
} from "./automation-config";
import { cleanTagList } from "./csv";
import { requireWaAccess, type ActionResult } from "./guard";
import { MAX_CUSTOM_REPLY } from "./unsubscribe";
import { summarizeComponents } from "./template-schema";
import { mappingSlots, type VariableMapping } from "./variables";

const PATH = "/dashboard/marketing/whatsapp/automations";

function httpsOk(v: string | undefined): boolean {
  try {
    return new URL((v ?? "").trim()).protocol === "https:";
  } catch {
    return false;
  }
}

/** The template must exist, belong to this business and be approved; every blank must be filled. */
async function checkStep(
  teamId: string,
  label: string,
  templateId: string,
  mapping: VariableMapping,
  headerMediaUrl: string | undefined,
): Promise<{ error: string } | { connectionId: string }> {
  const [t] = await getDb()
    .select()
    .from(waTemplates)
    .where(and(eq(waTemplates.id, templateId), eq(waTemplates.teamId, teamId), eq(waTemplates.isDeleted, false)))
    .limit(1);
  if (!t) return { error: `${label}: that template wasn't found.` };
  if (t.status !== "APPROVED") return { error: `${label}: only approved templates can be automated. Wait for Meta to approve it.` };
  const summary = summarizeComponents(t.components);
  if (summary.unsupportedReason) return { error: `${label}: ${summary.unsupportedReason}` };
  if (summary.buttons.some((b) => b.type === "CATALOG" || b.type === "MPM")) {
    return { error: `${label}: catalog and multi-product templates need products chosen for each send, so they can't be used in automations yet. Send them from a campaign.` };
  }
  if (summary.lto || summary.carousel) {
    return { error: `${label}: offer and carousel templates have an end date or fixed pictures per send, so they can't be used in automations. Use a normal message template.` };
  }
  for (const s of mappingSlots(summary)) {
    const v = mapping[s.key]?.value?.trim();
    if (!v) {
      if (s.optional) continue;
      return { error: `${label}: choose a value for “${s.label}”.` };
    }
    if (s.kind === "link" && !httpsOk(v)) return { error: `${label}: “${s.label}” needs a full address starting with https://` };
  }
  if (["IMAGE", "VIDEO", "DOCUMENT"].includes(summary.headerFormat) && !httpsOk(headerMediaUrl)) {
    return { error: `${label}: this template has a ${summary.headerFormat.toLowerCase()} header - paste the https:// link to the file.` };
  }
  return { connectionId: t.connectionId };
}

async function owned(teamId: string, id: string, kind?: "reminder" | "drip") {
  const [a] = await getDb()
    .select()
    .from(waAutomations)
    .where(
      and(
        eq(waAutomations.id, id),
        eq(waAutomations.teamId, teamId),
        eq(waAutomations.isDeleted, false),
        kind ? eq(waAutomations.kind, kind) : undefined,
      ),
    )
    .limit(1);
  return a ?? null;
}

async function save(args: {
  kind: "reminder" | "drip";
  automationId?: string | null;
  name: string;
  config: ReminderConfig | DripConfig;
  connectionId: string;
  activate: boolean;
}): Promise<ActionResult<{ automationId: string; status: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId, agentId } = g.ctx;
  const name = args.name.trim();
  if (!name) return { error: "Give it a name." };

  const db = getDb();
  const existing = args.automationId ? await owned(teamId, args.automationId, args.kind) : null;
  if (args.automationId && !existing) return { error: "That automation wasn't found." };

  const now = new Date();
  const status = args.activate ? "active" : (existing?.status ?? "draft");
  // Keep the original "switched on" moment across pause/resume: contacts added while it was
  // paused are still picked up when it resumes. Stamped with the DATABASE clock (now()), because
  // the engine compares it with contacts.updated_at, also written by the database - an app-server
  // clock a little ahead would otherwise skip contacts added right after switching on.
  const activatedAt = args.activate ? (existing?.activatedAt ?? sql`now()`) : (existing?.activatedAt ?? null);
  // Preserve engine bookkeeping (a reminder's last run) across edits.
  const prior = (existing?.config ?? {}) as { lastRun?: string };
  const config = args.kind === "reminder" ? { ...args.config, ...(prior.lastRun ? { lastRun: prior.lastRun } : {}) } : args.config;

  if (existing) {
    await db
      .update(waAutomations)
      .set({ name, config, connectionId: args.connectionId, status, activatedAt, updatedAt: now })
      .where(and(eq(waAutomations.id, existing.id), eq(waAutomations.teamId, teamId)));
    revalidatePath(PATH);
    return { success: true, automationId: existing.id, status };
  }
  const [row] = await db
    .insert(waAutomations)
    .values({ teamId, connectionId: args.connectionId, kind: args.kind, name, status, config, activatedAt, createdBy: agentId })
    .returning({ id: waAutomations.id });
  revalidatePath(PATH);
  return { success: true, automationId: row.id, status };
}

export async function saveReminderAction(input: {
  automationId?: string | null;
  name: string;
  config: ReminderConfig;
  activate: boolean;
}): Promise<ActionResult<{ automationId: string; status: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const c: ReminderConfig = {
    ...input.config,
    tags: cleanTagList(input.config.tags, 30),
    dateField: input.config.dateField.trim(),
    daysBefore: Math.trunc(Number(input.config.daysBefore) || 0),
  };
  const problems = validateReminderConfig(c);
  if (problems.length) return { error: problems[0] };
  const step = await checkStep(g.ctx.teamId, "The message", c.templateId, c.mapping, c.headerMediaUrl);
  if ("error" in step) return step;
  return save({ kind: "reminder", automationId: input.automationId, name: input.name, config: c, connectionId: step.connectionId, activate: input.activate });
}

export async function saveDripAction(input: {
  automationId?: string | null;
  name: string;
  config: DripConfig;
  activate: boolean;
}): Promise<ActionResult<{ automationId: string; status: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const c: DripConfig = { ...input.config, tag: input.config.tag.trim(), steps: input.config.steps.map((s) => ({ ...s, delayHours: Math.trunc(Number(s.delayHours) || 0) })) };
  const problems = validateDripConfig(c);
  if (problems.length) return { error: problems[0] };
  let connectionId = "";
  for (let i = 0; i < c.steps.length; i++) {
    const step = await checkStep(g.ctx.teamId, `Message ${i + 1}`, c.steps[i].templateId, c.steps[i].mapping, c.steps[i].headerMediaUrl);
    if ("error" in step) return step;
    if (connectionId && connectionId !== step.connectionId) {
      return { error: "All messages in a sequence must use templates from the same WhatsApp number." };
    }
    connectionId = step.connectionId;
  }
  return save({ kind: "drip", automationId: input.automationId, name: input.name, config: c, connectionId, activate: input.activate });
}

export async function setAutomationStatusAction(id: string, status: "active" | "paused"): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const a = await owned(g.ctx.teamId, id);
  if (!a) return { error: "That automation wasn't found." };
  if (a.status === "draft" && status === "paused") return { error: "It hasn't been switched on yet." };
  await getDb()
    .update(waAutomations)
    .set({ status, activatedAt: status === "active" ? (a.activatedAt ?? sql`now()`) : a.activatedAt, updatedAt: new Date() })
    .where(eq(waAutomations.id, a.id));
  revalidatePath(PATH);
  return { success: true };
}

export async function deleteAutomationAction(id: string): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const a = await owned(g.ctx.teamId, id);
  if (!a) return { error: "That automation wasn't found." };
  const db = getDb();
  await db
    .update(waAutomations)
    .set({ isDeleted: true, deletedAt: new Date(), status: "paused", updatedAt: new Date() })
    .where(eq(waAutomations.id, a.id));
  // Anything it had queued but not yet sent must never go out.
  await db.execute(sql`
    update campaign_recipients r set status = 'skipped', error = 'Automation deleted.'
      from campaigns c where r.campaign_id = c.id and c.automation_id = ${a.id} and r.status = 'queued'
  `);
  revalidatePath(PATH);
  return { success: true };
}

/** The STOP confirmation reply: on/off and optional custom wording. */
export async function saveWaSettingsAction(input: {
  unsubscribeReplyEnabled: boolean;
  unsubscribeReplyText: string;
}): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const text = input.unsubscribeReplyText.trim().slice(0, MAX_CUSTOM_REPLY) || null;
  await getDb()
    .insert(waSettings)
    .values({ teamId: g.ctx.teamId, unsubscribeReplyEnabled: input.unsubscribeReplyEnabled, unsubscribeReplyText: text, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: waSettings.teamId,
      set: { unsubscribeReplyEnabled: input.unsubscribeReplyEnabled, unsubscribeReplyText: text, updatedAt: new Date() },
    });
  revalidatePath(PATH);
  return { success: true };
}

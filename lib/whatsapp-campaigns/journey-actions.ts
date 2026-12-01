"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAutomations } from "@/lib/db/schema";

import { checkStep } from "./automation-checks";
import { requireWaAccess, type ActionResult } from "./guard";
import { flattenJourney, validateJourneyConfig, type JourneyConfig, type JourneyStep } from "./journey-config";

const PATH = "/dashboard/marketing/whatsapp/automations";

/** Trim what the person typed, and drop anything that isn't part of a step (the client is not trusted). */
function clean(steps: JourneyStep[]): JourneyStep[] {
  return steps.map((s): JourneyStep => {
    switch (s.type) {
      case "send":
        return { id: String(s.id), type: "send", templateId: String(s.templateId ?? ""), mapping: s.mapping ?? {}, ...(s.headerMediaUrl ? { headerMediaUrl: String(s.headerMediaUrl).trim() } : {}) };
      case "wait":
        return { id: String(s.id), type: "wait", hours: Math.trunc(Number(s.hours) || 0) };
      case "wait_for":
        return {
          id: String(s.id), type: "wait_for", hours: Math.trunc(Number(s.hours) || 0),
          condition: s.condition.kind === "button" ? { kind: "button", label: String(s.condition.label ?? "").trim() } : { kind: s.condition.kind === "link" || s.condition.kind === "form" || s.condition.kind === "cart" ? s.condition.kind : "reply" },
          yes: clean(s.yes ?? []), no: clean(s.no ?? []),
        };
      case "branch":
        return {
          id: String(s.id), type: "branch",
          condition: s.condition.kind === "tag" ? { kind: "tag", tag: String(s.condition.tag ?? "").trim() }
            : s.condition.kind === "button" ? { kind: "button", label: String(s.condition.label ?? "").trim() }
            : { kind: s.condition.kind === "link" || s.condition.kind === "form" || s.condition.kind === "cart" ? s.condition.kind : "reply" },
          yes: clean(s.yes ?? []), no: clean(s.no ?? []),
        };
      case "tag":
        return { id: String(s.id), type: "tag", action: s.action === "remove" ? "remove" : "add", tag: String(s.tag ?? "").trim() };
      default:
        return { id: String(s.id), type: "end" };
    }
  });
}

export async function saveJourneyAction(input: {
  automationId?: string | null;
  name: string;
  config: JourneyConfig;
  activate: boolean;
}): Promise<ActionResult<{ automationId: string; status: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId, agentId } = g.ctx;
  const name = input.name.trim();
  if (!name) return { error: "Give the journey a name." };

  const config: JourneyConfig = { tag: String(input.config.tag ?? "").trim(), enrolExisting: input.config.enrolExisting === true, steps: clean(input.config.steps ?? []) };
  const problems = validateJourneyConfig(config);
  if (problems.length) return { error: problems[0] };

  // Every message step: the template must exist, be approved and have all its blanks filled.
  let connectionId = "";
  let n = 0;
  for (const s of flattenJourney(config.steps)) {
    if (s.type !== "send") continue;
    n++;
    const step = await checkStep(teamId, `Message ${n}`, s.templateId, s.mapping, s.headerMediaUrl);
    if ("error" in step) return step;
    if (connectionId && connectionId !== step.connectionId) return { error: "All messages in a journey must use templates from the same WhatsApp number." };
    connectionId = step.connectionId;
  }

  const db = getDb();
  const [existing] = input.automationId
    ? await db
        .select()
        .from(waAutomations)
        .where(and(eq(waAutomations.id, input.automationId), eq(waAutomations.teamId, teamId), eq(waAutomations.kind, "journey"), eq(waAutomations.isDeleted, false)))
        .limit(1)
    : [];
  if (input.automationId && !existing) return { error: "That journey wasn't found." };

  const status = input.activate ? "active" : (existing?.status ?? "draft");
  // Kept across pause/resume; stamped with the DATABASE clock (the engine compares it with contacts.updated_at).
  const activatedAt = input.activate ? (existing?.activatedAt ?? sql`now()`) : (existing?.activatedAt ?? null);

  if (existing) {
    await db
      .update(waAutomations)
      .set({ name, config, connectionId, status, activatedAt, updatedAt: new Date() })
      .where(and(eq(waAutomations.id, existing.id), eq(waAutomations.teamId, teamId)));
    revalidatePath(PATH);
    return { success: true, automationId: existing.id, status };
  }
  const [row] = await db
    .insert(waAutomations)
    .values({ teamId, connectionId, kind: "journey", name, status, config, activatedAt, createdBy: agentId })
    .returning({ id: waAutomations.id });
  revalidatePath(PATH);
  return { success: true, automationId: row.id, status };
}

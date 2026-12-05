"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAutomations } from "@/lib/db/schema";

import { listWhatsAppConnections } from "./connection";
import { requireWaAccess, type ActionResult } from "./guard";
import { checkJourney } from "./journey-check";
import { MAX_BUTTON_PATHS, MAX_DESCRIPTION, MAX_JOURNEY_STEPS, MAX_NOTE_LENGTH, cleanKeywords, flattenJourney, type JourneyConfig, type JourneyStart, type JourneyStep } from "./journey-config";

const PATH = "/dashboard/marketing/whatsapp/automations";

/** Trim what the person typed, and drop anything that isn't part of a step (the client is not trusted). */
function clean(steps: JourneyStep[]): JourneyStep[] {
  return steps.map((s): JourneyStep => {
    switch (s.type) {
      case "send":
        return { id: String(s.id), type: "send", templateId: String(s.templateId ?? ""), mapping: s.mapping ?? {}, ...(s.headerMediaUrl ? { headerMediaUrl: String(s.headerMediaUrl).trim() } : {}), ...(s.variant === "form" || s.variant === "cards" ? { variant: s.variant } : {}) };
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
      case "buttons":
        return {
          id: String(s.id), type: "buttons", hours: Math.trunc(Number(s.hours) || 0),
          paths: (s.paths ?? []).slice(0, MAX_BUTTON_PATHS).map((p) => ({ id: String(p.id), label: String(p.label ?? "").trim(), steps: clean(p.steps ?? []) })),
          no: clean(s.no ?? []),
        };
      case "notify":
        return { id: String(s.id), type: "notify", note: String(s.note ?? "").trim().slice(0, MAX_NOTE_LENGTH) };
      case "tag":
        return { id: String(s.id), type: "tag", action: s.action === "remove" ? "remove" : "add", tag: String(s.tag ?? "").trim() };
      default:
        return { id: String(s.id), type: "end" };
    }
  });
}

function cleanStart(s: JourneyStart | undefined): JourneyStart {
  if (s?.type === "message") return { type: "message", keywords: cleanKeywords(s.keywords) };
  if (s?.type !== "date") return { type: "list" };
  return {
    type: "date",
    dateField: String(s.dateField ?? "").trim(),
    dateFormat: s.dateFormat === "MDY" ? "MDY" : "DMY",
    repeat: s.repeat === "once" ? "once" : "yearly",
    daysBefore: Math.trunc(Number(s.daysBefore) || 0),
    sendTime: String(s.sendTime ?? "").trim(),
  };
}

/** Card positions: only for cards that exist, only sensible numbers. */
function cleanLayout(layout: JourneyConfig["layout"], steps: JourneyStep[]): JourneyConfig["layout"] {
  const ids = new Set(flattenJourney(steps).map((s) => s.id));
  const kept = Object.entries(layout ?? {}).flatMap(([id, v]) => {
    const y = typeof v === "number" && Number.isFinite(v) ? Math.max(-5000, Math.min(5000, Math.round(v))) : 0;
    return ids.has(id) && y !== 0 ? [[id, y] as const] : [];
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

function cleanConfig(c: JourneyConfig): JourneyConfig {
  const text = (v: unknown) => String(v ?? "").trim();
  const optional = {
    description: text(c.description).slice(0, MAX_DESCRIPTION),
    startAt: text(c.startAt),
    endAt: text(c.endAt),
    sendFrom: text(c.sendFrom),
    sendTo: text(c.sendTo),
    connectionId: text(c.connectionId),
  };
  const steps = clean(c.steps ?? []);
  const layout = cleanLayout(c.layout, steps);
  return {
    ...(layout ? { layout } : {}),
    tag: text(c.tag),
    enrolExisting: c.enrolExisting === true,
    steps,
    start: cleanStart(c.start),
    timezone: text(c.timezone) || "UTC",
    onEnd: c.onEnd === "finish" ? "finish" : "stop",
    stopOnReply: c.stopOnReply === true,
    stopOnClick: c.stopOnClick === true,
    reentry: c.reentry === true,
    ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v)),
  };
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

  const config = cleanConfig(input.config);
  if (flattenJourney(config.steps).length > MAX_JOURNEY_STEPS) return { error: `A journey can have at most ${MAX_JOURNEY_STEPS} steps.` };

  if (config.connectionId) {
    const numbers = await listWhatsAppConnections(teamId);
    if (!numbers.some((n) => n.id === config.connectionId)) delete config.connectionId;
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
  // A draft may be saved half-built; anything that is (or has been) on must be complete.
  let connectionId: string | null = config.connectionId ?? existing?.connectionId ?? null;
  if (status !== "draft") {
    const checked = await checkJourney(teamId, config, existing?.id);
    if ("error" in checked) return checked;
    connectionId = checked.connectionId;
  }
  // The date start's "already ran today" mark survives an edit.
  const lastRun = (existing?.config as JourneyConfig | undefined)?.lastRun;
  const stored: JourneyConfig = { ...config, ...(lastRun ? { lastRun } : {}) };
  // Kept across pause/resume; stamped with the DATABASE clock (the engine compares it with contacts.updated_at).
  const activatedAt = input.activate ? (existing?.activatedAt ?? sql`now()`) : (existing?.activatedAt ?? null);

  if (existing) {
    await db
      .update(waAutomations)
      .set({ name, config: stored, connectionId, status, activatedAt, updatedAt: new Date() })
      .where(and(eq(waAutomations.id, existing.id), eq(waAutomations.teamId, teamId)));
    revalidatePath(PATH);
    return { success: true, automationId: existing.id, status };
  }
  const [row] = await db
    .insert(waAutomations)
    .values({ teamId, connectionId, kind: "journey", name, status, config: stored, activatedAt, createdBy: agentId })
    .returning({ id: waAutomations.id });
  revalidatePath(PATH);
  return { success: true, automationId: row.id, status };
}

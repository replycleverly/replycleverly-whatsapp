import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waFlows, type WaFlowRow } from "@/lib/db/schema";

import { emptyFlowForm, type WaFlowForm } from "./flow-schema";

/** The stored builder form, with any missing piece filled from the defaults (older rows, hand edits). */
export function readFlowForm(raw: unknown): WaFlowForm {
  const base = emptyFlowForm();
  if (!raw || typeof raw !== "object") return base;
  const f = raw as Partial<WaFlowForm>;
  return {
    name: typeof f.name === "string" ? f.name : base.name,
    category: f.category ?? base.category,
    title: typeof f.title === "string" ? f.title : base.title,
    heading: typeof f.heading === "string" ? f.heading : "",
    intro: typeof f.intro === "string" ? f.intro : "",
    submitLabel: typeof f.submitLabel === "string" ? f.submitLabel : base.submitLabel,
    fields: Array.isArray(f.fields)
      ? f.fields.map((x) => ({
          id: String(x.id ?? ""),
          type: x.type ?? "text",
          label: String(x.label ?? ""),
          required: x.required !== false,
          helper: String(x.helper ?? ""),
          options: Array.isArray(x.options) ? x.options.map(String) : [],
        }))
      : base.fields,
  };
}

export async function getFlowsForTeam(teamId: string): Promise<WaFlowRow[]> {
  return getDb()
    .select()
    .from(waFlows)
    .where(and(eq(waFlows.teamId, teamId), eq(waFlows.isDeleted, false)))
    .orderBy(desc(waFlows.updatedAt), desc(waFlows.createdAt));
}

export async function getFlowForTeam(teamId: string, id: string): Promise<WaFlowRow | null> {
  const [row] = await getDb()
    .select()
    .from(waFlows)
    .where(and(eq(waFlows.id, id), eq(waFlows.teamId, teamId), eq(waFlows.isDeleted, false)))
    .limit(1);
  return row ?? null;
}

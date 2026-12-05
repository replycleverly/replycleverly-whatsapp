import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waTemplates } from "@/lib/db/schema";

import { summarizeComponents } from "./template-schema";
import { mappingSlots, parseProductSections, type VariableMapping } from "./variables";

/** Checks shared by drips and journeys before a message step is saved. */

function httpsOk(v: string | undefined): boolean {
  try {
    return new URL((v ?? "").trim()).protocol === "https:";
  } catch {
    return false;
  }
}

/** The template must exist, belong to this business and be approved; every blank must be filled. */
export async function checkStep(
  teamId: string,
  label: string,
  templateId: string,
  mapping: VariableMapping,
  headerMediaUrl: string | undefined,
  /** Journeys may send carousel and catalogue templates: their pictures and products are chosen on the card. */
  allow: { cards?: boolean } = {},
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
  if (!allow.cards && summary.buttons.some((b) => b.type === "CATALOG" || b.type === "MPM")) {
    return { error: `${label}: catalog and multi-product templates need products chosen for each send, so they can't be used in automations yet. Send them from a campaign.` };
  }
  if (summary.lto || (!allow.cards && summary.carousel)) {
    return { error: `${label}: offer and carousel templates have an end date or fixed pictures per send, so they can't be used in automations. Use a normal message template.` };
  }
  for (const s of mappingSlots(summary)) {
    const v = mapping[s.key]?.value?.trim();
    if (!v) {
      if (s.optional) continue;
      return { error: `${label}: choose a value for “${s.label}”.` };
    }
    if ((s.kind === "link" || s.kind === "cardmedia") && !httpsOk(v)) return { error: `${label}: “${s.label}” needs a full address starting with https://` };
    if (s.kind === "sections") {
      const parsed = parseProductSections(v);
      if (!parsed.ok) return { error: `${label}: ${parsed.error}` };
    }
  }
  if (["IMAGE", "VIDEO", "DOCUMENT"].includes(summary.headerFormat) && !httpsOk(headerMediaUrl)) {
    return { error: `${label}: this template has a ${summary.headerFormat.toLowerCase()} header - paste the https:// link to the file.` };
  }
  return { connectionId: t.connectionId };
}

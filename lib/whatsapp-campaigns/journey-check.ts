import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waAutomations, waTemplates } from "@/lib/db/schema";

import { checkStep } from "./automation-checks";
import { cleanKeywords, flattenJourney, matchesKeyword, newPersonProblem, startOf, validateJourneyConfig, type JourneyConfig } from "./journey-config";
import { reactionProblems, templateAbilities, templateQuickReplies } from "./journey-reactions";
import { zonedTime } from "./journey-schedule";

/**
 * Everything that must be true before a journey may be on. Used when it is published or saved while on, and
 * when it is switched on from the list, so a half-built draft can never start sending.
 */
export async function checkJourney(teamId: string, config: JourneyConfig, journeyId?: string): Promise<{ error: string } | { connectionId: string }> {
  const problems = validateJourneyConfig(config);
  if (problems.length) return { error: problems[0] };
  const end = zonedTime(config.endAt, config.timezone || "UTC");
  if (end && end.getTime() <= Date.now()) return { error: "The end date has already passed. Change it in the journey settings." };

  // Every message step: the template must exist, be approved and have all its blanks filled.
  let connectionId = "";
  let n = 0;
  for (const s of flattenJourney(config.steps)) {
    if (s.type !== "send") continue;
    n++;
    const step = await checkStep(teamId, `Message ${n}`, s.templateId, s.mapping, s.headerMediaUrl, { cards: true });
    if ("error" in step) return step;
    const unnamed = startOf(config).type === "message" ? newPersonProblem(s.mapping) : null;
    if (unnamed) return { error: `Message ${n}: ${unnamed}` };
    if (connectionId && connectionId !== step.connectionId) return { error: "All messages in a journey must use templates from the same WhatsApp number." };
    connectionId = step.connectionId;
  }
  if (config.connectionId && connectionId !== config.connectionId) {
    return { error: "A message uses a template from another WhatsApp number than the one chosen in the journey settings." };
  }
  // A step waiting for a tap, link, Flow or cart needs an earlier message that offers it.
  const used = flattenJourney(config.steps).flatMap((s) => (s.type === "send" ? [s.templateId] : []));
  const rows = await getDb()
    .select({ id: waTemplates.id, components: waTemplates.components })
    .from(waTemplates)
    .where(and(eq(waTemplates.teamId, teamId), inArray(waTemplates.id, used)));
  const abilities = new Map(rows.map((r) => [r.id, templateAbilities(r.components)]));
  const replies = new Map(rows.map((r) => [r.id, templateQuickReplies(r.components)]));
  const [reaction] = reactionProblems(config.steps, (id) => abilities.get(id) ?? null, (id) => replies.get(id) ?? []).values();
  if (reaction) return { error: reaction };

  // One message must not start two journeys: their words may not overlap on the same number.
  const start = startOf(config);
  if (start.type === "message") {
    const others = await getDb()
      .select({ id: waAutomations.id, name: waAutomations.name, config: waAutomations.config })
      .from(waAutomations)
      .where(and(
        eq(waAutomations.teamId, teamId),
        eq(waAutomations.connectionId, connectionId),
        eq(waAutomations.kind, "journey"),
        eq(waAutomations.status, "active"),
        eq(waAutomations.isDeleted, false),
      ));
    for (const other of others) {
      const theirs = startOf(other.config as unknown as JourneyConfig);
      if (other.id === journeyId || theirs.type !== "message") continue;
      const word = cleanKeywords(start.keywords).find((w) => matchesKeyword(w, theirs.keywords) || theirs.keywords.some((t) => matchesKeyword(t, [w])));
      if (word) return { error: `“${word}” would also start your journey “${other.name}” on this number. Use a different word, or pause that journey.` };
    }
  }
  return { connectionId };
}

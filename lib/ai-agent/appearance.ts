import "server-only";

import { and, asc, eq } from "drizzle-orm";

import type { getDb } from "@/lib/db";
import { chatbotScripts, teams } from "@/lib/db/schema";

/**
 * Resolve a team by its widget token (chatbot_scripts.widget_token) — the
 * single auth token for all public widget endpoints. Returns null when the
 * token doesn't match an active script row on an active team.
 */
export async function resolveTeamIdByWidgetToken(
  db: ReturnType<typeof getDb>,
  widgetToken: string,
): Promise<string | null> {
  const [row] = await db
    .select({ teamId: chatbotScripts.teamId })
    .from(chatbotScripts)
    .innerJoin(teams, eq(teams.id, chatbotScripts.teamId))
    .where(
      and(
        eq(chatbotScripts.widgetToken, widgetToken),
        eq(chatbotScripts.isActive, true),
        eq(teams.isDeleted, false),
        // Platform lifecycle (the admin app suspends one business by writing
        // teams.status). The widget worker refuses the same token, so without
        // this the widget stops rendering while these AI endpoints keep
        // answering for a suspended business.
        eq(teams.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return row?.teamId ?? null;
}

/**
 * Widget appearance lives on the team's chatbot_scripts row (the widget embed
 * registry) — the same source the widget worker renders from. Returns the
 * appearance jsonb of the team's primary active script, or null when the team
 * has no script row / no saved appearance yet.
 */
export async function getTeamWidgetAppearance(
  db: ReturnType<typeof getDb>,
  teamId: string,
): Promise<Record<string, unknown> | null> {
  const [script] = await db
    .select({ appearance: chatbotScripts.appearance })
    .from(chatbotScripts)
    .where(
      and(eq(chatbotScripts.teamId, teamId), eq(chatbotScripts.isActive, true)),
    )
    .orderBy(asc(chatbotScripts.createdAt))
    .limit(1);
  const appearance = script?.appearance;
  return appearance && typeof appearance === "object" && !Array.isArray(appearance)
    ? (appearance as Record<string, unknown>)
    : null;
}

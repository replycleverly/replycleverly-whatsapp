import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { chatbotScripts, teams } from "@/lib/db/schema";
import { validateRequestedTeamId } from "@/lib/team/validation";

// The widget CDN URL is environment-derived; re-exported for the test page.
export { WIDGET_CDN_URL } from "./widget-cdn";

export type WidgetTesterContext = {
  teamId: string;
  widgetId: string;
  /** teams.name — the business the widget belongs to. */
  businessName: string;
  /** chatbot_scripts.name — this embed's label. */
  widgetName: string;
  /** chatbot_scripts.widget_token — the identifier the live embed loads with. */
  widgetToken: string;
  isActive: boolean;
  allowedDomains: string[];
};

/**
 * Resolve the live embed context for the chat-widget test harness. Validates
 * that the signed-in user may access the requested team (org/team scoping) and
 * that the widget (chatbot_scripts row) belongs to that team. Returns null when
 * the team is out of scope or the widget id doesn't match a row on that team —
 * both surface as a generic "not found" so we never leak cross-tenant details.
 */
export async function resolveWidgetTesterContext(
  teamId: string,
  widgetId: string,
): Promise<WidgetTesterContext | null> {
  if (!isDbConfigured()) {
    return null;
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return null;
  }

  const db = getDb();
  const [row] = await db
    .select({
      widgetName: chatbotScripts.name,
      widgetToken: chatbotScripts.widgetToken,
      isActive: chatbotScripts.isActive,
      allowedDomains: chatbotScripts.allowedDomains,
      businessName: teams.name,
    })
    .from(chatbotScripts)
    .innerJoin(teams, eq(teams.id, chatbotScripts.teamId))
    .where(
      and(
        eq(chatbotScripts.id, widgetId),
        eq(chatbotScripts.teamId, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!row) {
    return null;
  }

  return {
    teamId,
    widgetId,
    businessName: row.businessName,
    widgetName: row.widgetName,
    widgetToken: row.widgetToken,
    isActive: row.isActive,
    allowedDomains: row.allowedDomains ?? [],
  };
}

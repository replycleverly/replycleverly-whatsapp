import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { cannedResponses, teams } from "@/lib/db/schema";
import { canEditMembersTab } from "@/lib/business/team-detail/permissions";
import { getTeamDetailAccessContext } from "@/lib/business/team-detail/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";

import type {
  CannedResponse,
  CannedResponsesPageData,
  CannedResponsesPageError,
} from "./types";

function mapResponse(
  row: typeof cannedResponses.$inferSelect,
): CannedResponse {
  return {
    id: row.id,
    shortcut: row.shortcut,
    title: row.title,
    content: row.content,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Active (non-deleted) canned responses for a team. */
export async function getTeamCannedResponses(
  teamId: string,
): Promise<CannedResponse[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(cannedResponses)
    .where(
      and(
        eq(cannedResponses.teamId, teamId),
        eq(cannedResponses.isDeleted, false),
      ),
    )
    .orderBy(asc(cannedResponses.shortcut));

  return rows.map(mapResponse);
}

export async function getCannedResponsesPageData(
  teamId: string,
): Promise<CannedResponsesPageData | CannedResponsesPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const accessResult = await getTeamDetailAccessContext(teamScope.teamId);
  if (!accessResult.ok) {
    return { message: accessResult.error, denied: true };
  }

  const db = getDb();
  const [teamRow, responses] = await Promise.all([
    db
      .select({ name: teams.name })
      .from(teams)
      .where(eq(teams.id, teamScope.teamId))
      .limit(1),
    getTeamCannedResponses(teamScope.teamId),
  ]);

  return {
    teamId: teamScope.teamId,
    teamName: teamRow[0]?.name ?? "this business",
    responses,
    canManage: canEditMembersTab(accessResult.access),
  };
}

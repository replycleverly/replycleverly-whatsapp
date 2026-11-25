import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { conversationLabels, teams } from "@/lib/db/schema";
import { canEditMembersTab } from "@/lib/business/team-detail/permissions";
import { getTeamDetailAccessContext } from "@/lib/business/team-detail/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";

import type {
  ConversationLabel,
  LabelsPageData,
  LabelsPageError,
} from "./types";

function mapLabel(row: typeof conversationLabels.$inferSelect): ConversationLabel {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    aiHint: row.aiHint,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    createdByAi: row.createdByAi,
    needsReview: row.createdByAi && row.reviewedAt === null,
  };
}

/** Active (non-deleted) labels for a team. Used by both settings + conversations UI. */
export async function getTeamLabels(
  teamId: string,
): Promise<ConversationLabel[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(conversationLabels)
    .where(
      and(
        eq(conversationLabels.teamId, teamId),
        eq(conversationLabels.isDeleted, false),
      ),
    )
    .orderBy(asc(conversationLabels.name));

  return rows.map(mapLabel);
}

export async function getLabelsPageData(
  teamId: string,
): Promise<LabelsPageData | LabelsPageError> {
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
  const [teamRow, labels] = await Promise.all([
    db
      .select({
        name: teams.name,
        aiLabelCreationEnabled: teams.isAiLabelCreationEnabled,
      })
      .from(teams)
      .where(eq(teams.id, teamScope.teamId))
      .limit(1),
    getTeamLabels(teamScope.teamId),
  ]);

  return {
    teamId: teamScope.teamId,
    teamName: teamRow[0]?.name ?? "this business",
    labels,
    canManage: canEditMembersTab(accessResult.access),
    aiLabelCreationEnabled: teamRow[0]?.aiLabelCreationEnabled ?? false,
  };
}

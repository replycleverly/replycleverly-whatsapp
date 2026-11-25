import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { ticketClosingReasons, teams } from "@/lib/db/schema";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { validateRequestedTeamId } from "@/lib/team/validation";

import type {
  TicketClosingReason,
  TicketClosingReasonsPageData,
  TicketClosingReasonsPageError,
} from "./types";

/** Previous hardcoded list — used only to seed a team's first reasons. */
const DEFAULT_TICKET_CLOSING_REASONS = [
  "Resolved",
  "Duplicate",
  "No response",
  "Spam / Not relevant",
  "Other",
];

/** Guideline, not a hard cap — the settings UI warns past this but still allows adding. */
export const TICKET_CLOSING_REASONS_SOFT_LIMIT = 15;

const UNIQUE_VIOLATION = "23505";

function mapReason(
  row: typeof ticketClosingReasons.$inferSelect,
): TicketClosingReason {
  return {
    id: row.id,
    label: row.label,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

async function selectActiveReasons(
  teamId: string,
): Promise<(typeof ticketClosingReasons.$inferSelect)[]> {
  const db = getDb();
  return db
    .select()
    .from(ticketClosingReasons)
    .where(
      and(
        eq(ticketClosingReasons.teamId, teamId),
        eq(ticketClosingReasons.isDeleted, false),
        eq(ticketClosingReasons.isActive, true),
      ),
    )
    .orderBy(asc(ticketClosingReasons.createdAt));
}

/**
 * Active closing reasons for a team. Lazily seeds the legacy default list on
 * first use so a team never sees an empty close-ticket dropdown — this
 * covers both brand-new teams and any created before this feature shipped.
 */
export async function getTeamTicketClosingReasons(
  teamId: string,
): Promise<TicketClosingReason[]> {
  const existing = await selectActiveReasons(teamId);
  if (existing.length > 0) return existing.map(mapReason);

  const db = getDb();
  try {
    await db.insert(ticketClosingReasons).values(
      DEFAULT_TICKET_CLOSING_REASONS.map((label) => ({
        teamId,
        label,
      })),
    );
  } catch (err) {
    // Another concurrent request already seeded this team — ignore the race.
    if ((err as { code?: string } | null)?.code !== UNIQUE_VIOLATION) throw err;
  }

  return (await selectActiveReasons(teamId)).map(mapReason);
}

export async function getTicketClosingReasonsPageData(
  teamId: string,
): Promise<TicketClosingReasonsPageData | TicketClosingReasonsPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  if (!(await hasPermissionSlug("ai_setup.view"))) {
    return {
      message: "You do not have permission to view closing reasons.",
      denied: true,
    };
  }

  const db = getDb();
  const [teamRow, reasons] = await Promise.all([
    db
      .select({ name: teams.name })
      .from(teams)
      .where(eq(teams.id, teamScope.teamId))
      .limit(1),
    getTeamTicketClosingReasons(teamScope.teamId),
  ]);

  return {
    teamId: teamScope.teamId,
    teamName: teamRow[0]?.name ?? "this business",
    reasons,
    canManage: await hasPermissionSlug("ai_setup.manage"),
    softLimit: TICKET_CLOSING_REASONS_SOFT_LIMIT,
  };
}

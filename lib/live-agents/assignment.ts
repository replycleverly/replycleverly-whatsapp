import "server-only";

import { and, eq, inArray, isNotNull, or } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  agentGroupMembers,
  teams,
  userProfile,
  userTeamAssignments,
} from "@/lib/db/schema";

/**
 * Is there at least one agent who could take a chat for this team right now?
 *
 * Conversations are never assigned automatically — an agent claims them from
 * the Unassigned inbox — so this answers only the admission question: may an
 * escalation join the waiting queue, or must it go straight to a ticket?
 *
 * Eligibility is derived from the source-of-truth tables:
 *   - agent_role set + (ORG-level user → serves every team, or a
 *     user_team_assignments row with is_agent for THIS team)
 *   - user_profile.agent_availability_status = AVAILABLE (the agent's own
 *     declared preference, global across teams)
 *
 * There is no capacity check: an agent's open-chat count never makes them
 * unreachable, because nothing is pushed onto them.
 *
 * Note: AVAILABLE is a declared preference. True socket liveness is owned by
 * the chat worker's TeamPresence DO — callers that must not queue behind a
 * disconnected agent should also check the worker's availability endpoint.
 */
export async function hasAvailableAgent(
  teamId: string,
  /** Narrow to active members of this agent group (groups narrow, never grant). */
  groupId?: string | null,
): Promise<boolean> {
  const db = getDb();

  const rows = await db
    .select({ agentId: userProfile.id })
    .from(userProfile)
    .where(
      and(
        isNotNull(userProfile.agentRole),
        eq(userProfile.isActive, true),
        eq(userProfile.status, "ACTIVE"),
        eq(userProfile.agentAvailabilityStatus, "AVAILABLE"),
        // Same tenant as the team. ORG-level means "every team in their own
        // org", so without this the ORG branch below reaches into every other
        // tenant — and a team whose own agents are all offline would be told
        // someone is available, queueing a chat nobody can claim until the
        // watchdog times it out into a ticket.
        inArray(
          userProfile.orgId,
          db
            .select({ id: teams.orgId })
            .from(teams)
            .where(eq(teams.id, teamId)),
        ),
        // ORG-level agents serve every team; TEAM-level agents serve the
        // teams they are enrolled on (user_team_assignments.is_agent).
        or(
          eq(userProfile.userLevel, "ORG"),
          inArray(
            userProfile.id,
            db
              .select({ id: userTeamAssignments.userId })
              .from(userTeamAssignments)
              .where(
                and(
                  eq(userTeamAssignments.teamId, teamId),
                  eq(userTeamAssignments.isAgent, true),
                ),
              ),
          ),
        ),
        ...(groupId
          ? [
              inArray(
                userProfile.id,
                db
                  .select({ id: agentGroupMembers.userId })
                  .from(agentGroupMembers)
                  .where(
                    and(
                      eq(agentGroupMembers.agentGroupId, groupId),
                      eq(agentGroupMembers.isActive, true),
                    ),
                  ),
              ),
            ]
          : []),
      ),
    )
    .limit(1);

  return rows.length > 0;
}

/**
 * The teams this user may open a presence websocket for.
 *
 * This is the dashboard-side mirror of `authorizeAgentForPresence` in the chat
 * worker (workers/rc-widget-websocket/utils/agents.ts) — the gate that decides
 * whether `/presence/{teamId}` accepts the handshake. Keep the two in sync:
 * anything this returns that the worker would reject leaves the client in a
 * reconnect loop it can never win, because a rejected handshake reaches the
 * browser as a bare close code 1006 with no status to branch on.
 *
 * Deliberately NOT filtered on agent_availability_status: an AWAY or OFFLINE
 * agent still holds a presence socket (that is how they get the queue alert
 * that brings them back), and the worker does not filter on it either.
 */
export async function getPresenceEligibleTeamIds(
  userId: string,
): Promise<string[]> {
  // Fails closed — no database, no socket. This runs in the dashboard layout,
  // which must still render without one.
  if (!isDbConfigured()) return [];

  const db = getDb();

  const rows = await db
    .select({ teamId: teams.id })
    .from(teams)
    .innerJoin(
      userProfile,
      and(
        eq(userProfile.id, userId),
        isNotNull(userProfile.agentRole),
        eq(userProfile.isActive, true),
        eq(userProfile.status, "ACTIVE"),
        // Same tenant as the team — 'ORG' below means every team in the
        // agent's OWN org, not every other tenant's.
        eq(userProfile.orgId, teams.orgId),
      ),
    )
    .where(
      and(
        eq(teams.isActive, true),
        eq(teams.status, "ACTIVE"),
        or(
          eq(userProfile.userLevel, "ORG"),
          inArray(
            teams.id,
            db
              .select({ id: userTeamAssignments.teamId })
              .from(userTeamAssignments)
              .where(
                and(
                  eq(userTeamAssignments.userId, userId),
                  eq(userTeamAssignments.isAgent, true),
                ),
              ),
          ),
        ),
      ),
    );

  return rows.map((row) => row.teamId);
}

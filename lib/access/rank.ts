import "server-only";

import { eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { organizations, userProfile } from "@/lib/db/schema";

/**
 * Tenant rank model: org owner > admin > member.
 *  - owner  : organizations.owner_id — untouchable from the tenant dashboard
 *             (managed only by the platform admin panel).
 *  - admin  : user_profile.is_admin — holds every permission (short-circuited
 *             in the permission checks) but may only be MANAGED by the owner.
 *  - member : everyone else.
 */
export type OrgRank = "owner" | "admin" | "member";

/** Resolve one user's rank within an org. */
export async function resolveOrgRank(
  orgId: string,
  userId: string,
): Promise<OrgRank> {
  const db = getDb();
  const [[org], [profile]] = await Promise.all([
    db
      .select({ ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1),
    db
      .select({ isAdmin: userProfile.isAdmin })
      .from(userProfile)
      .where(eq(userProfile.id, userId))
      .limit(1),
  ]);
  if (org?.ownerId === userId) return "owner";
  return profile?.isAdmin ? "admin" : "member";
}

/**
 * Rank rules for actions that TARGET another user's account (make/remove
 * agent, block, deactivate, password reset, member removal):
 *  1. Nobody may act on their own account (no self-block/disable).
 *  2. The org owner cannot be targeted from the tenant dashboard at all.
 *  3. Admin accounts may only be managed by the org owner (no admin-to-admin).
 * Returns a user-facing error message, or null when the action is allowed.
 */
export async function guardRankedTarget(
  orgId: string,
  callerId: string,
  targetId: string,
): Promise<string | null> {
  if (callerId === targetId) {
    return "You cannot perform this action on your own account.";
  }

  const db = getDb();
  const [[org], profiles] = await Promise.all([
    db
      .select({ ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1),
    db
      .select({ id: userProfile.id, isAdmin: userProfile.isAdmin })
      .from(userProfile)
      .where(inArray(userProfile.id, [callerId, targetId])),
  ]);

  const rankOf = (id: string): OrgRank => {
    if (org?.ownerId === id) return "owner";
    return profiles.find((p) => p.id === id)?.isAdmin ? "admin" : "member";
  };

  if (rankOf(targetId) === "owner") {
    return "The organization owner's account can only be managed by the platform team.";
  }
  if (rankOf(targetId) === "admin" && rankOf(callerId) !== "owner") {
    return "Only the organization owner can manage admin accounts.";
  }
  return null;
}

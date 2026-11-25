import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { cache } from "react";
import { UserLevel } from "@/lib/constants";
import { organizations, teams, userProfile, userTeamAssignments } from "@/lib/db/schema";
import { getDb, isDbConfigured } from "@/lib/db";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";
import {
  type BusinessAccessContext,
  canAccessBusinessPage,
  canCreateTeam,
  canDeleteTeam,
  canEditOrganization,
  canMutateTeam,
  canToggleTeamActive,
  canToggleTeamChannels,
  canViewTeamDetail,
} from "./permissions";
import type {
  BusinessFallbackData,
  BusinessPageData,
  BusinessPageError,
  BusinessTeamRow,
} from "./types";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import type { BusinessPermissionSlug } from "./constants";
import {
  expandPermissionSlugs,
  loadRolePermissionSlugsForOrgMember,
  loadRolePermissionSlugsForAllTeams,
} from "./permission-slugs";
import { getVendorClientLimitState } from "./vendor-client-limit";
import { validateActiveTeamInOrg } from "@/lib/team/validation";
import {
  ADMIN_SUSPENDED_STATUS,
  TEAM_SUSPENDED_BY_ADMIN_MESSAGE,
} from "@/lib/team/suspension";
import { getAssignedActiveTeams } from "@/lib/team/queries";

type UserProfileRow = {
  id: string;
  org_id: string | null;
  email_id: string;
  user_level: "ORG" | "TEAM";
  is_admin: boolean;
};

/**
 * Request-deduplicated access context.
 *
 * The cached function takes POSITIONAL primitives on purpose: React `cache()`
 * compares arguments with Object.is, so an object literal — which every caller
 * writes — would be a fresh reference each time and never hit. The exported
 * wrapper below keeps the readable named-argument API.
 */
const loadBusinessAccessContextCached = cache(async function loadBusinessAccessContextCached(
  profileUserId: string,
  profileOrgId: string,
  isOrgLevel: boolean,
  isTeamLevel: boolean,
): Promise<BusinessAccessContext> {
  const db = getDb();

  const [[orgRow], [profileRow]] = await Promise.all([
    db
      .select({ ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, profileOrgId))
      .limit(1),
    db
      .select({ isAdmin: userProfile.isAdmin })
      .from(userProfile)
      .where(eq(userProfile.id, profileUserId))
      .limit(1),
  ]);

  const isOrgOwner = orgRow?.ownerId === profileUserId;
  const isAdmin = Boolean(profileRow?.isAdmin);
  // Org owner and admins can view and mutate every resource — skip permission
  // loading. (Owner-ONLY rules key off isOrgOwner, never off this shortcut.)
  if (isOrgOwner || isAdmin) {
    return {
      userId: profileUserId,
      orgId: profileOrgId,
      isOrgLevel,
      isTeamLevel,
      isOrgOwner,
      isAdmin,
      assignedTeamIds: new Set(),
      permissionSlugs: new Set(),
    };
  }

  // Team assignments within this org (org membership itself derives from
  // user_profile.org_id; per-membership admin flags no longer exist).
  const memberships = await db
    .select({ teamId: userTeamAssignments.teamId })
    .from(userTeamAssignments)
    .innerJoin(teams, eq(teams.id, userTeamAssignments.teamId))
    .where(
      and(
        eq(userTeamAssignments.userId, profileUserId),
        eq(teams.orgId, profileOrgId),
      ),
    );

  const assignedTeamIds = new Set(memberships.map((row) => row.teamId));

  const permissionSlugs = new Set<BusinessPermissionSlug>();
  {
    // ONE permission set per user, independent of which team is in view:
    // ORG-level users hold theirs on the global role; TEAM-level users hold
    // one shared per-member role across all their team assignments
    // (user_team_assignments is the single source of truth for membership).
    const roleSlugs = isOrgLevel
      ? await loadRolePermissionSlugsForOrgMember(profileUserId, profileOrgId)
      : await loadRolePermissionSlugsForAllTeams(profileUserId, profileOrgId);
    const effectiveSlugs = await expandPermissionSlugs(roleSlugs);
    for (const slug of effectiveSlugs) {
      permissionSlugs.add(slug as BusinessPermissionSlug);
    }
  }

  return {
    userId: profileUserId,
    orgId: profileOrgId,
    isOrgLevel,
    isTeamLevel,
    isOrgOwner,
    isAdmin: false,
    assignedTeamIds,
    permissionSlugs,
  };
});

export async function loadBusinessAccessContext({
  profileUserId,
  profileOrgId,
  isOrgLevel,
  isTeamLevel,
}: {
  profileUserId: string;
  profileOrgId: string;
  isOrgLevel: boolean;
  isTeamLevel: boolean;
}): Promise<BusinessAccessContext> {
  return loadBusinessAccessContextCached(
    profileUserId,
    profileOrgId,
    isOrgLevel,
    isTeamLevel,
  );
}

export async function getBusinessPageData(): Promise<
  BusinessPageData | BusinessPageError
> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const user = await getAuthUser();

  if (!user) {
    return {
      message: "You must be signed in to manage businesses.",
      denied: true,
    };
  }

  const admin = createAdminClient();

  const { data: profile, error: profileError } = await admin
    .from("user_profile")
    .select("id, org_id, email_id, user_level, is_admin")
    .eq("is_active", true)
    .eq("status", "ACTIVE")
    .eq("id", user.id)
    .not("auth_id", "is", null)
    .maybeSingle<UserProfileRow>();

  if (profileError || !profile?.org_id) {
    return { message: "Unable to load your profile." };
  }

  // Account kind is declared on the profile (user_level).
  const isOrgLevel = profile.user_level === "ORG";
  const isTeamLevel = !isOrgLevel;

  if (isTeamLevel) {
    // Team-level users don't get the org-wide business page; send them to
    // their first assigned team's detail page instead.
    const assigned = await getAssignedActiveTeams(profile.id, profile.org_id);
    return {
      message: "You do not have permission to view business settings.",
      denied: true,
      redirectTo: assigned[0]?.id,
    }
  }

  const access = await loadBusinessAccessContext(
    {
      profileUserId: profile.id,
      profileOrgId: profile.org_id,
      isOrgLevel,
      isTeamLevel,
    }
  );

  if (!canAccessBusinessPage(access)) {
    return {
      message: "You do not have permission to view business settings.",
      denied: true,
    };
  }

  const db = getDb();

  // Only org-level users reach this point (team-level users were redirected
  // above), so the page always shows every non-deleted org team.
  const teamRows = await db
    .select({
      id: teams.id,
      name: teams.name,
      isActive: teams.isActive,
      channelsEnabled: teams.channelsEnabled,
      status: teams.status,
      isMaster: teams.isMaster,
      createdAt: teams.createdAt,
    })
    .from(teams)
    .where(and(eq(teams.orgId, profile.org_id), eq(teams.isDeleted, false)))
    .orderBy(asc(teams.createdAt));

  // A suspended business stays on this list — hiding it would leave the tenant
  // wondering where their business went. It is shown as suspended instead, with
  // every control inert and the reason on the tooltip; the server actions
  // refuse the same edits with the same sentence.
  const teamsWithCapabilities: BusinessTeamRow[] = teamRows.map((team) => {
    const isAdminSuspended = team.status === ADMIN_SUSPENDED_STATUS;

    return {
      id: team.id,
      name: team.name,
      isActive: team.isActive,
      channelsEnabled: team.channelsEnabled,
      isAdminSuspended,
      isMaster: team.isMaster,
      createdAt: team.createdAt.toISOString(),
      canToggleActive: !isAdminSuspended && canToggleTeamActive(access, team.id),
      canToggleChannels:
        !isAdminSuspended && canToggleTeamChannels(access, team.id),
      canDelete: !isAdminSuspended && canDeleteTeam(access, team.id, team.isMaster),
      canViewDetail: !isAdminSuspended && canViewTeamDetail(access, team.id),
    };
  });

  let orgName: string | null = null;
  let orgDescription: string | null = null;

  if (isOrgLevel) {
    const [orgRow] = await db
      .select({
        name: organizations.name,
        description: organizations.description,
      })
      .from(organizations)
      .where(eq(organizations.id, profile.org_id))
      .limit(1);

    orgName = orgRow?.name ?? null;
    orgDescription = orgRow?.description ?? null;
  }

  const hasCreatePermission = canCreateTeam(access);
  let canAddVendorClient = false;
  let isVendorClientLimitReached = false;

  if (isOrgLevel && hasCreatePermission) {
    const limitState = await getVendorClientLimitState(profile.org_id);
    canAddVendorClient = limitState.canAddMore;
    isVendorClientLimitReached = !limitState.canAddMore;
  }

  return {
    userLevel: isOrgLevel ? UserLevel.ORG : UserLevel.TEAM,
    isOrgView: isOrgLevel,
    teams: teamsWithCapabilities,
    canCreateTeam: hasCreatePermission,
    canAddVendorClient,
    isVendorClientLimitReached,
    orgName,
    orgDescription,
    canEditOrganization: canEditOrganization(access),
  };
}

/** Server-side guard for mutations — reloads access context. */
export async function getBusinessAccessForMutation(): Promise<
  | { ok: true; access: BusinessAccessContext; orgId: string }
  | { ok: false; error: string }
> {
  if (!isDbConfigured()) {
    return { ok: false, error: "Database is not configured." };
  }

  const user = await getAuthUser();

  if (!user) {
    return { ok: false, error: "You must be signed in." };
  }

  const admin = createAdminClient();

  const { data: profile, error: profileError } = await admin
    .from("user_profile")
    .select("id, org_id, user_level")
    .eq("is_active", true)
    .eq("id", user.id)
    .not("auth_id", "is", null)
    .maybeSingle<{
      id: string;
      org_id: string | null;
      user_level: "ORG" | "TEAM";
    }>();

  if (profileError || !profile?.org_id) {
    return { ok: false, error: "Unable to verify your profile." };
  }

  const isOrgLevel = profile.user_level === "ORG";

  const access = await loadBusinessAccessContext(
    {
      profileUserId: profile.id,
      profileOrgId: profile.org_id,
      isOrgLevel,
      isTeamLevel: !isOrgLevel,
    }
  );

  if (!canAccessBusinessPage(access)) {
    return {
      ok: false,
      error: "You do not have permission to perform this action.",
    };
  }

  return { ok: true, access, orgId: profile.org_id };
}

/**
 * Fallback "current business" for the profile page when the full business
 * overview cannot be loaded (team-level users, denied access, etc.). Derives
 * the active/selected team from the dashboard auth session so every
 * authenticated user can at least see and rename their current business.
 * Returns null only when there is genuinely no team to act on.
 */
export async function getBusinessFallbackData(): Promise<BusinessFallbackData | null> {
  if (!isDbConfigured()) {
    return null;
  }

  const auth = await getDashboardAuthSession();
  if (!auth || !auth.orgId) {
    return null;
  }

  const teamId = auth.teamState.initialSelectedTeamId ?? null;
  if (!teamId) {
    return null;
  }

  const db = getDb();

  const [teamRow] = await db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, auth.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!teamRow) {
    return null;
  }

  // Determine whether the user is allowed to rename this team. The mutation
  // guard reloads the access context; if it fails we still surface the business
  // name (read-only) rather than hiding the section entirely.
  let canRename = false;
  const accessResult = await getBusinessAccessForMutation();
  if (accessResult.ok) {
    canRename = canMutateTeam(accessResult.access, teamRow.id);
  }

  let orgName: string | null = null;
  const [orgRow] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, auth.orgId))
    .limit(1);
  orgName = orgRow?.name ?? null;

  return {
    teamId: teamRow.id,
    teamName: teamRow.name,
    orgName,
    canRename,
  };
}

/** Validates team belongs to org, is active, and not deleted. */
export async function getTeamForMutation(
  teamId: string,
  orgId: string,
): Promise<
  | { ok: true; team: { id: string; isMaster: boolean; isActive: boolean } }
  | { ok: false; error: string }
> {
  return validateActiveTeamInOrg(teamId, orgId);
}

/**
 * Team lookup for the row-level flag toggles (is_active, channels_enabled).
 *
 * Deliberately does NOT reuse validateActiveTeamInOrg: that guard requires
 * `is_active = true`, which would make a switched-off business impossible to
 * switch back on, and would hide the channels flag behind the very state the
 * user is trying to leave. Only org ownership and the soft-delete flag matter
 * here — whether the flip itself is allowed is decided by the calling action.
 *
 * The one lifecycle state it DOES refuse is a platform suspension: those
 * switches are the tenant's, `teams.status` is the platform's, and a suspended
 * business must not be re-enabled or put back on the air from this side.
 */
export async function getTeamForFlagMutation(
  teamId: string,
  orgId: string,
): Promise<
  | {
      ok: true;
      team: {
        id: string;
        name: string;
        isActive: boolean;
        channelsEnabled: boolean;
      };
    }
  | { ok: false; error: string }
> {
  const db = getDb();

  const [team] = await db
    .select({
      id: teams.id,
      name: teams.name,
      isActive: teams.isActive,
      channelsEnabled: teams.channelsEnabled,
      status: teams.status,
    })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!team) {
    return { ok: false, error: "Business not found." };
  }

  if (team.status === ADMIN_SUSPENDED_STATUS) {
    return { ok: false, error: TEAM_SUSPENDED_BY_ADMIN_MESSAGE };
  }

  return { ok: true, team };
}

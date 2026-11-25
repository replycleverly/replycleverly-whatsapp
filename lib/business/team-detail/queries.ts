import "server-only";

import { and, asc, count, eq, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, isDbConfigured } from "@/lib/db";
import {
  chatbotScripts,
  organizations,
  planPermissions,
  planPermissionsAssignment,
  pricingPlans,
  rolePermissions,
  roles,
  teams,
  userProfile,
  userTeamAssignments,
} from "@/lib/db/schema";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";
import { loadBusinessAccessContext } from "../queries";
import type { BusinessAccessContext } from "../permissions";
import { isWhitelabelActiveForOrg } from "@/lib/plans/whitelabel";
import { readWhiteLabelConfig } from "@/lib/ai-agent/white-label";
import {
  isTeamSsoAllowedByPlan,
  loadSsoProviderDetails,
} from "./sso";
import {
  PLAN_PERMISSION_SSO,
  TEAM_DETAIL_PERMISSIONS,
  type TeamDetailPermissionSlug,
} from "./constants";
import {
  buildTeamDetailCapabilities,
  canAccessTeamDetailPage,
  canAddMembers,
  canEditMember,
  canRemoveMemberFromOrg,
  canRemoveMemberFromTeam,
  type TeamDetailAccessContext,
} from "./permissions";
import { type PermissionModule } from "./permission-catalog";
import { loadPermissionCatalog } from "./permission-catalog-db";
import type {
  RolePermissionAssignment,
  TeamAuthMethod,
  TeamDetailPageData,
  TeamDetailPageError,
  TeamMembersPageData,
  TeamMembersPageError,
  TeamRolesPageData,
  TeamRolesPageError,
  TeamSsoPageData,
  TeamSsoPageError,
  TeamBrandingData,
  TeamMemberRow,
  TeamOverviewData,
  TeamRoleRow,
  TeamSsoConfig,
  TeamSsoData,
} from "./types";
import {
  validateActiveTeamInOrg,
  validateRequestedTeamId,
} from "@/lib/team/validation";
import { getActiveOrgTeams } from "@/lib/team/queries";
import { findPlatformAdminAuthIds } from "@/lib/access/platform-admin";

type UserProfileRow = {
  id: string;
  org_id: string | null;
  user_level: "ORG" | "TEAM";
};

/**
 * Team-detail slice of the user's ONE permission set (shared across all
 * their team assignments — see loadBusinessAccessContext). Owner and admins
 * hold everything implicitly.
 */
function teamDetailPermissionSlugs(
  access: BusinessAccessContext,
): Set<TeamDetailPermissionSlug> {
  if (access.isOrgOwner || access.isAdmin) {
    return new Set(Object.values(TEAM_DETAIL_PERMISSIONS));
  }

  const grantedSlugs: string[] = [...access.permissionSlugs];
  return new Set(
    grantedSlugs.filter((slug): slug is TeamDetailPermissionSlug =>
      (Object.values(TEAM_DETAIL_PERMISSIONS) as string[]).includes(slug),
    ),
  );
}

export async function getTeamDetailAccessContext(
  teamId: string,
): Promise<
  | {
    ok: true;
    access: TeamDetailAccessContext;
    orgId: string;
  }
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
    .eq("status", "ACTIVE")
    .eq("id", user.id)
    .not("auth_id", "is", null)
    .maybeSingle<UserProfileRow>();

  if (profileError || !profile?.org_id) {
    return { ok: false, error: "Unable to verify your profile." };
  }

  // Account kind is declared on the profile (user_level). Team membership
  // for TEAM-level users comes from user_team_assignments and is enforced by
  // canAccessTeamDetailPage below (via hasTeamAssignment).
  const isOrgLevel = profile.user_level === "ORG";
  const isTeamLevel = !isOrgLevel;

  const teamValidation = await validateActiveTeamInOrg(teamId, profile.org_id);
  if (!teamValidation.ok) {
    return { ok: false, error: teamValidation.error };
  }

  const baseAccess = await loadBusinessAccessContext(
    {
      profileUserId: profile.id,
      profileOrgId: profile.org_id,
      isOrgLevel,
      isTeamLevel,
    }
  );

  const teamPermissionSlugs = teamDetailPermissionSlugs(baseAccess);

  const access: TeamDetailAccessContext = {
    ...baseAccess,
    teamId,
    teamPermissionSlugs,
  };

  if (!canAccessTeamDetailPage(access)) {
    return {
      ok: false,
      error: "You do not have permission to view this business.",
    };
  }

  return { ok: true, access, orgId: profile.org_id };
}

export async function getTeamAuthMethod(teamId: string): Promise<TeamAuthMethod> {
  const db = getDb();

  const [row] = await db
    .select({
      authMethod: sql<TeamAuthMethod>`CASE
        WHEN lower(COALESCE(${planPermissionsAssignment.limitValue}, ${planPermissions.defaultValue})) = 'true'
             AND COALESCE(${teams.ssoEnabled}, false) = true
        THEN 'sso'::text
        ELSE 'email'::text
      END`.as("auth_method"),
    })
    .from(teams)
    .innerJoin(organizations, eq(organizations.id, teams.orgId))
    .innerJoin(pricingPlans, eq(pricingPlans.id, organizations.orgPlanId))
    .innerJoin(
      planPermissions,
      eq(planPermissions.permissionCode, PLAN_PERMISSION_SSO),
    )
    .leftJoin(
      planPermissionsAssignment,
      and(
        eq(planPermissionsAssignment.planId, pricingPlans.id),
        eq(
          planPermissionsAssignment.permissionCode,
          planPermissions.permissionCode,
        ),
      ),
    )
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.isActive, true),
        eq(teams.isDeleted, false),
        eq(organizations.isActive, true),
        eq(pricingPlans.isActive, true),
      ),
    )
    .limit(1);

  return row?.authMethod ?? "email";
}

async function loadTeamSso(
  teamId: string,
  orgId: string,
): Promise<TeamSsoData | null> {
  const db = getDb();

  const [team] = await db
    .select({
      ssoEnabled: teams.ssoEnabled,
      ssoProviderId: teams.ssoProviderId,
      ssoAutoProvision: teams.ssoAutoProvision,
      ssoConfig: teams.ssoConfig,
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
    return null;
  }

  const provider = team.ssoProviderId
    ? await loadSsoProviderDetails(team.ssoProviderId)
    : null;

  return {
    ssoEnabled: team.ssoEnabled,
    ssoProviderId: team.ssoProviderId,
    ssoAutoProvision: team.ssoAutoProvision,
    provider,
    config: (team.ssoConfig as TeamSsoConfig | null) ?? null,
  };
}

async function loadTeamBranding(
  teamId: string,
  orgId: string,
): Promise<TeamBrandingData | null> {
  const db = getDb();

  const [team] = await db
    .select({
      website: teams.website,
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
    return null;
  }

  // Powered-by branding lives in chatbot_scripts.white_label — the same
  // column the AI-agent wizard writes and the widget worker serves.
  const [script] = await db
    .select({ whiteLabel: chatbotScripts.whiteLabel })
    .from(chatbotScripts)
    // Resolve regardless of is_active so branding reflects the one widget row
    // even when the tenant has disabled the web widget.
    .where(eq(chatbotScripts.teamId, teamId))
    .orderBy(asc(chatbotScripts.createdAt))
    .limit(1);

  const whiteLabel = readWhiteLabelConfig(script?.whiteLabel ?? null);
  const whitelabelActive = await isWhitelabelActiveForOrg(orgId);

  return {
    brandingEnabled: whiteLabel.enabled,
    poweredByText: whiteLabel.brandName,
    website: team.website,
    logoUrl: whiteLabel.logoUrl,
    whitelabelActive,
  };
}

export async function loadTeamOverview(
  teamId: string,
  orgId: string,
): Promise<TeamOverviewData | null> {
  const db = getDb();

  const [team] = await db
    .select({
      id: teams.id,
      name: teams.name,
      description: teams.description,
      website: teams.website,
      contactEmail: teams.contactEmail,
      contactPhone: teams.contactPhone,
      address1: teams.address1,
      address2: teams.address2,
      country: teams.country,
      createdAt: teams.createdAt,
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
    return null;
  }

  return {
    id: team.id,
    name: team.name,
    description: team.description,
    website: team.website,
    email: team.contactEmail,
    phone: team.contactPhone,
    address1: team.address1,
    address2: team.address2,
    country: team.country,
    createdAt: team.createdAt.toISOString(),
  };
}

export type TeamMembersQuery = {
  /** 1-based page number. */
  page?: number;
  pageSize?: number;
  /** Case-insensitive match against display name or email. */
  search?: string;
  /** Filter by account scope. Only honored for org-level viewers. */
  userLevel?: "ORG" | "TEAM";
  /** Restrict to members of one team (home team or team assignment). */
  filterTeamId?: string;
};

/** Escape LIKE wildcards so a user-typed search is matched literally. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Org-wide member listing: every user_profile in the org, with optional
 * search / user-level / team filters and pagination. Team-level viewers are
 * scoped to their own team by the CALLER (via filterTeamId) — this function
 * does not re-check the viewer. Roles are display-only here: the home-team
 * assignment role for TEAM users, the global role for ORG users.
 */
async function loadOrgMembers(
  orgId: string,
  teamId: string,
  access: TeamDetailAccessContext,
  query: TeamMembersQuery = {},
): Promise<{ members: TeamMemberRow[]; total: number }> {
  const db = getDb();

  const search = query.search?.trim() ?? "";
  const pageSize = Math.min(Math.max(query.pageSize ?? 10, 1), 100);
  const page = Math.max(query.page ?? 1, 1);

  const searchPattern = `%${escapeLikePattern(search)}%`;
  const memberFilter = and(
    eq(userProfile.orgId, orgId),
    // Removed members are gone from the list. Removal DELETES the auth user
    // and Postgres nulls auth_id (ON DELETE SET NULL), which is the same
    // "this login no longer exists" marker every auth-path loader gates on.
    // Without this a removed member reappeared on the next refetch, marked
    // Disabled and indistinguishable from someone merely suspended.
    isNotNull(userProfile.authId),
    ...(search
      ? [
          or(
            ilike(userProfile.displayName, searchPattern),
            ilike(userProfile.emailId, searchPattern),
          ),
        ]
      : []),
    ...(query.userLevel ? [eq(userProfile.userLevel, query.userLevel)] : []),
    ...(query.filterTeamId
      ? [
          inArray(
            userProfile.id,
            db
              .select({ id: userTeamAssignments.userId })
              .from(userTeamAssignments)
              .where(eq(userTeamAssignments.teamId, query.filterTeamId)),
          ),
        ]
      : []),
  );

  const globalRole = alias(roles, "global_role");

  const [memberRows, totalRows, orgRows] = await Promise.all([
    db
      .select({
        userId: userProfile.id,
        isActive: userProfile.isActive,
        isAdmin: userProfile.isAdmin,
        displayName: userProfile.displayName,
        email: userProfile.emailId,
        agentRole: userProfile.agentRole,
        userLevel: userProfile.userLevel,
        globalRoleId: userProfile.globalRoleId,
        globalRoleName: globalRole.name,
        authId: userProfile.authId,
        profileCreatedAt: userProfile.createdAt,
        profileUpdatedAt: userProfile.updatedAt,
      })
      .from(userProfile)
      .leftJoin(globalRole, eq(globalRole.id, userProfile.globalRoleId))
      .where(memberFilter)
      .orderBy(asc(userProfile.createdAt), asc(userProfile.emailId))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(userProfile).where(memberFilter),
    db
      .select({ ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1),
  ]);

  const total = totalRows[0]?.total ?? 0;
  const orgOwnerId = orgRows[0]?.ownerId ?? null;

  // Team memberships for the page's members in one batch —
  // user_team_assignments is the single source of truth.
  const pageUserIds = memberRows.map((row) => row.userId);
  const assignmentRows = pageUserIds.length
    ? await db
        .select({
          userId: userTeamAssignments.userId,
          teamId: userTeamAssignments.teamId,
          teamName: teams.name,
          roleId: userTeamAssignments.roleId,
          roleName: roles.name,
        })
        .from(userTeamAssignments)
        .innerJoin(teams, eq(teams.id, userTeamAssignments.teamId))
        .leftJoin(roles, eq(roles.id, userTeamAssignments.roleId))
        .where(
          and(
            inArray(userTeamAssignments.userId, pageUserIds),
            eq(teams.orgId, orgId),
            eq(teams.isDeleted, false),
          ),
        )
        .orderBy(asc(teams.name))
    : [];

  // Which of the page's logins also staff the platform admin app. One batched
  // read for the page; removal is refused for them server-side either way, and
  // this only decides whether the control is offered at all.
  const platformAdminAuthIds = await findPlatformAdminAuthIds(
    memberRows.map((row) => row.authId),
  );

  const assignmentsByUser = new Map<string, typeof assignmentRows>();
  for (const row of assignmentRows) {
    const list = assignmentsByUser.get(row.userId);
    if (list) {
      list.push(row);
    } else {
      assignmentsByUser.set(row.userId, [row]);
    }
  }

  const members = memberRows.map((member) => {
    const isOwner = member.userId === orgOwnerId;
    const isOrgLevelMember = member.userLevel === "ORG";
    const assignments = assignmentsByUser.get(member.userId) ?? [];
    // TEAM-level members share ONE per-member role across all their
    // assignments, so any assignment row carries it.
    const firstAssignment = assignments[0] ?? null;
    const rankTarget = {
      isAdmin: member.isAdmin,
      userId: member.userId,
      isOwner,
    };
    return {
      id: member.userId,
      userId: member.userId,
      displayName: member.displayName,
      email: member.email,
      roleId: isOrgLevelMember
        ? member.globalRoleId
        : (firstAssignment?.roleId ?? null),
      roleName: isOrgLevelMember
        ? member.globalRoleName
        : (firstAssignment?.roleName ?? null),
      isActive: member.isActive,
      isAdmin: member.isAdmin,
      isOwner,
      isLiveAgent: member.agentRole !== null,
      userLevel: member.userLevel,
      teams: assignments.map((row) => ({ id: row.teamId, name: row.teamName })),
      createdAt: member.profileCreatedAt.toISOString(),
      updatedAt: member.profileUpdatedAt
        ? member.profileUpdatedAt.toISOString()
        : null,
      // Removing from THIS business needs a real assignment row for the team
      // in view — the list is org-wide, so most rows on it may belong to other
      // teams entirely. Removing from the ORGANIZATION is the org-wide action
      // and needs no assignment at all.
      canRemove: canRemoveMemberFromTeam(
        access,
        { ...rankTarget, teamIds: assignments.map((row) => row.teamId) },
        teamId,
      ),
      canRemoveFromOrg: canRemoveMemberFromOrg(access, {
        ...rankTarget,
        isPlatformAdmin: member.authId
          ? platformAdminAuthIds.has(member.authId)
          : false,
      }),
      canEdit: canEditMember(access, rankTarget),
      // Granting/revoking the admin rank is the org owner's call alone; the
      // owner's own account stays untouchable.
      canToggleAdmin:
        access.isOrgOwner && !isOwner && member.userId !== access.userId,
      isSelf: member.userId === access.userId,
    };
  });

  return { members, total };
}

async function loadTeamRoles(
  teamId: string,
  orgId: string,
  access: TeamDetailAccessContext,
): Promise<TeamRoleRow[]> {
  const db = getDb();
  const capabilities = buildTeamDetailCapabilities(access);

  // Roles are org-wide now (no team_id); team-assignable roles are the
  // org's TEAM-scoped roles plus built-in system roles (org_id NULL).
  // Member counts stay scoped to this team via user_team_assignments.
  const roleRows = await db
    .select({
      id: roles.id,
      name: roles.name,
      description: roles.description,
      isActive: roles.isActive,
      isSystem: roles.isSystem,
      createdAt: roles.createdAt,
    })
    .from(roles)
    .where(
      and(
        or(eq(roles.orgId, orgId), eq(roles.isSystem, true)),
        eq(roles.scope, "TEAM"),
        eq(roles.isDeleted, false),
      ),
    )
    .orderBy(asc(roles.name));

  if (roleRows.length === 0) {
    return [];
  }

  const roleIds = roleRows.map((role) => role.id);
  const memberCounts = await db
    .select({
      roleId: userTeamAssignments.roleId,
      memberCount: count(),
    })
    .from(userTeamAssignments)
    .where(
      and(
        eq(userTeamAssignments.teamId, teamId),
        inArray(userTeamAssignments.roleId, roleIds),
      ),
    )
    .groupBy(userTeamAssignments.roleId);

  const countByRole = new Map(
    memberCounts.map((row) => [row.roleId, Number(row.memberCount)]),
  );

  return roleRows.map((role) => ({
    id: role.id,
    name: role.name,
    description: role.description,
    isActive: role.isActive,
    memberCount: countByRole.get(role.id) ?? 0,
    createdAt: role.createdAt.toISOString(),
    // System roles are assignable but never editable or removable.
    canEdit: capabilities.canEditRoles && !role.isSystem,
    canRemove: capabilities.canEditRoles && !role.isSystem,
  }));
}

export async function getTeamMembersPageData(
  teamId: string,
  query: TeamMembersQuery = {},
): Promise<TeamMembersPageData | TeamMembersPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return {
      message: teamScope.error,
      denied: true,
    };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return {
      message: accessResult.error,
      denied: accessResult.error.includes("permission"),
    };
  }

  const { access, orgId } = accessResult;
  const capabilities = buildTeamDetailCapabilities(access);

  if (!capabilities.canViewMembers) {
    return {
      message: "You do not have permission to view members.",
      denied: true,
    };
  }

  const db = getDb();
  const [teamRow] = await db
    .select({ name: teams.name })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!teamRow) {
    return { message: "Business not found." };
  }

  const pageSize = Math.min(Math.max(query.pageSize ?? 10, 1), 100);
  const page = Math.max(query.page ?? 1, 1);
  const search = query.search?.trim() ?? "";

  // Org-level viewers see the whole organization and may filter by user
  // level / team; team-level viewers are locked to their own team (teamId is
  // already validated as exactly that team) and get no filters. The org owner
  // is org-level by definition (belt and braces — provisioning sets it too).
  const viewerIsOrgLevel = access.isOrgLevel || access.isOrgOwner;
  const userLevel =
    viewerIsOrgLevel &&
    (query.userLevel === "ORG" || query.userLevel === "TEAM")
      ? query.userLevel
      : undefined;
  const filterTeamId = viewerIsOrgLevel ? query.filterTeamId : teamId;

  const { members, total } = await loadOrgMembers(orgId, teamId, access, {
    page,
    pageSize,
    search,
    userLevel,
    filterTeamId,
  });
  const orgTeams = viewerIsOrgLevel ? await getActiveOrgTeams(orgId) : [];
  const authMethod = await getTeamAuthMethod(teamId);
  // Module matrix for the add/edit dialogs — data-driven from
  // permission_slugs; only managers need it.
  const permissionCatalog = capabilities.canEditMembers
    ? await loadPermissionCatalog()
    : [];

  return {
    teamId,
    teamName: teamRow.name,
    members,
    totalMembers: total,
    page,
    pageSize,
    search,
    userLevel: userLevel ?? null,
    filterTeamId: filterTeamId && viewerIsOrgLevel ? filterTeamId : null,
    teams: orgTeams,
    viewerIsOrgLevel,
    authMethod,
    permissionCatalog,
    canEdit: capabilities.canEditMembers,
    // Adding members needs the dedicated org-scoped members.manage slug.
    canAddMembers: canAddMembers(access),
    canAssignTeamAdmin: capabilities.canAssignTeamAdmin,
  };
}

export async function getTeamRolesPageData(
  teamId: string,
): Promise<TeamRolesPageData | TeamRolesPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return {
      message: teamScope.error,
      denied: true,
    };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return {
      message: accessResult.error,
      denied: accessResult.error.includes("permission"),
    };
  }

  const { access, orgId } = accessResult;
  const capabilities = buildTeamDetailCapabilities(access);

  if (!capabilities.canViewRoles) {
    return {
      message: "You do not have permission to view roles.",
      denied: true,
    };
  }

  const db = getDb();
  const [teamRow] = await db
    .select({ name: teams.name })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!teamRow) {
    return { message: "Business not found." };
  }

  const roles = await loadTeamRoles(teamId, orgId, access);

  return {
    teamId,
    teamName: teamRow.name,
    roles,
    canEdit: capabilities.canEditRoles,
  };
}

export async function getTeamSsoPageData(
  teamId: string,
): Promise<TeamSsoPageData | TeamSsoPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return {
      message: teamScope.error,
      denied: true,
    };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return {
      message: accessResult.error,
      denied: accessResult.error.includes("permission"),
    };
  }

  const { access, orgId } = accessResult;
  const capabilities = buildTeamDetailCapabilities(access);

  if (!capabilities.canViewSso) {
    return {
      message: "You do not have permission to view SSO settings.",
      denied: true,
    };
  }

  const db = getDb();
  const [teamRow] = await db
    .select({ name: teams.name })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!teamRow) {
    return { message: "Business not found." };
  }

  const sso = await loadTeamSso(teamId, orgId);
  if (!sso) {
    return { message: "Business not found." };
  }

  const planSsoAllowed = await isTeamSsoAllowedByPlan(teamId);
  const roles = await loadTeamRoles(teamId, orgId, access);

  return {
    teamId,
    teamName: teamRow.name,
    sso,
    planSsoAllowed,
    canEnableSso: capabilities.canEnableSso,
    canMutateSso: capabilities.canMutateSso,
    roleOptions: roles.map((role) => ({ id: role.id, name: role.name })),
  };
}

export async function getTeamDetailPageData(
  teamId: string,
): Promise<TeamDetailPageData | TeamDetailPageError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return {
      message: accessResult.error,
      denied: accessResult.error.includes("permission"),
    };
  }

  const { access, orgId } = accessResult;
  const capabilities = buildTeamDetailCapabilities(access);

  const overview = capabilities.canViewOverview
    ? await loadTeamOverview(teamId, orgId)
    : null;

  if (capabilities.canViewOverview && !overview) {
    return { message: "Business not found." };
  }

  // The business-detail tab shows the team's full roster (no pagination).
  const members = capabilities.canViewMembers
    ? (
        await loadOrgMembers(orgId, teamId, access, {
          pageSize: 100,
          filterTeamId: teamId,
        })
      ).members
    : [];

  const roles = capabilities.canViewRoles
    ? await loadTeamRoles(teamId, orgId, access)
    : [];

  const authMethod = capabilities.canViewMembers
    ? await getTeamAuthMethod(teamId)
    : "email";

  const branding = capabilities.visibleTabs.branding
    ? await loadTeamBranding(teamId, orgId)
    : null;

  // Org-level whitelabel entitlement (plan-included or paid add-on) — the
  // permission that actually gates powered-by customization.
  const planBrandingAllowed = branding?.whitelabelActive ?? false;

  const sso = capabilities.visibleTabs.sso
    ? await loadTeamSso(teamId, orgId)
    : null;

  const planSsoAllowed = capabilities.visibleTabs.sso
    ? await isTeamSsoAllowedByPlan(teamId)
    : false;

  return {
    teamId,
    teamName: overview?.name ?? "Business",
    overview,
    branding,
    planBrandingAllowed,
    sso,
    planSsoAllowed,
    members,
    roles,
    roleOptions: roles.map((role) => ({ id: role.id, name: role.name })),
    authMethod,
    capabilities,
    permissionSlugs: Array.from(access.teamPermissionSlugs),
  };
}

export async function getRolePermissionData(roleId: string, teamId: string) {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { ok: false as const, error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  const capabilities = buildTeamDetailCapabilities(access);

  if (!capabilities.canViewRoles) {
    return {
      ok: false as const,
      error: "You do not have permission to view roles.",
    };
  }

  const db = getDb();

  const [role] = await db
    .select({
      id: roles.id,
      name: roles.name,
      description: roles.description,
      isSystem: roles.isSystem,
    })
    .from(roles)
    .where(
      and(
        eq(roles.id, roleId),
        or(eq(roles.orgId, orgId), eq(roles.isSystem, true)),
        eq(roles.scope, "TEAM"),
        eq(roles.isDeleted, false),
      ),
    )
    .limit(1);

  if (!role) {
    return { ok: false as const, error: "Role not found." };
  }

  // role_permissions rows are plain (role, slug) grants — presence means
  // granted, so isActive is always true for the UI.
  const grants = await db
    .select({ permissionSlug: rolePermissions.permissionSlug })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, roleId));

  const assignments: RolePermissionAssignment[] = grants.map((grant) => ({
    permissionSlug: grant.permissionSlug,
    isActive: true,
  }));

  return {
    ok: true as const,
    role: { id: role.id, name: role.name, description: role.description },
    assignments,
    // Data-driven from the permission_slugs table.
    catalog: (await loadPermissionCatalog()) as readonly PermissionModule[],
    // System role permissions are fixed — viewable but not editable.
    canEdit: capabilities.canEditRoles && !role.isSystem,
  };
}

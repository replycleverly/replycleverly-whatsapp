import "server-only";

import { and, eq } from "drizzle-orm";
import { unstable_cache } from "next/cache";

import { PERMISSION_HIERARCHY_TAG } from "@/lib/cache/tags";
import { getDb } from "@/lib/db";
import {
  permissionSlugHierarchy,
  rolePermissions,
  userRoleStatus,
} from "@/lib/db/schema";

/**
 * Permissions granted via the user's role in a specific team. Reads through
 * the user_role_status view (source 'TEAM'), which only marks rows valid
 * when the assignment points at an active, non-deleted TEAM-scope role
 * belonging to the org or a system role.
 */
export async function loadRolePermissionSlugsForTeam(
  userId: string,
  orgId: string,
  teamId: string,
): Promise<Set<string>> {
  const db = getDb();

  const rows = await db
    .select({ permissionSlug: rolePermissions.permissionSlug })
    .from(userRoleStatus)
    .innerJoin(
      rolePermissions,
      eq(rolePermissions.roleId, userRoleStatus.roleId),
    )
    .where(
      and(
        eq(userRoleStatus.userId, userId),
        eq(userRoleStatus.orgId, orgId),
        eq(userRoleStatus.source, "TEAM"),
        eq(userRoleStatus.teamId, teamId),
        eq(userRoleStatus.isValid, true),
      ),
    );

  return new Set(rows.map((row) => row.permissionSlug));
}

/**
 * Union of the user's team-role permissions across EVERY team they are
 * assigned to (user_team_assignments is the single source of truth for team
 * membership). Used where no specific team is in scope, e.g. route/nav
 * gating for team-level users who may belong to several teams.
 */
export async function loadRolePermissionSlugsForAllTeams(
  userId: string,
  orgId: string,
): Promise<Set<string>> {
  const db = getDb();

  const rows = await db
    .select({ permissionSlug: rolePermissions.permissionSlug })
    .from(userRoleStatus)
    .innerJoin(
      rolePermissions,
      eq(rolePermissions.roleId, userRoleStatus.roleId),
    )
    .where(
      and(
        eq(userRoleStatus.userId, userId),
        eq(userRoleStatus.orgId, orgId),
        eq(userRoleStatus.source, "TEAM"),
        eq(userRoleStatus.isValid, true),
      ),
    );

  return new Set(rows.map((row) => row.permissionSlug));
}

/**
 * Role permissions for an org-level member, granted via the user's ORG-scoped
 * role (user_profile.global_role_id). Reads through the user_role_status view
 * (source 'GLOBAL'), so an invalid pointer — wrong scope, inactive, deleted,
 * or another org's role — grants nothing. Org owners bypass this via the
 * isOrgOwner short-circuit.
 */
export async function loadRolePermissionSlugsForOrgMember(
  userId: string,
  orgId: string,
): Promise<Set<string>> {
  const db = getDb();

  const rows = await db
    .select({ permissionSlug: rolePermissions.permissionSlug })
    .from(userRoleStatus)
    .innerJoin(
      rolePermissions,
      eq(rolePermissions.roleId, userRoleStatus.roleId),
    )
    .where(
      and(
        eq(userRoleStatus.userId, userId),
        eq(userRoleStatus.orgId, orgId),
        eq(userRoleStatus.source, "GLOBAL"),
        eq(userRoleStatus.isValid, true),
      ),
    );

  return new Set(rows.map((row) => row.permissionSlug));
}

/**
 * The active parent→child implication rows, cached across requests.
 *
 * This is a full read of permission_slug_hierarchy, and it used to run on
 * EVERY authenticated request (the route guard expands slugs for nav filtering
 * on each render). The table is small global reference data with no
 * application writer, so re-reading it per request was pure overhead.
 *
 * Returns a plain array on purpose: `unstable_cache` serialises its result to
 * JSON, so a Map or Set would come back empty. The graph is rebuilt from these
 * rows by the caller, which is cheap CPU work.
 */
const loadPermissionSlugHierarchy = unstable_cache(
  async (): Promise<Array<{ parent: string; child: string }>> => {
    const db = getDb();
    return db
      .select({
        parent: permissionSlugHierarchy.parentPermissionSlug,
        child: permissionSlugHierarchy.childPermissionSlug,
      })
      .from(permissionSlugHierarchy)
      .where(eq(permissionSlugHierarchy.isActive, true));
  },
  ["permission-slug-hierarchy"],
  { revalidate: 3600, tags: [PERMISSION_HIERARCHY_TAG] },
);

/**
 * Expand granted slugs into their effective set using the
 * permission_slug_hierarchy table (parent slug implies child slug,
 * transitively). E.g. with a `crm.manage → crm.view` row, a role holding
 * only `crm.manage` is treated as also holding `crm.view`. New
 * implications are data inserts — no code change needed.
 */
export async function expandPermissionSlugs(
  slugs: Set<string>,
): Promise<Set<string>> {
  if (slugs.size === 0) {
    return slugs;
  }

  const rows = await loadPermissionSlugHierarchy();

  const childrenByParent = new Map<string, string[]>();
  for (const row of rows) {
    const children = childrenByParent.get(row.parent);
    if (children) {
      children.push(row.child);
    } else {
      childrenByParent.set(row.parent, [row.child]);
    }
  }

  const effective = new Set(slugs);
  const queue = [...slugs];
  while (queue.length > 0) {
    const slug = queue.pop() as string;
    for (const child of childrenByParent.get(slug) ?? []) {
      if (!effective.has(child)) {
        effective.add(child);
        queue.push(child);
      }
    }
  }

  return effective;
}

export function mergePermissionSlugSets(
  ...sets: Array<Set<string>>
): Set<string> {
  const merged = new Set<string>();
  for (const set of sets) {
    for (const slug of set) {
      merged.add(slug);
    }
  }
  return merged;
}

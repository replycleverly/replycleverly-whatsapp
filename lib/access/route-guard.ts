import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  expandPermissionSlugs,
  loadRolePermissionSlugsForAllTeams,
  loadRolePermissionSlugsForOrgMember,
} from "@/lib/business/permission-slugs";
import { canAccessRoute, requiredSlugForPath } from "./route-permissions";

export type RouteAccess = {
  userId: string;
  orgId: string;
  isOrgOwner: boolean;
  /** Tenant admin rank — holds every permission, like the org owner. */
  isAdmin: boolean;
  /** Hierarchy-expanded slugs from the user's role (team or global). */
  permissionSlugs: Set<string>;
};

/**
 * The signed-in user's effective route permissions: org-owner flag plus the
 * hierarchy-expanded slugs of their role — the global ORG role for org-level
 * users, the own-team role for team-level users. React-cached, so the layout
 * (sidebar filtering) and the page guard share one load per request.
 * Returns null when unauthenticated or the profile is unusable.
 */
export const loadRouteAccess = cache(async (): Promise<RouteAccess | null> => {
  if (!isDbConfigured()) {
    return null;
  }

  const user = await getAuthUser();

  if (!user) {
    return null;
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("user_profile")
    .select("id, org_id, user_level, is_admin")
    .eq("is_active", true)
    .eq("status", "ACTIVE")
    .eq("id", user.id)
    .not("auth_id", "is", null)
    .maybeSingle<{
      id: string;
      org_id: string | null;
      user_level: "ORG" | "TEAM";
      is_admin: boolean;
    }>();

  if (!profile?.org_id) {
    return null;
  }

  const db = getDb();
  const [orgRow] = await db
    .select({
      ownerId: organizations.ownerId,
      isDeleted: organizations.isDeleted,
    })
    .from(organizations)
    .where(eq(organizations.id, profile.org_id))
    .limit(1);

  // Org-wide kill switch. Returning null here is what every consumer already
  // treats as "no access": requireRoutePermission redirects to login,
  // hasPermissionSlug denies, and requireActionPermission refuses the
  // mutation — so a deleted org loses pages and server actions together.
  // Fails closed on a missing row for the same reason.
  if (!orgRow || orgRow.isDeleted) {
    return null;
  }

  const isOrgOwner = orgRow.ownerId === profile.id;
  const isAdmin = Boolean(profile.is_admin);
  // Owner and admins hold every permission — skip slug loading entirely.
  if (isOrgOwner || isAdmin) {
    return {
      userId: profile.id,
      orgId: profile.org_id,
      isOrgOwner,
      isAdmin,
      permissionSlugs: new Set(),
    };
  }

  // Team-level users may belong to several teams (user_team_assignments);
  // route/nav gating uses the union of their team-role slugs.
  const roleSlugs =
    profile.user_level === "ORG"
      ? await loadRolePermissionSlugsForOrgMember(profile.id, profile.org_id)
      : await loadRolePermissionSlugsForAllTeams(profile.id, profile.org_id);

  return {
    userId: profile.id,
    orgId: profile.org_id,
    isOrgOwner: false,
    isAdmin: false,
    permissionSlugs: await expandPermissionSlugs(roleSlugs),
  };
});

/** True when the signed-in user holds the slug (org owner holds everything). */
export async function hasPermissionSlug(slug: string): Promise<boolean> {
  const access = await loadRouteAccess();
  return (
    !!access &&
    (access.isOrgOwner || access.isAdmin || access.permissionSlugs.has(slug))
  );
}

/**
 * Server-action mutation gate. Returns null when allowed, or a `{ error }`
 * result to hand straight back to the caller:
 *
 *   const denied = await requireActionPermission("tickets.manage");
 *   if (denied) return denied;
 */
export async function requireActionPermission(
  slug: string,
): Promise<{ error: string } | null> {
  if (await hasPermissionSlug(slug)) {
    return null;
  }
  return { error: "You do not have permission to perform this action." };
}

/**
 * Server-action read gate for data-fetch actions that return data rather
 * than an `{ error }` shape — throws on denial.
 */
export async function assertPermissionSlug(slug: string): Promise<void> {
  if (!(await hasPermissionSlug(slug))) {
    throw new Error("You do not have permission to access this data.");
  }
}

/**
 * Server-side route gate. Call at the top of a dashboard page with the
 * page's pathname:
 *
 *   await requireRoutePermission("/dashboard/contacts");
 *
 * Unauthenticated users go to login; users missing the route's view slug are
 * redirected to /dashboard (or Help Center when /dashboard itself is denied,
 * which every authenticated user can open). The client-side sidebar hides
 * the same routes, but this is the enforcement.
 */
export async function requireRoutePermission(pathname: string): Promise<void> {
  const slug = requiredSlugForPath(pathname);
  if (slug === null) {
    return;
  }

  const access = await loadRouteAccess();
  if (!access) {
    redirect("/auth/login");
  }

  if (canAccessRoute(pathname, access)) {
    return;
  }

  redirect(slug === "dashboard.view" ? "/dashboard/help-center" : "/dashboard");
}

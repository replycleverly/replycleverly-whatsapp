import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Does this login also belong to the PLATFORM admin app?
 *
 * The one place this repo reads `public.admin_users`. CLAUDE.md is explicit
 * that the admin panel is a separate application and that its table must not be
 * queried here — this is not an exception to that rule so much as its
 * enforcement. Removing a member now DELETES the Supabase auth user, and
 * `admin_users.auth_id` points at the very same `auth.users` row, so a tenant
 * manager pressing "Remove member" on a colleague who also staffs the platform
 * would delete the platform team's login. Nothing else in the schema stops it:
 * the two tables share an auth user and know nothing about each other.
 *
 * So this is a read-only safety interlock over a destructive, irreversible
 * action — never an admin feature. It grants nothing, renders nothing, and is
 * called from exactly one action plus the row flag that hides its control.
 *
 * NOT modelled in Drizzle (same reason — the table is the other app's), so the
 * read goes through the Supabase admin client.
 *
 * FAILS CLOSED. A profile whose platform status we cannot establish is treated
 * AS a platform admin and is not removable: a false "no" here destroys a login
 * that cannot be recreated from this app, while a false "yes" only asks the
 * operator to try again.
 */
export async function findPlatformAdminAuthIds(
  authIds: Array<string | null>,
): Promise<Set<string>> {
  const ids = [...new Set(authIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Set();

  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("admin_users")
      .select("auth_id")
      .in("auth_id", ids);

    if (error) {
      console.error("[access] admin_users lookup failed", error);
      return new Set(ids); // fail closed — everyone unremovable
    }

    return new Set(
      (data ?? [])
        .map((row) => (row as { auth_id: string | null }).auth_id)
        .filter((id): id is string => Boolean(id)),
    );
  } catch (error) {
    console.error("[access] admin_users lookup errored", error);
    return new Set(ids); // fail closed
  }
}

/** Single-account form of the check above. Fails closed, as documented there. */
export async function isPlatformAdminAccount(
  authId: string | null,
): Promise<boolean> {
  if (!authId) return false; // no login left to protect
  return (await findPlatformAdminAuthIds([authId])).has(authId);
}

/** The refusal shown when a removal is blocked by the interlock above. */
export const PLATFORM_ADMIN_REMOVAL_MESSAGE =
  "This person also has a ReplyCleverly staff account, so their login can only be removed by the platform team.";

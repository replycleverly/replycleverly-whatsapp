"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";
import { softDeleteOrganization } from "@/lib/org/deletion";

export type DeleteMyAccountResult = { success: true } | { error: string };

/**
 * Self-service account deletion — OWNER ONLY.
 *
 * The organization is the tenant, and its owner is the only account that isn't
 * a member of something larger. So this is the one account that can be deleted
 * from here, and deleting it retires the whole org with it: teams go off the
 * air, billing is torn down, and `organizations.is_deleted` locks every member
 * out of the dashboard on their next request.
 *
 * Members, admins and team-level users cannot self-delete — an account inside
 * an org is removed BY the org (Settings → Members), where the rank rules in
 * lib/access/rank.ts apply and the removal is attributable to whoever did it.
 * Letting a member delete themselves here would tear down nothing and leave
 * their assignments, tickets and conversation custody pointing at a vanished
 * auth user.
 *
 * Steps:
 *  1. Verify the authed user.
 *  2. Require the typed confirmation (server-side guard).
 *  3. Require that they own an organization.
 *  4. Retire the org: cancel billing, close the teams, set is_deleted.
 *  5. Mark the user_profile inactive.
 *  6. Delete the Supabase auth user — which also nulls the profile's auth_id
 *     via user_profile_auth_id_fkey (ON DELETE SET NULL), the marker every
 *     auth loader treats as "this person is gone".
 *
 * Step 4 comes before 5–6 on purpose: it is the step with a real side effect
 * (cancelling charges), and it needs an org still readable to do its work.
 */
export async function deleteMyAccountAction(
  confirmation: string,
): Promise<DeleteMyAccountResult> {
  try {
    const user = await getAuthUser();

    if (!user) {
      return { error: "You must be signed in to delete your account." };
    }

    const email = user.email ?? "";
    const typed = confirmation.trim();

    // Server-side guard: require "DELETE" or the account email.
    const matchesKeyword = typed.toUpperCase() === "DELETE";
    const matchesEmail =
      email.length > 0 && typed.toLowerCase() === email.toLowerCase();

    if (!matchesKeyword && !matchesEmail) {
      return {
        error: 'Please type "DELETE" or your email to confirm.',
      };
    }

    const admin = createAdminClient();

    const { data: profile, error: profileError } = await admin
      .from("user_profile")
      .select("id, org_id, display_name")
      .eq("id", user.id)
      .maybeSingle<{
        id: string;
        org_id: string | null;
        display_name: string | null;
      }>();

    if (profileError || !profile) {
      return { error: "Unable to verify your profile. Please try again." };
    }

    if (!profile.org_id) {
      return {
        error:
          "Your account is not linked to an organization. Please contact support.",
      };
    }

    const { data: org, error: orgError } = await admin
      .from("organizations")
      .select("id, owner_id, is_deleted")
      .eq("id", profile.org_id)
      .maybeSingle<{ id: string; owner_id: string | null; is_deleted: boolean }>();

    if (orgError) {
      return { error: "Unable to verify your account. Please try again." };
    }

    if (!org || org.owner_id !== profile.id) {
      return {
        error:
          "Only the account owner can delete this account. Ask an owner or admin to remove you from Settings → Members.",
      };
    }

    if (org.is_deleted) {
      return { error: "This account has already been deleted." };
    }

    // Retire the organization: billing teardown, teams closed, kill flag set.
    // The comment is the only explanation that survives this user's auth
    // record, so it names the actor, the path and the date.
    const deletion = await softDeleteOrganization(org.id, {
      actorId: profile.id,
      comment: `Owner ${profile.display_name ?? (email || profile.id)} deleted their account from Settings → Security on ${new Date().toISOString()}. Self-service deletion: subscriptions cancelled, card on file removed, teams closed.`,
    });

    if (!deletion.deleted) {
      return {
        error: "Failed to delete your account. Please contact support.",
      };
    }

    if (deletion.warnings.length > 0) {
      // The account IS deleted — access is cut and the card is gone — but some
      // teardown step needs a human. Never surface this to the user; it is an
      // operator concern.
      console.error(
        `[account-delete] org ${org.id} deleted with warnings`,
        deletion.warnings,
      );
    }

    // Retire the user_profile.
    //
    // `auth_id` is NOT set here: user_profile_auth_id_fkey references
    // auth.users ON DELETE SET NULL, so the database nulls it the instant the
    // auth user goes below. That is the deletion marker every auth loader
    // gates on (`.not("auth_id", "is", null)`), and having Postgres own it
    // means no deletion path can forget it or half-write it.
    //
    // `status` is status_values_enum, which has no "DELETED"/"INACTIVE"
    // member — SUSPENDED_BY_ORG is the one that means the tenant did this to
    // itself. `is_active` is the other flag those same loaders filter on;
    // neither is derivable from the auth user, so both are still written here.
    const { error: profileUpdateError } = await admin
      .from("user_profile")
      .update({
        is_active: false,
        status: "SUSPENDED_BY_ORG",
        updated_at: new Date().toISOString(),
      })
      .eq("id", profile.id);

    if (profileUpdateError) {
      console.error(
        `[account-delete] profile ${profile.id} could not be marked deleted`,
        profileUpdateError,
      );
      return {
        error: "Failed to delete your account. Please contact support.",
      };
    }

    // Delete the Supabase auth user.
    const { error: deleteUserError } = await admin.auth.admin.deleteUser(
      user.id,
    );

    if (deleteUserError) {
      // The org is already retired and the profile deactivated, so the account
      // is unusable either way — but the login record lingering is a support
      // problem, not a user-facing one.
      console.error(
        `[account-delete] auth user ${user.id} could not be deleted`,
        deleteUserError,
      );
      return {
        error: "Failed to delete your account. Please contact support.",
      };
    }

    return { success: true };
  } catch (error) {
    console.error("[account-delete] unexpected failure", error);
    return {
      error: "Something went wrong while deleting your account.",
    };
  }
}

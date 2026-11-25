import "server-only";

import { cache } from "react";

import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";
import type { ProfilePageData, ProfilePageError } from "@/lib/profile/types";
import { UserLevel } from "@/lib/constants";
import { getAssignedActiveTeams } from "@/lib/team/queries";
import { ORG_DELETED_MESSAGE } from "@/lib/org/status";

type UserProfileRow = {
  id: string;
  org_id: string | null;
  user_level: "ORG" | "TEAM";
  display_name: string | null;
  is_admin: boolean;
  mobile: string | null;
};

type TeamNameRow = {
  name: string;
  country: string | null;
};

type MasterTeamRow = {
  name: string;
  country: string | null;
};

type OrganizationRow = {
  owner_id: string | null;
  is_deleted: boolean;
};

/**
 * The signed-in user's profile, deduplicated per request — the dashboard
 * layout, the auth-session loader and the business fallback all read it on a
 * single render.
 */
export const getProfilePageData = cache(async function getProfilePageData(): Promise<
  ProfilePageData | ProfilePageError
> {
  const user = await getAuthUser();

  if (!user) {
    return { message: "You must be signed in to view your profile." };
  }

  const admin = createAdminClient();

  // `getAuthUser()` already verified this user against the Auth API and its
  // result carries the email, so there is no second admin.auth.admin
  // .getUserById() round trip here — it returned the same record.
  const email = user.email;
  if (!email) {
    return { message: "Your account does not have an email address." };
  }

  const { data: profile, error: profileError } = await admin
    .from("user_profile")
    .select("id, org_id, user_level, display_name, is_admin, mobile")
    .eq("is_active", true)
    .eq("status", "ACTIVE")
    .eq("id", user.id)
    .not("auth_id", "is", null)
    .maybeSingle<UserProfileRow>();

  if (profileError) {
    return { message: "Unable to load your profile." };
  }

  if (!profile) {
    return { message: "No active profile was found for your account." };
  }

  // Account kind is declared on the profile (user_level).
  const isOrgLevel = profile.user_level === "ORG" && profile.org_id !== null;
  const isTeamLevel = !isOrgLevel && profile.org_id !== null;

  if (!isOrgLevel && !isTeamLevel) {
    return { message: "Your profile level could not be determined." };
  }

  // The org-wide kill switch, checked before anything else is loaded.
  //
  // This is THE chokepoint for a deleted tenant: the dashboard layout, every
  // API route (via resolveActiveContext) and every server action that resolves
  // a team all build on this loader, so refusing here logs out the owner AND
  // every member of the org at once — members' auth users still exist, and
  // nothing else would stop them signing back into a deleted account.
  const { data: org, error: orgError } = await admin
    .from("organizations")
    .select("owner_id, is_deleted")
    .eq("id", profile.org_id!)
    .maybeSingle<OrganizationRow>();

  if (orgError) {
    return { message: "Unable to load your organization details." };
  }

  // Fails closed: no org row is not a live tenant either.
  if (!org || org.is_deleted) {
    return { message: ORG_DELETED_MESSAGE, code: "ORG_DELETED" };
  }

  let orgName: string | null = null;
  let teamName: string | null = null;
  let companyName: string | null = null;
  let country: string | null = null;
  let isOrgOwner = false;

  if (isTeamLevel) {
    // Team membership lives in user_team_assignments — a team-level user may
    // belong to several teams; show them all (no "default" team exists).
    const assigned = await getAssignedActiveTeams(profile.id, profile.org_id!);
    if (assigned.length === 0) {
      return { message: "You are not assigned to any team." };
    }

    teamName = assigned.map((team) => team.name).join(", ");

    // Company details are only unambiguous for single-team members.
    if (assigned.length === 1) {
      const { data: team, error: teamError } = await admin
        .from("teams")
        .select("name, country")
        .eq("id", assigned[0]!.id)
        .maybeSingle<TeamNameRow>();

      if (teamError || !team?.name) {
        return { message: "Unable to load your team details." };
      }

      companyName = team.name;
      country = team.country;
    }
  }

  if (isOrgLevel) {
    // Ownership comes from the org row fetched above — including for a
    // brand-new owner who hasn't completed the "create your business" step
    // (see lib/onboarding/actions.ts createFirstTeam) and so has no master
    // team to read a name from. The dashboard layout gates on
    // teamState.teams.length === 0 and shows the setup dialog rather than
    // ever rendering org/company details for such a profile.
    isOrgOwner = org.owner_id === profile.id;

    const { data: masterTeam, error: masterTeamError } = await admin
      .from("teams")
      .select("name, country")
      .eq("org_id", profile.org_id!)
      .eq("is_master", true)
      .maybeSingle<MasterTeamRow>();

    if (masterTeamError) {
      return { message: "Unable to load your organization details." };
    }

    if (masterTeam?.name) {
      orgName = masterTeam.name;
      companyName = masterTeam.name;
      country = masterTeam.country;
    }
  }

  return {
    email,
    userId: profile.id,
    displayName: profile.display_name,
    userLevel: isOrgLevel ? UserLevel.ORG : UserLevel.TEAM,
    orgName,
    teamName,
    isOrgOwner,
    isAdmin: Boolean(profile.is_admin),
    orgId: profile.org_id,
    mobile: profile.mobile,
    companyName,
    country,
  };
});

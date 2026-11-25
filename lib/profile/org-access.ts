import type { ProfilePageData } from "@/lib/profile/types";
import { UserLevel } from "@/lib/constants";

/**
 * Org level = a global (ORG-scope) role is assigned (userLevel is derived
 * from user_profile.global_role_id); team_id does not decide the level.
 */
export function isOrgLevelProfile(profile: ProfilePageData): boolean {
  return profile.userLevel === UserLevel.ORG && profile.orgId !== null;
}

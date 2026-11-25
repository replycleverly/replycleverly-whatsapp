import { BUSINESS_PERMISSIONS } from "../constants";

/**
 * Team-detail tabs map onto the unified permission categories: members →
 * Members, roles → Roles, and business/branding/SSO → Settings (they are all
 * business-settings surfaces, so one category gates the three tabs).
 */
export const TEAM_DETAIL_PERMISSIONS = {
  VIEW_BUSINESS: BUSINESS_PERMISSIONS.VIEW,
  EDIT_BUSINESS: BUSINESS_PERMISSIONS.EDIT,
  // Members permissions are ORG-scoped (permission_slugs.allowed_scope) —
  // only organization-level roles may carry them.
  VIEW_MEMBERS: "members.view",
  EDIT_MEMBERS: "members.manage",
  VIEW_ROLES: "roles.view",
  EDIT_ROLES: "roles.manage",
  VIEW_BRANDING: BUSINESS_PERMISSIONS.VIEW,
  EDIT_BRANDING: BUSINESS_PERMISSIONS.EDIT,
  VIEW_SSO: BUSINESS_PERMISSIONS.VIEW,
  EDIT_SSO: BUSINESS_PERMISSIONS.EDIT,
} as const;

export type TeamDetailPermissionSlug =
  (typeof TEAM_DETAIL_PERMISSIONS)[keyof typeof TEAM_DETAIL_PERMISSIONS];

// Must match the plan_permissions.permission_code seeded for SSO and the code
// mapped to the `sso` client feature in lib/plans/features.ts. Keeping these in
// sync prevents the UI unlocking while server actions reject (or vice versa).
export const PLAN_PERMISSION_SSO = "sso_saml_enabled";

export function businessDetailPath(teamId: string): string {
  return `/dashboard/settings/business/${teamId}`;
}

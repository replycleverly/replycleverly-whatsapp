import type { TeamDetailPermissionSlug } from "./constants";
import type { PermissionModule } from "./permission-catalog";

export type TeamAuthMethod = "email" | "sso";

export type TeamOverviewData = {
  id: string;
  name: string;
  description: string | null;
  website: string | null;
  email: string | null;
  phone: string | null;
  address1: string | null;
  address2: string | null;
  country: string | null;
  createdAt: string;
};

export type TeamMemberRow = {
  id: string;
  userId: string;
  displayName: string | null;
  email: string;
  roleId: string | null;
  roleName: string | null;
  isActive: boolean;
  /** Tenant admin rank (user_profile.is_admin). */
  isAdmin: boolean;
  /** Org owner (organizations.owner_id) — untouchable from the dashboard. */
  isOwner: boolean;
  /** True when the member has a live-agent presence row for this team. */
  isLiveAgent: boolean;
  /** Account scope: ORG-level users operate across the org, TEAM-level users
   *  are locked to their assigned teams. */
  userLevel: "ORG" | "TEAM";
  /** Teams the member is assigned to (user_team_assignments — the single
   *  source of truth for team membership). */
  teams: Array<{ id: string; name: string }>;
  /** When the member's account (user profile) was created. */
  createdAt: string;
  /** When the member's account was last updated (null if never). */
  updatedAt: string | null;
  /** Remove from the business in view — true only when the member actually
   *  holds a user_team_assignments row for that team. */
  canRemove: boolean;
  /** Remove from the whole organization (every team, duty cleared, account
   *  deactivated). Needs the org-scoped members.manage slug, like adding. */
  canRemoveFromOrg: boolean;
  canEdit: boolean;
  canToggleAdmin: boolean;
  isSelf: boolean;
};

export type TeamRoleRow = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  memberCount: number;
  createdAt: string;
  canEdit: boolean;
  canRemove: boolean;
};

export type PermissionCatalogItem = {
  slug: string;
  displayName: string | null;
  description: string | null;
  isActive: boolean;
};

export type RolePermissionAssignment = {
  permissionSlug: string;
  isActive: boolean;
};

export type TeamBrandingData = {
  brandingEnabled: boolean;
  poweredByText: string | null;
  website: string | null;
  logoUrl: string | null;
  /**
   * Org-level whitelabel entitlement (plan-included or paid add-on). When
   * false the powered-by fields are locked: the badge stays ON and branding
   * edits are rejected server-side.
   */
  whitelabelActive: boolean;
};

export type TeamSsoProviderDetails = {
  id: string;
  domains: string[];
  providerType: string;
  createdAt: string;
  updatedAt: string | null;
};

/**
 * App-side mirror of a team's SAML provider config, stored in teams.sso_config.
 * GoTrue's auth.sso_providers holds the authoritative SAML crypto/metadata; here
 * we keep only what the config form needs to seed itself and what provisioning
 * needs (domains, default role). The raw metadata XML is NOT stored (GoTrue has
 * it) — only the `source` flag records how the provider was configured.
 */
export type TeamSsoConfig = {
  type: "saml";
  source: "metadata_url" | "metadata_xml";
  metadataUrl: string | null;
  domains: string[];
  attributeMapping: Record<string, unknown> | null;
  /** Role assigned to auto-provisioned members; null = plain team member. */
  defaultRoleId: string | null;
  updatedAt: string;
};

export type TeamSsoData = {
  ssoEnabled: boolean;
  ssoProviderId: string | null;
  ssoAutoProvision: boolean;
  provider: TeamSsoProviderDetails | null;
  config: TeamSsoConfig | null;
};

export type TeamDetailCapabilities = {
  canViewOverview: boolean;
  canEditOverview: boolean;
  canViewBranding: boolean;
  canEditBranding: boolean;
  canToggleBranding: boolean;
  canViewSso: boolean;
  canEnableSso: boolean;
  canMutateSso: boolean;
  canViewMembers: boolean;
  canEditMembers: boolean;
  canViewRoles: boolean;
  canEditRoles: boolean;
  canAssignTeamAdmin: boolean;
  visibleTabs: {
    overview: boolean;
    members: boolean;
    roles: boolean;
    sso: boolean;
    branding: boolean;
  };
};

export type TeamDetailPageData = {
  teamId: string;
  teamName: string;
  overview: TeamOverviewData | null;
  branding: TeamBrandingData | null;
  planBrandingAllowed: boolean;
  sso: TeamSsoData | null;
  planSsoAllowed: boolean;
  members: TeamMemberRow[];
  roles: TeamRoleRow[];
  roleOptions: Array<{ id: string; name: string }>;
  authMethod: TeamAuthMethod;
  capabilities: TeamDetailCapabilities;
  permissionSlugs: TeamDetailPermissionSlug[];
};

export type TeamDetailPageError = {
  message: string;
  denied?: boolean;
};

export type TeamMembersPageData = {
  teamId: string;
  teamName: string;
  /** The current page of members (server-side pagination). */
  members: TeamMemberRow[];
  /** Total members matching the search across all pages. */
  totalMembers: number;
  /** 1-based page number. */
  page: number;
  pageSize: number;
  /** The applied (trimmed) search term. */
  search: string;
  /** Applied user-level filter (org-level viewers only). */
  userLevel: "ORG" | "TEAM" | null;
  /** Applied team filter (org-level viewers only). */
  filterTeamId: string | null;
  /** Org teams for the filter + team assignment selectors. */
  teams: Array<{ id: string; name: string }>;
  /** Whether the viewer is an org-level user (sees filters, whole org). */
  viewerIsOrgLevel: boolean;
  authMethod: TeamAuthMethod;
  /** Module matrix for the add/edit dialogs (from permission_slugs). */
  permissionCatalog: PermissionModule[];
  canEdit: boolean;
  /** Adding members requires the dedicated org-scoped members.manage slug. */
  canAddMembers: boolean;
  canAssignTeamAdmin: boolean;
};

export type TeamMembersPageError = {
  message: string;
  denied?: boolean;
};

export type TeamRolesPageData = {
  teamId: string;
  teamName: string;
  roles: TeamRoleRow[];
  canEdit: boolean;
};

export type TeamRolesPageError = {
  message: string;
  denied?: boolean;
};

export type TeamSsoPageData = {
  teamId: string;
  teamName: string;
  sso: TeamSsoData;
  planSsoAllowed: boolean;
  canEnableSso: boolean;
  canMutateSso: boolean;
  roleOptions: Array<{ id: string; name: string }>;
};

export type TeamSsoPageError = {
  message: string;
  denied?: boolean;
};

export type TeamDetailMutationResult = {
  error?: string;
  success?: string;
};

export type AddTeamRoleResult = TeamDetailMutationResult & {
  /** Id of the newly created role, present on success. */
  roleId?: string;
};

import type { UserLevel } from "@/lib/constants";

export type BusinessTeamRow = {
  id: string;
  name: string;
  /** Business on/off. An organization must always keep at least one business
   *  active, so the last active row cannot be switched off (or deleted). */
  isActive: boolean;
  /** Master switch for every customer-facing channel (widget, WhatsApp, …). */
  channelsEnabled: boolean;
  /** Platform suspension (teams.status), set by the administrator and not by
   *  anyone in this organization. The row stays visible and every control on it
   *  is inert until the suspension is lifted. */
  isAdminSuspended: boolean;
  isMaster: boolean;
  createdAt: string;
  canToggleActive: boolean;
  canToggleChannels: boolean;
  canDelete: boolean;
  canViewDetail: boolean;
};

export type BusinessPageData = {
  userLevel: UserLevel;
  isOrgView: boolean;
  teams: BusinessTeamRow[];
  /** User may add (permission + under plan limit). */
  canAddVendorClient: boolean;
  /** User has create permission (org owner/admin or settings.business.create). */
  canCreateTeam: boolean;
  /** At plan limit but still allowed to see a disabled Add control. */
  isVendorClientLimitReached: boolean;
  orgName: string | null;
  orgDescription: string | null;
  canEditOrganization: boolean;
};

export type BusinessPageError = {
  message: string;
  denied?: boolean;
  redirectTo?: string;
};

export type BusinessMutationResult = {
  error?: string;
  success?: string;
};

/**
 * Minimal "current business" used as a fallback when the full org-level
 * business overview cannot be loaded (e.g. team-level users or denied access).
 * Always derived from the dashboard auth session's selected/active team so the
 * profile page can still let the user rename their business.
 */
export type BusinessFallbackData = {
  teamId: string;
  teamName: string;
  orgName: string | null;
  canRename: boolean;
};

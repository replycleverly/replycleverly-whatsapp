import { UserLevel } from "@/lib/constants";

export type ProfilePageData = {
  email: string;
  userId: string;
  displayName: string | null;
  userLevel: UserLevel;
  orgName: string | null;
  teamName: string | null;
  isOrgOwner: boolean;
  isAdmin: boolean;
  orgId: string | null;
  mobile: string | null;
  companyName: string | null;
  country: string | null;
};

export type ProfilePageError = {
  message: string;
  /**
   * Machine-readable cause, set only where a caller needs to branch on it.
   * "ORG_DELETED" is the org-wide kill flag (organizations.is_deleted) and is
   * terminal — the dashboard layout sends it to the account-deleted screen
   * instead of the ordinary login bounce, so a member of a deleted org gets an
   * explanation rather than a login form that silently returns them here.
   */
  code?: "ORG_DELETED";
};

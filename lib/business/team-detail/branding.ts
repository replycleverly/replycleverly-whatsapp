import "server-only";

import { and, eq } from "drizzle-orm";

import { teams } from "@/lib/db/schema";

/*
 * The plan gate for powered-by customization is the org-level whitelabel
 * entitlement — see lib/plans/whitelabel.ts (isWhitelabelActiveForOrg). The
 * old `branding_enabled` plan-permission check that lived here was dead: that
 * permission code was never seeded in the database.
 */

export function activeTeamBrandingWhere(teamId: string, orgId: string) {
  return and(
    eq(teams.id, teamId),
    eq(teams.orgId, orgId),
    eq(teams.status, "ACTIVE"),
    eq(teams.isActive, true),
    eq(teams.isDeleted, false),
  );
}

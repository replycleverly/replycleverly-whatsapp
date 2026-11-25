import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  organizations,
  planPermissions,
  planPermissionsAssignment,
  pricingPlans,
  teams,
} from "@/lib/db/schema";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLAN_PERMISSION_SSO } from "./constants";
import type { TeamSsoProviderDetails } from "./types";

export async function isTeamSsoAllowedByPlan(teamId: string): Promise<boolean> {
  const db = getDb();

  const [row] = await db
    .select({
      allowed: sql<boolean>`lower(COALESCE(${planPermissionsAssignment.limitValue}, ${planPermissions.defaultValue})) = 'true'`.as(
        "allowed",
      ),
    })
    .from(teams)
    .innerJoin(organizations, eq(organizations.id, teams.orgId))
    .innerJoin(pricingPlans, eq(pricingPlans.id, organizations.orgPlanId))
    .innerJoin(
      planPermissions,
      eq(planPermissions.permissionCode, PLAN_PERMISSION_SSO),
    )
    .leftJoin(
      planPermissionsAssignment,
      and(
        eq(planPermissionsAssignment.planId, pricingPlans.id),
        eq(
          planPermissionsAssignment.permissionCode,
          planPermissions.permissionCode,
        ),
      ),
    )
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.isActive, true),
        eq(teams.isDeleted, false),
        eq(organizations.isActive, true),
        eq(pricingPlans.isActive, true),
      ),
    )
    .limit(1);

  return row?.allowed ?? false;
}

export function activeTeamSsoWhere(teamId: string, orgId: string) {
  return and(
    eq(teams.id, teamId),
    eq(teams.orgId, orgId),
    eq(teams.status, "ACTIVE"),
    eq(teams.isActive, true),
    eq(teams.isDeleted, false),
  );
}

type AuthSsoProviderRow = {
  id: string;
  created_at: string;
  updated_at: string | null;
  domains: string[] | null;
  saml: unknown | null;
};

export async function loadSsoProviderDetails(
  providerId: string,
): Promise<TeamSsoProviderDetails | null> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .schema("auth")
    .from("sso_providers")
    .select("id, created_at, updated_at, domains, saml")
    .eq("id", providerId)
    .maybeSingle<AuthSsoProviderRow>();

  if (error || !data) {
    return null;
  }

  return {
    id: data.id,
    domains: Array.isArray(data.domains) ? data.domains : [],
    providerType: data.saml ? "saml" : "oauth",
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  };
}

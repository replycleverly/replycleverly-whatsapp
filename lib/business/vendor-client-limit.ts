import "server-only";

import { and, count, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  organizations,
  planPermissions,
  planPermissionsAssignment,
  teams,
} from "@/lib/db/schema";
import { PLAN_PERMISSION } from "./constants";

export const VENDOR_CLIENT_LIMIT_REACHED_MESSAGE =
  "Your current plan has reached the maximum number of vendor clients. Upgrade your plan to add more.";

export type VendorClientLimitState = {
  currentCount: number;
  maxLimit: number;
  canAddMore: boolean;
};

function parsePlanLimitValue(
  assignedValue: string | null | undefined,
  defaultValue: string,
  dataType: string,
): number {
  const raw = (assignedValue ?? defaultValue).trim();

  switch (dataType) {
    case "number": {
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    case "boolean":
      return raw === "true" || raw === "1" ? 1 : 0;
    default: {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
      const asInt = parseInt(raw, 10);
      return Number.isFinite(asInt) ? asInt : 0;
    }
  }
}

export async function getVendorClientLimitState(
  orgId: string,
): Promise<VendorClientLimitState> {
  const db = getDb();

  const [orgRow] = await db
    .select({
      orgPlanId: organizations.orgPlanId,
      extraBusinesses: organizations.extraBusinesses,
    })
    .from(organizations)
    .where(and(eq(organizations.id, orgId), eq(organizations.isActive, true)))
    .limit(1);

  if (!orgRow) {
    return { currentCount: 0, maxLimit: 0, canAddMore: false };
  }

  const [permissionRow] = await db
    .select({
      assignedValue: planPermissionsAssignment.limitValue,
      defaultValue: planPermissions.defaultValue,
      dataType: planPermissions.dataType,
    })
    .from(planPermissions)
    .leftJoin(
      planPermissionsAssignment,
      and(
        eq(
          planPermissions.permissionCode,
          planPermissionsAssignment.permissionCode,
        ),
        eq(planPermissionsAssignment.planId, orgRow.orgPlanId),
      ),
    )
    .where(
      eq(planPermissions.permissionCode, PLAN_PERMISSION.MAX_VENDOR_CLIENTS),
    )
    .limit(1);

  const planMaxLimit = permissionRow
    ? parsePlanLimitValue(
      permissionRow.assignedValue,
      permissionRow.defaultValue,
      permissionRow.dataType,
    )
    : 0;

  // Effective limit = plan limit + any purchased "additional business" add-ons.
  const extraBusinesses = Math.max(0, Number(orgRow.extraBusinesses ?? 0));
  const maxLimit = planMaxLimit + extraBusinesses;

  const [countRow] = await db
    .select({ value: count() })
    .from(teams)
    .where(
      and(
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
        eq(teams.isMaster, false),
      ),
    );

  const currentCount = Number(countRow?.value ?? 0);

  return {
    currentCount,
    maxLimit,
    canAddMore: currentCount < maxLimit,
  };
}

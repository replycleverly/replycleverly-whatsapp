"use server";

import { isDbConfigured } from "@/lib/db";
import { resolveActiveTeamId } from "@/lib/dashboard/active-team";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import {
  getAuditLogPage,
  type AuditLogFilter,
  type AuditLogPage,
} from "@/lib/audit/queries";

/** "yyyy-mm-dd" or null — rejects anything else (including invalid dates). */
function sanitizeDate(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`)) ? null : trimmed;
}

/**
 * Fetch one page of the active team's audit trail (20 per page, optional
 * inclusive event-date bounds). Called from the client-side audit widget so
 * filtering/paging never reloads the page or touches the URL. Enterprise-gated
 * (features.auditLogs) and scoped to the session's active team.
 */
export async function fetchAuditLogAction(
  filter: AuditLogFilter,
): Promise<AuditLogPage | { error: string }> {
  if (!isDbConfigured()) {
    return { error: "Service unavailable." };
  }

  // Same gate as the page — a non-Enterprise org can't read the trail here.
  const { features } = await fetchCurrentPlanFeatures();
  if (!features.auditLogs) {
    return { error: "Audit Logs are available on the Enterprise plan." };
  }

  const teamId = await resolveActiveTeamId();
  if (!teamId) {
    return { error: "Select a business first." };
  }

  return await getAuditLogPage(teamId, {
    page: Math.max(1, Math.floor(filter.page ?? 1)),
    from: sanitizeDate(filter.from),
    to: sanitizeDate(filter.to),
  });
}

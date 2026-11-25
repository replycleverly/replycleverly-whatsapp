import "server-only";

import type { BusinessAccessContext } from "@/lib/business/permissions";

/**
 * Dedicated permissions for the Booking surfaces (permission_slugs, scope
 * BOTH — grantable to org-level and team-level members; team-level holders are
 * limited to their own teams by the team-resolution layer, exactly like
 * live_agent.*).
 */
export const APPOINTMENT_PERMISSIONS = {
  VIEW: "appointment.view",
  MANAGE: "appointment.manage",
} as const;

/** Open the Booking screens and see appointments. Owner and admins bypass. */
export function canViewBooking(ctx: BusinessAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }
  // manage implies view through the slug hierarchy; check both defensively.
  const slugs = ctx.permissionSlugs as Set<string>;
  return (
    slugs.has(APPOINTMENT_PERMISSIONS.VIEW) ||
    slugs.has(APPOINTMENT_PERMISSIONS.MANAGE)
  );
}

/** Book, reschedule, cancel, and manage resources / calendars / availability. */
export function canManageBooking(ctx: BusinessAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }
  return (ctx.permissionSlugs as Set<string>).has(
    APPOINTMENT_PERMISSIONS.MANAGE,
  );
}

import "server-only";

import type { BusinessAccessContext } from "@/lib/business/permissions";

/**
 * Dedicated permissions for the Questionnaires surfaces (permission_slugs,
 * scope BOTH — team-level holders are limited to their own teams by the
 * team-resolution layer, exactly like appointment.*).
 */
export const QUESTIONNAIRE_PERMISSIONS = {
  VIEW: "questionnaire.view",
  MANAGE: "questionnaire.manage",
} as const;

/** Open the Questionnaires screens and read responses. Owner and admins bypass. */
export function canViewQuestionnaires(ctx: BusinessAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }
  // manage implies view through the slug hierarchy; check both defensively.
  const slugs = ctx.permissionSlugs as Set<string>;
  return (
    slugs.has(QUESTIONNAIRE_PERMISSIONS.VIEW) ||
    slugs.has(QUESTIONNAIRE_PERMISSIONS.MANAGE)
  );
}

/** Create, edit, publish, close, delete, and switch the feature on or off. */
export function canManageQuestionnaires(ctx: BusinessAccessContext): boolean {
  if (ctx.isOrgOwner || ctx.isAdmin) {
    return true;
  }
  return (ctx.permissionSlugs as Set<string>).has(
    QUESTIONNAIRE_PERMISSIONS.MANAGE,
  );
}

export {
  MANAGE_DENIED_MESSAGE as MANAGE_DENIED_REASON,
  VIEW_DENIED_MESSAGE as VIEW_DENIED_REASON,
} from "./messages";

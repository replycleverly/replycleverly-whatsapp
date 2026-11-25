"use server";

import { revalidatePath } from "next/cache";

import { purgeWidgetConfigCache } from "@/lib/ai-agent/widget-cache";
import { and, count, eq, inArray, or } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  chatbotScripts,
  rolePermissions,
  roles,
  teams,
  userProfile,
  userTeamAssignments,
} from "@/lib/db/schema";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit/log";
import { guardRankedTarget } from "@/lib/access/rank";
import { releaseAgentConversations } from "@/lib/conversations/ownership";
import {
  PLATFORM_ADMIN_REMOVAL_MESSAGE,
  isPlatformAdminAccount,
} from "@/lib/access/platform-admin";
import { activeTeamBrandingWhere } from "./branding";
import { isWhitelabelActiveForOrg } from "@/lib/plans/whitelabel";
import { requirePlanFeature } from "@/lib/plans/features";
import {
  DEFAULT_WHITE_LABEL,
  readWhiteLabelConfig,
} from "@/lib/ai-agent/white-label";
import { activeTeamSsoWhere, isTeamSsoAllowedByPlan } from "./sso";
import {
  createSamlProvider,
  deleteSamlProvider,
  updateSamlProvider,
} from "./sso-admin";
import { businessDetailPath } from "./constants";
import { loadActiveSlugScopes } from "./permission-catalog-db";
import {
  canAddMembers,
  canAssignTeamAdmin,
  canEditBranding,
  canEditMember,
  canEditMembersTab,
  canEditOverviewTab,
  canEditRolesTab,
  canEnableSso,
  canMutateSso,
  canRemoveMember,
  canRemoveMemberFromOrg,
  canToggleBranding,
  canViewBrandingTab,
  canViewOverviewTab,
  canViewSsoTab,
} from "./permissions";
import {
  getTeamAuthMethod,
  getTeamDetailAccessContext,
  getTeamMembersPageData,
  getTeamRolesPageData,
  getTeamSsoPageData,
  loadTeamOverview,
  type TeamMembersQuery,
} from "./queries";
import {
  addMemberSchema,
  addRoleSchema,
  addTeamMemberWithAccessSchema,
  assignMemberTeamsSchema,
  updateMemberAccessSchema,
  updateMemberSchema,
  updateRoleSchema,
  updateTeamBrandingSchema,
  updateTeamOverviewSchema,
  upsertTeamSsoProviderSchema,
} from "./schemas";
import { validateActiveTeamInOrg } from "@/lib/team/validation";
import type { DbTransaction } from "@/lib/db";
import { uploadBrandingLogo } from "@/lib/storage/r2";
import { getOrCreateTeamScript } from "@/lib/ai-agent/widget-mutations";
import type {
  AddTeamRoleResult,
  TeamDetailMutationResult,
  TeamOverviewData,
  TeamSsoConfig,
} from "./types";

function revalidateTeamDetail(teamId: string) {
  revalidatePath(businessDetailPath(teamId));
  revalidatePath("/dashboard/settings/business");
  revalidatePath("/dashboard/settings/members");
  revalidatePath("/dashboard/settings/sso");
}

/**
 * A role is assignable to a team member when it is one of this org's
 * TEAM-scoped, non-deleted roles (roles are org-wide; there is no per-team
 * role ownership). System roles (org_id NULL) are assignable everywhere,
 * but pass allowSystem: false when validating for mutation — their
 * name/permissions must stay untouched.
 */
async function validateTeamRole(
  roleId: string,
  orgId: string,
  { allowSystem = true }: { allowSystem?: boolean } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = getDb();
  const [role] = await db
    .select({ id: roles.id, isSystem: roles.isSystem })
    .from(roles)
    .where(
      and(
        eq(roles.id, roleId),
        or(eq(roles.orgId, orgId), eq(roles.isSystem, true)),
        eq(roles.scope, "TEAM"),
        eq(roles.isDeleted, false),
      ),
    )
    .limit(1);

  if (!role) {
    return { ok: false, error: "Selected role is not valid for this business." };
  }
  if (role.isSystem && !allowSystem) {
    return { ok: false, error: "System roles cannot be modified." };
  }
  return { ok: true };
}

export async function fetchTeamMembersPageData(
  teamId: string,
  query?: TeamMembersQuery,
) {
  return getTeamMembersPageData(teamId, query);
}

export async function fetchTeamRolesPageData(teamId: string) {
  return getTeamRolesPageData(teamId);
}

export async function fetchTeamSsoPageData(teamId: string) {
  return getTeamSsoPageData(teamId);
}

/**
 * Overview details + edit capability for the edit-team dialog on the
 * businesses table (the standalone business-detail page was retired).
 */
export async function fetchTeamOverviewData(teamId: string): Promise<
  | { ok: true; overview: TeamOverviewData; canEdit: boolean }
  | { ok: false; error: string }
> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { ok: false, error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canViewOverviewTab(access)) {
    return {
      ok: false,
      error: "You do not have permission to view this business.",
    };
  }

  const overview = await loadTeamOverview(teamId, orgId);
  if (!overview) {
    return { ok: false, error: "Business not found." };
  }

  return { ok: true, overview, canEdit: canEditOverviewTab(access) };
}

export async function updateTeamOverview(
  teamId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const parsed = updateTeamOverviewSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditOverviewTab(access)) {
    return { error: "You do not have permission to edit this business." };
  }

  const db = getDb();
  const updated = await db
    .update(teams)
    .set({
      name: parsed.data.name,
      description: parsed.data.description,
      website: parsed.data.website,
      contactEmail: parsed.data.email,
      contactPhone: parsed.data.phone,
      address1: parsed.data.address1,
      address2: parsed.data.address2,
      country: parsed.data.country,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to update business details." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "settings.business.updated",
    label: "Business details updated",
    category: "Settings",
    detail: parsed.data.name,
  });

  revalidateTeamDetail(teamId);
  return { success: "Business details saved successfully." };
}

export async function updateTeamBranding(
  teamId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const parsed = updateTeamBrandingSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canViewBrandingTab(access)) {
    return { error: "You do not have permission to view branding." };
  }

  // Powered-by customization is gated by the org-level whitelabel
  // entitlement: included on Scale/Enterprise via the `whitelabel_enabled`
  // plan permission, or purchased as the paid add-on on lower plans.
  const whitelabelActive = await isWhitelabelActiveForOrg(orgId);
  if (!whitelabelActive) {
    return {
      error:
        "Whitelabel is required to customize branding. Add the whitelabel add-on or upgrade your plan.",
    };
  }

  const db = getDb();

  const [current] = await db
    .select({
      website: teams.website,
    })
    .from(teams)
    .where(activeTeamBrandingWhere(teamId, orgId))
    .limit(1);

  if (!current) {
    return { error: "Business not found or is inactive." };
  }

  // Powered-by branding lives in chatbot_scripts.white_label (shared with the
  // AI-agent wizard and served to the widget by the worker).
  const script = await getOrCreateTeamScript(db, teamId);
  if (!script) {
    return { error: "Failed to resolve the widget config for this business." };
  }

  const currentWhiteLabel = readWhiteLabelConfig(script.whiteLabel);

  const toggleChanged =
    parsed.data.brandingEnabled !== currentWhiteLabel.enabled;
  const fieldsChanged =
    (parsed.data.poweredByText ?? DEFAULT_WHITE_LABEL.brandName) !==
      currentWhiteLabel.brandName ||
    parsed.data.website !== current.website ||
    parsed.data.logoUrl !== currentWhiteLabel.logoUrl;

  if (toggleChanged && !canToggleBranding(access)) {
    return {
      error: "You do not have permission to enable or disable branding.",
    };
  }

  if (fieldsChanged && !canEditBranding(access)) {
    return { error: "You do not have permission to edit branding fields." };
  }

  if (!toggleChanged && !fieldsChanged) {
    return { success: "No branding changes to save." };
  }

  const updated = await db
    .update(teams)
    .set({
      website: parsed.data.website,
      updatedAt: new Date(),
    })
    .where(activeTeamBrandingWhere(teamId, orgId))
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to update branding. The business may be inactive." };
  }

  await db
    .update(chatbotScripts)
    .set({
      whiteLabel: {
        ...currentWhiteLabel,
        enabled: parsed.data.brandingEnabled,
        brandName: parsed.data.poweredByText ?? DEFAULT_WHITE_LABEL.brandName,
        logoUrl: parsed.data.logoUrl,
      },
      updatedAt: new Date(),
    })
    .where(eq(chatbotScripts.id, script.id));

  await purgeWidgetConfigCache(script.widgetToken);

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "settings.branding.updated",
    label: toggleChanged
      ? parsed.data.brandingEnabled
        ? "Branding enabled"
        : "Branding disabled"
      : "Branding updated",
    category: "Settings",
  });

  revalidateTeamDetail(teamId);
  return { success: "Branding saved successfully." };
}

export async function uploadTeamBrandingLogo(
  teamId: string,
  formData: FormData,
): Promise<TeamDetailMutationResult & { logoUrl?: string | null }> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canViewBrandingTab(access)) {
    return { error: "You do not have permission to view branding." };
  }

  const whitelabelActive = await isWhitelabelActiveForOrg(orgId);
  if (!whitelabelActive) {
    return {
      error:
        "Whitelabel is required to customize branding. Add the whitelabel add-on or upgrade your plan.",
    };
  }

  if (!canEditBranding(access)) {
    return { error: "You do not have permission to upload a logo." };
  }

  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Select a logo file to upload." };
  }

  const uploadResult = await uploadBrandingLogo(teamId, file);
  if (!uploadResult.ok) {
    return { error: uploadResult.error };
  }

  const db = getDb();
  const script = await getOrCreateTeamScript(db, teamId);
  if (!script) {
    return { error: "Failed to resolve the widget config for this business." };
  }

  await db
    .update(chatbotScripts)
    .set({
      whiteLabel: {
        ...readWhiteLabelConfig(script.whiteLabel),
        logoUrl: uploadResult.logoUrl,
      },
      updatedAt: new Date(),
    })
    .where(eq(chatbotScripts.id, script.id));

  await purgeWidgetConfigCache(script.widgetToken);

  revalidateTeamDetail(teamId);
  return {
    success: "Logo uploaded successfully.",
    logoUrl: uploadResult.logoUrl,
  };
}

export async function setTeamSsoEnabled(
  teamId: string,
  enabled: boolean,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canViewSsoTab(access)) {
    return { error: "You do not have permission to view SSO settings." };
  }

  const planAllowsSso = await isTeamSsoAllowedByPlan(teamId);
  if (!planAllowsSso) {
    return {
      error: "Your plan does not include SSO. Upgrade to enable SSO.",
    };
  }

  if (enabled) {
    if (!canEnableSso(access)) {
      return { error: "You do not have permission to enable SSO." };
    }
  } else if (!canMutateSso(access)) {
    return { error: "You do not have permission to disable SSO." };
  }

  const db = getDb();

  const updated = await db
    .update(teams)
    .set({
      ssoEnabled: enabled,
      updatedAt: new Date(),
    })
    .where(activeTeamSsoWhere(teamId, orgId))
    .returning({ id: teams.id, ssoEnabled: teams.ssoEnabled });

  if (updated.length === 0) {
    return { error: "Failed to update SSO. The business may be inactive." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "settings.sso.toggled",
    label: enabled ? "SSO enabled" : "SSO disabled",
    category: "Settings",
  });

  revalidateTeamDetail(teamId);
  return {
    success: enabled ? "SSO enabled for this business." : "SSO disabled for this business.",
  };
}

/**
 * Create or update the team's SAML provider. Registers/updates the provider at
 * GoTrue (auth.sso_providers) and mirrors the app-side config into teams. A
 * successfully configured provider is immediately enabled so members can sign in.
 */
export async function saveTeamSsoProvider(
  teamId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const parsed = upsertTeamSsoProviderSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid SSO configuration.",
    };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canViewSsoTab(access)) {
    return { error: "You do not have permission to view SSO settings." };
  }

  if (!(await isTeamSsoAllowedByPlan(teamId))) {
    return { error: "Your plan does not include SSO. Upgrade to enable SSO." };
  }

  // Configuring a provider is the strong mutation — gate it like "enable".
  if (!canEnableSso(access)) {
    return { error: "You do not have permission to configure SSO." };
  }

  const db = getDb();

  const [existing] = await db
    .select({ ssoProviderId: teams.ssoProviderId })
    .from(teams)
    .where(activeTeamSsoWhere(teamId, orgId))
    .limit(1);

  if (!existing) {
    return { error: "The business may be inactive." };
  }

  const providerInput = {
    metadataUrl: parsed.data.source === "metadata_url" ? parsed.data.metadataUrl : null,
    metadataXml: parsed.data.source === "metadata_xml" ? parsed.data.metadataXml : null,
    domains: parsed.data.domains,
    attributeMapping: parsed.data.attributeMapping ?? null,
  };

  let providerId: string;
  try {
    const provider = existing.ssoProviderId
      ? await updateSamlProvider(existing.ssoProviderId, providerInput)
      : await createSamlProvider(providerInput);
    providerId = provider.id;
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Failed to register the SSO provider.",
    };
  }

  const config: TeamSsoConfig = {
    type: "saml",
    source: parsed.data.source,
    metadataUrl: providerInput.metadataUrl,
    domains: parsed.data.domains,
    attributeMapping: parsed.data.attributeMapping ?? null,
    defaultRoleId: parsed.data.defaultRoleId ?? null,
    updatedAt: new Date().toISOString(),
  };

  const updated = await db
    .update(teams)
    .set({
      ssoProviderId: providerId,
      ssoConfig: config,
      ssoAutoProvision: parsed.data.autoProvision,
      ssoEnabled: true,
      updatedAt: new Date(),
    })
    .where(activeTeamSsoWhere(teamId, orgId))
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to save SSO configuration. The business may be inactive." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: existing.ssoProviderId ? "sso.provider.updated" : "sso.provider.created",
    label: existing.ssoProviderId ? "SSO provider updated" : "SSO provider configured",
    category: "Settings",
    detail: parsed.data.domains.join(", "),
  });

  revalidateTeamDetail(teamId);
  return { success: "SSO provider saved." };
}

/**
 * Remove the team's SAML provider from GoTrue and clear the app-side config.
 * This is what fully stops IdP logins — disabling only flips the app flag.
 */
export async function deleteTeamSsoProvider(
  teamId: string,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canViewSsoTab(access)) {
    return { error: "You do not have permission to view SSO settings." };
  }

  if (!canEnableSso(access)) {
    return { error: "You do not have permission to configure SSO." };
  }

  const db = getDb();

  const [existing] = await db
    .select({ ssoProviderId: teams.ssoProviderId })
    .from(teams)
    .where(activeTeamSsoWhere(teamId, orgId))
    .limit(1);

  if (!existing) {
    return { error: "The business may be inactive." };
  }

  if (existing.ssoProviderId) {
    try {
      await deleteSamlProvider(existing.ssoProviderId);
    } catch (error) {
      return {
        error:
          error instanceof Error
            ? error.message
            : "Failed to remove the SSO provider.",
      };
    }
  }

  await db
    .update(teams)
    .set({
      ssoProviderId: null,
      ssoConfig: null,
      ssoEnabled: false,
      ssoAutoProvision: false,
      updatedAt: new Date(),
    })
    .where(activeTeamSsoWhere(teamId, orgId));

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "sso.provider.deleted",
    label: "SSO provider removed",
    category: "Settings",
  });

  revalidateTeamDetail(teamId);
  return { success: "SSO provider removed." };
}

/** Toggle domain-based auto-provisioning for the team (config flag only). */
export async function setTeamSsoAutoProvision(
  teamId: string,
  enabled: boolean,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canViewSsoTab(access)) {
    return { error: "You do not have permission to view SSO settings." };
  }

  if (!(await isTeamSsoAllowedByPlan(teamId))) {
    return { error: "Your plan does not include SSO. Upgrade to enable SSO." };
  }

  if (!canMutateSso(access)) {
    return { error: "You do not have permission to change SSO settings." };
  }

  const db = getDb();

  const updated = await db
    .update(teams)
    .set({ ssoAutoProvision: enabled, updatedAt: new Date() })
    .where(activeTeamSsoWhere(teamId, orgId))
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to update auto-provisioning. The business may be inactive." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "settings.sso.auto_provision.toggled",
    label: enabled
      ? "SSO auto-provisioning enabled"
      : "SSO auto-provisioning disabled",
    category: "Settings",
  });

  revalidateTeamDetail(teamId);
  return {
    success: enabled
      ? "Auto-provisioning enabled."
      : "Auto-provisioning disabled.",
  };
}

export async function addTeamMember(
  teamId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  // Adding members requires the dedicated org-scoped members.manage slug.
  if (!canAddMembers(access)) {
    return { error: "You do not have permission to add members." };
  }

  // Team collaboration is a PAID feature. The Members page renders behind
  // resolvePlanLock, but that only hides the UI — this action is reachable
  // without it, so the paywall has to be enforced here too or a Free-plan org
  // can add members anyway. Same feature key the page gates on.
  const planLocked = await requirePlanFeature(orgId, "rolesPermissions");
  if (planLocked) return planLocked;

  const authMethod = await getTeamAuthMethod(teamId);
  const parsed = addMemberSchema.safeParse({
    ...(typeof input === "object" && input !== null ? input : {}),
    authMethod,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  // Per-member admin flags no longer exist; "admin" access is granted by
  // assigning a role that carries the full permission set.
  if (parsed.data.isAdmin && !canAssignTeamAdmin(access)) {
    return { error: "You do not have permission to assign team admins." };
  }

  if (parsed.data.roleId) {
    const roleCheck = await validateTeamRole(parsed.data.roleId, orgId);
    if (!roleCheck.ok) {
      return { error: roleCheck.error };
    }
  }

  const admin = createAdminClient();
  const db = getDb();
  const email = parsed.data.email.toLowerCase();

  const { data: existingProfile } = await admin
    .from("user_profile")
    .select("id, org_id")
    .eq("email_id", email)
    .maybeSingle<{ id: string; org_id: string | null }>();

  if (existingProfile) {
    return { error: "A user with this email already exists." };
  }

  let authUserId: string;
  // Email-auth members are invited (pending until they accept); SSO members
  // are provisioned immediately.
  let pendingInvite = false;
  // Only delete auth users we actually created during cleanup, never a
  // pre-existing account we linked to.
  let createdAuthUser = true;

  if (authMethod === "email") {
    // Invite by email so the configured auth SMTP sends a verify / set-password
    // email. The invite link routes through /auth/callback, which exchanges the
    // code for a session and forwards the user to /auth/update-password.
    const baseUrl = (
      process.env.NEXT_PUBLIC_SITE_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "https://app.replycleverly.com"
    ).replace(/\/+$/, "");
    const redirectTo = `${baseUrl}/auth/callback?next=/auth/update-password`;

    const { data: invited, error: inviteError } =
      await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo,
        data: { display_name: parsed.data.displayName },
      });

    if (inviteError || !invited?.user) {
      const message = inviteError?.message ?? "";
      const alreadyRegistered =
        /already.*(registered|exist)/i.test(message) ||
        // Supabase returns this code for duplicate auth users.
        (inviteError as { code?: string } | null)?.code ===
          "email_exists";

      if (alreadyRegistered) {
        // Best-effort: link the existing auth user instead of failing.
        const { data: existing } =
          await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        const match = existing?.users.find(
          (user) => user.email?.toLowerCase() === email,
        );

        if (!match) {
          return {
            error:
              "This email is already registered but the account could not be linked. Please contact support.",
          };
        }

        authUserId = match.id;
        createdAuthUser = false;
      } else {
        return {
          error: inviteError?.message ?? "Failed to send invite email.",
        };
      }
    } else {
      authUserId = invited.user.id;
    }

    pendingInvite = true;
  } else {
    const { data: createdUser, error: createError } =
      await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { display_name: parsed.data.displayName },
      });

    if (createError || !createdUser.user) {
      return {
        error: createError?.message ?? "Failed to create user account.",
      };
    }

    authUserId = createdUser.user.id;
  }

  const [profile] = await db
    .insert(userProfile)
    .values({
      id: authUserId,
      emailId: email,
      orgId,
      authId: authUserId,
      displayName: parsed.data.displayName,
      authProvider: authMethod === "sso" ? "sso" : "email",
      invitedBy: access.userId,
      invitedAt: new Date(),
      // Pending until the invited user accepts (sets their password). SSO
      // members are provisioned as accepted immediately.
      acceptedAt: pendingInvite ? null : new Date(),
      // Admins carry the rank flag and are always ORG-level (DB CHECK
      // user_profile_admin_is_org_level).
      isAdmin: parsed.data.isAdmin,
      userLevel: parsed.data.isAdmin ? "ORG" : "TEAM",
    })
    .returning({ id: userProfile.id });

  if (!profile) {
    if (createdAuthUser) {
      await admin.auth.admin.deleteUser(authUserId);
    }
    return { error: "Failed to create user profile." };
  }

  await db.insert(userTeamAssignments).values({
    userId: profile.id,
    teamId,
    roleId: parsed.data.roleId ?? null,
  });

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: pendingInvite ? "member.invited" : "member.added",
    label: pendingInvite ? "Team member invited" : "Team member added",
    category: "Members",
    detail: parsed.data.displayName
      ? `${parsed.data.displayName} — ${email}`
      : email,
  });

  revalidateTeamDetail(teamId);
  return {
    success: pendingInvite
      ? "Invite email sent. The member can set their password from the email link."
      : "Member added successfully.",
  };
}

/**
 * Single team-management entry point used by Settings → Members. Creates a team
 * member by email invite (Supabase sends the verify / set-password email — no
 * admin-entered password), assigns a per-member role carrying the chosen
 * module permissions, and — for Live Agents — seeds an offline presence row and
 * grants live-agent eligibility so they appear on the Live Agents page.
 *
 * Access type → permissions:
 *  - "Admin"      → full access (all catalog read+edit slugs), isAdmin = true.
 *  - "Live Agent" → only the chosen module slugs; also a live agent.
 *  - "Custom"     → only the chosen module slugs.
 */
export async function addTeamMemberWithAccess(
  teamId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  // Adding members requires the dedicated org-scoped members.manage slug.
  if (!canAddMembers(access)) {
    return { error: "You do not have permission to add members." };
  }

  // Paid feature — see the note in addTeamMember. This is the entry point the
  // Members dialog actually calls, so it is the one a bypass would use.
  const planLocked = await requirePlanFeature(orgId, "rolesPermissions");
  if (planLocked) return planLocked;

  const parsed = addTeamMemberWithAccessSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const { firstName, lastName, accessType } = parsed.data;
  const isAdmin = accessType === "Admin";

  if (isAdmin && !canAssignTeamAdmin(access)) {
    return { error: "You do not have permission to assign team admins." };
  }

  // Account scope: Admins are always ORG-level, Live Agents always TEAM;
  // Custom members may be created at either level.
  const memberLevel: "ORG" | "TEAM" = isAdmin
    ? "ORG"
    : accessType === "Live Agent"
      ? "TEAM"
      : (parsed.data.userLevel ?? "TEAM");
  const orgLevelCustom = !isAdmin && memberLevel === "ORG";

  // Teams the new member joins. Custom TEAM members may pick several; Live
  // Agents stay on the current team (agent routing is per team); ORG-level
  // members hold no assignments. Empty selection falls back to the current
  // team.
  const assignedTeamIds =
    memberLevel !== "TEAM"
      ? []
      : accessType === "Custom" && parsed.data.teamIds.length > 0
        ? [...new Set(parsed.data.teamIds)]
        : [teamId];

  for (const assignedTeamId of assignedTeamIds) {
    if (assignedTeamId === teamId) continue;
    const teamCheck = await validateActiveTeamInOrg(assignedTeamId, orgId);
    if (!teamCheck.ok) {
      return { error: teamCheck.error };
    }
  }

  // Resolve the permission slugs this member should carry, validated against
  // the permission_slugs table. Org-only slugs (allowed_scope = 'ORG', e.g.
  // members.*) are never grantable to TEAM-level members.
  const slugScopes = await loadActiveSlugScopes();
  const slugs = isAdmin
    ? [...slugScopes.keys()]
    : parsed.data.permissionSlugs.filter(
        (slug) =>
          slugScopes.has(slug) &&
          (memberLevel === "ORG" || slugScopes.get(slug) !== "ORG"),
      );

  const displayName = [firstName, lastName].filter(Boolean).join(" ").trim();
  const email = parsed.data.email.toLowerCase();
  const authMethod = await getTeamAuthMethod(teamId);

  const admin = createAdminClient();
  const db = getDb();

  const { data: existingProfile } = await admin
    .from("user_profile")
    .select("id, org_id")
    .eq("email_id", email)
    .maybeSingle<{ id: string; org_id: string | null }>();

  // If this email already has an account, LINK it to this team instead of
  // failing — this lets you add an existing user (e.g. the owner themselves, or
  // someone already in your organization) as a team member / live agent.
  const linkExistingUserId =
    existingProfile &&
    (existingProfile.org_id === orgId || existingProfile.org_id == null)
      ? existingProfile.id
      : null;
  if (existingProfile && !linkExistingUserId) {
    return {
      error:
        "This email belongs to a different organization and can't be added here.",
    };
  }

  // Create a per-member role carrying the chosen module permissions. For
  // ORG-level custom members it becomes their global role; for TEAM-level
  // members it is attached to the team assignment.
  const roleName = `${displayName || email} — ${accessType}`.slice(0, 80);
  const [createdRole] = await db
    .insert(roles)
    .values({
      name: roleName,
      description: `Auto-created role for ${displayName || email} (${accessType}).`,
      orgId,
      scope: orgLevelCustom ? "ORG" : "TEAM",
      createdBy: access.userId,
    })
    .returning({ id: roles.id });

  if (!createdRole) {
    return { error: "Failed to create the member's role." };
  }

  if (slugs.length > 0) {
    await db
      .insert(rolePermissions)
      .values(
        slugs.map((slug) => ({
          roleId: createdRole.id,
          permissionSlug: slug,
        })),
      )
      .onConflictDoNothing();
  }

  // Provision (or link) the user account. If the email already exists we link
  // the existing profile; otherwise email teams are invited (Supabase sends the
  // verify / set-password email) and SSO teams are provisioned immediately.
  let profileId: string;
  let pendingInvite = false;

  if (linkExistingUserId) {
    profileId = linkExistingUserId;
    // Adding an existing user as Admin promotes their account to the admin
    // rank (owner-only, gated above); admins are always ORG-level.
    if (isAdmin) {
      await db
        .update(userProfile)
        .set({ isAdmin: true, userLevel: "ORG", updatedAt: new Date() })
        .where(eq(userProfile.id, linkExistingUserId));
    } else if (orgLevelCustom) {
      // Linking an existing user at org level: their grants move to the new
      // global role (ORG level permits carrying one — DB CHECK).
      await db
        .update(userProfile)
        .set({
          userLevel: "ORG",
          globalRoleId: createdRole.id,
          updatedAt: new Date(),
        })
        .where(eq(userProfile.id, linkExistingUserId));
    }
  } else {
    let authUserId: string;
    let createdAuthUser = true;

    if (authMethod === "email") {
      const baseUrl = (
        process.env.NEXT_PUBLIC_SITE_URL ||
        process.env.NEXT_PUBLIC_APP_URL ||
        "https://app.replycleverly.com"
      ).replace(/\/+$/, "");
      const redirectTo = `${baseUrl}/auth/callback?next=/auth/update-password`;

      const { data: invited, error: inviteError } =
        await admin.auth.admin.inviteUserByEmail(email, {
          redirectTo,
          data: { display_name: displayName },
        });

      if (inviteError || !invited?.user) {
        const message = inviteError?.message ?? "";
        const alreadyRegistered =
          /already.*(registered|exist)/i.test(message) ||
          (inviteError as { code?: string } | null)?.code === "email_exists";

        if (alreadyRegistered) {
          const { data: existing } = await admin.auth.admin.listUsers({
            page: 1,
            perPage: 1000,
          });
          const match = existing?.users.find(
            (user) => user.email?.toLowerCase() === email,
          );

          if (!match) {
            return {
              error:
                "This email is already registered but the account could not be linked. Please contact support.",
            };
          }

          authUserId = match.id;
          createdAuthUser = false;
        } else {
          return {
            error: inviteError?.message ?? "Failed to send invite email.",
          };
        }
      } else {
        authUserId = invited.user.id;
      }

      pendingInvite = true;
    } else {
      const { data: createdUser, error: createError } =
        await admin.auth.admin.createUser({
          email,
          email_confirm: true,
          user_metadata: { display_name: displayName },
        });

      if (createError || !createdUser.user) {
        return {
          error: createError?.message ?? "Failed to create user account.",
        };
      }

      authUserId = createdUser.user.id;
    }

    const [profile] = await db
      .insert(userProfile)
      .values({
        id: authUserId,
        emailId: email,
        orgId,
        authId: authUserId,
        displayName,
        authProvider: authMethod === "sso" ? "sso" : "email",
        invitedBy: access.userId,
        invitedAt: new Date(),
        acceptedAt: pendingInvite ? null : new Date(),
        // Admins carry the rank flag and are always ORG-level (DB CHECK
        // user_profile_admin_is_org_level).
        isAdmin,
        userLevel: memberLevel,
        // ORG-level custom members hold their grants on a global role.
        globalRoleId: orgLevelCustom ? createdRole.id : null,
      })
      .returning({ id: userProfile.id });

    if (!profile) {
      if (createdAuthUser) {
        await admin.auth.admin.deleteUser(authUserId);
      }
      return { error: "Failed to create user profile." };
    }
    profileId = profile.id;
  }

  // ORG-level members operate across the org and need no team assignment;
  // everyone else joins the chosen teams, all sharing the new role. Live
  // Agents are enrolled to take chats for the team they are created on.
  if (assignedTeamIds.length > 0) {
    await db
      .insert(userTeamAssignments)
      .values(
        assignedTeamIds.map((assignedTeamId) => ({
          userId: profileId,
          teamId: assignedTeamId,
          roleId: createdRole.id,
          isAgent: accessType === "Live Agent",
        })),
      )
      .onConflictDoNothing();
  }

  // Live Agent: mark the profile as an agent (agent_role is the master
  // switch; per-team enrolment is the is_agent flag set on the assignment
  // above) starting AWAY, so the member appears on the Live Agents page with
  // the Go Online / Go Offline toggle.
  if (accessType === "Live Agent") {
    await db
      .update(userProfile)
      .set({
        agentRole: "AGENT",
        agentAvailabilityStatus: "AWAY",
        updatedAt: new Date(),
      })
      .where(eq(userProfile.id, profileId));

  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: linkExistingUserId ? "member.linked" : "member.added",
    label: linkExistingUserId
      ? `Existing user added as ${accessType}`
      : `Team member added (${accessType})`,
    category: "Members",
    detail: displayName ? `${displayName} — ${email}` : email,
  });

  revalidateTeamDetail(teamId);
  revalidatePath("/dashboard/settings/live-agents");

  return {
    success: pendingInvite
      ? "Invite email sent. The member can set their password from the email link."
      : "Team member added successfully.",
  };
}

export async function updateTeamMember(
  teamId: string,
  memberId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const parsed = updateMemberSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditMembersTab(access)) {
    return { error: "You do not have permission to edit members." };
  }

  // Rank rules: no self-edit of account status, owner untouchable, admins
  // only manageable by the org owner.
  const rankError = await guardRankedTarget(orgId, access.userId, memberId);
  if (rankError) return { error: rankError };

  const db = getDb();

  // memberId is the member's user id — the membership row is keyed by
  // (user_id, team_id) and carries no admin flag.
  const [member] = await db
    .select({
      userId: userTeamAssignments.userId,
      isAdmin: userProfile.isAdmin,
    })
    .from(userTeamAssignments)
    .innerJoin(userProfile, eq(userProfile.id, userTeamAssignments.userId))
    .where(
      and(
        eq(userTeamAssignments.userId, memberId),
        eq(userTeamAssignments.teamId, teamId),
        eq(userProfile.orgId, orgId),
      ),
    )
    .limit(1);

  if (!member) {
    return { error: "Member not found." };
  }

  if (
    !canEditMember(access, { isAdmin: member.isAdmin, userId: member.userId })
  ) {
    return { error: "You do not have permission to edit this member." };
  }

  if (!parsed.data.isActive && member.userId === access.userId) {
    return { error: "You cannot deactivate your own account." };
  }

  if (parsed.data.roleId) {
    const roleCheck = await validateTeamRole(parsed.data.roleId, orgId);
    if (!roleCheck.ok) {
      return { error: roleCheck.error };
    }
  }

  const [updatedMember] = await db
    .update(userTeamAssignments)
    .set({ roleId: parsed.data.roleId ?? null })
    .where(
      and(
        eq(userTeamAssignments.userId, member.userId),
        eq(userTeamAssignments.teamId, teamId),
      ),
    )
    .returning({ userId: userTeamAssignments.userId });

  if (!updatedMember) {
    return { error: "Failed to update member." };
  }

  // Active status now lives on the user profile.
  const [updatedProfile] = await db
    .update(userProfile)
    .set({
      displayName: parsed.data.displayName,
      isActive: parsed.data.isActive,
      updatedAt: new Date(),
    })
    .where(eq(userProfile.id, member.userId))
    .returning({ id: userProfile.id, authId: userProfile.authId });

  if (!updatedProfile) {
    return { error: "Failed to update member profile." };
  }

  if (updatedProfile.authId) {
    const admin = createAdminClient();
    const { error: authUpdateError } = await admin.auth.admin.updateUserById(
      updatedProfile.authId,
      { user_metadata: { display_name: parsed.data.displayName } },
    );

    if (authUpdateError) {
      return {
        error:
          authUpdateError.message ?? "Failed to sync display name to auth.",
      };
    }
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "member.updated",
    label: parsed.data.isActive
      ? "Team member updated"
      : "Team member deactivated",
    category: "Members",
    detail: parsed.data.displayName ?? member.userId,
    metadata: { roleId: parsed.data.roleId ?? null, isActive: parsed.data.isActive },
  });

  revalidateTeamDetail(teamId);
  return { success: "Member updated successfully." };
}

export async function removeTeamMember(
  teamId: string,
  memberId: string,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  const rankError = await guardRankedTarget(orgId, access.userId, memberId);
  if (rankError) return { error: rankError };

  const db = getDb();

  // memberId is the member's user id, and the member is resolved from
  // user_profile — the same org-wide list the Members page renders. Resolving
  // from user_team_assignments instead made "Member not found" the answer for
  // anyone simply not assigned to the team in view, which is a different fact
  // and reads as data loss to the operator looking at the row.
  const [member] = await db
    .select({
      userId: userProfile.id,
      isAdmin: userProfile.isAdmin,
      displayName: userProfile.displayName,
      email: userProfile.emailId,
    })
    .from(userProfile)
    .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)))
    .limit(1);

  if (!member) {
    return { error: "Member not found." };
  }

  if (
    !canRemoveMember(access, {
      isAdmin: member.isAdmin,
      userId: member.userId,
    })
  ) {
    return { error: "You do not have permission to remove this member." };
  }

  const deleted = await db
    .delete(userTeamAssignments)
    .where(
      and(
        eq(userTeamAssignments.userId, member.userId),
        eq(userTeamAssignments.teamId, teamId),
      ),
    )
    .returning({ userId: userTeamAssignments.userId });

  // Not a member of THIS business. Says so plainly and names the business,
  // matching the tooltip on the disabled control — the member is still in the
  // organization and is removed from it on their own row, not from here.
  if (deleted.length === 0) {
    const [team] = await db
      .select({ name: teams.name })
      .from(teams)
      .where(and(eq(teams.id, teamId), eq(teams.orgId, orgId)))
      .limit(1);

    return {
      error: `${memberLabelOf(member)} is not a member of ${
        team?.name ?? "this business"
      }.`,
    };
  }

  // The chat worker refuses a former member on their next message, so any
  // conversation they still owned here would sit assigned to someone who can
  // no longer answer it — and the queue watchdog only ever watches `queued`.
  await releaseAgentConversations(member.userId, [teamId]);

  // Removing the assignment also removed any per-team agent enrolment
  // (user_team_assignments.is_agent). Clear the master agent switch when no
  // enrolments remain — TEAM-level members only; ORG-level agents serve
  // every team without enrolment rows.
  const [remainingEnrolment] = await db
    .select({ teamId: userTeamAssignments.teamId })
    .from(userTeamAssignments)
    .where(
      and(
        eq(userTeamAssignments.userId, member.userId),
        eq(userTeamAssignments.isAgent, true),
      ),
    )
    .limit(1);

  if (!remainingEnrolment) {
    await db
      .update(userProfile)
      .set({
        agentRole: null,
        agentAvailabilityStatus: "AWAY",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(userProfile.id, member.userId),
          eq(userProfile.userLevel, "TEAM"),
        ),
      );
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "member.removed",
    label: "Team member removed",
    category: "Members",
    detail: member.displayName
      ? `${member.displayName} — ${member.email}`
      : member.email,
  });

  revalidateTeamDetail(teamId);
  revalidatePath("/dashboard/settings/live-agents");
  return { success: "Member removed from this business." };
}

/** How a member is named back to the operator — the name they set, else email. */
function memberLabelOf(member: {
  displayName: string | null;
  email: string;
}): string {
  return member.displayName?.trim() || member.email;
}

/**
 * Remove a member from the ORGANIZATION — every business at once.
 *
 * The Members list is org-wide (it reads user_profile, not assignments), so its
 * delete is org-wide too: dropping one team's assignment row from here used to
 * leave the person listed but unreachable — no team, no dashboard access, and
 * no way to remove them, because the next attempt could no longer find the row
 * it had just deleted. Removal from ONE business is the separate action
 * (removeTeamMember), offered on the Agents page and on a row that belongs to
 * the business in view.
 *
 * Soft removal on purpose: the account is deactivated and banned rather than
 * deleted. A hard DELETE of user_profile is not available to us — knowledge_labels
 * .created_by is NOT NULL with no ON DELETE, so Postgres rejects the delete for
 * anyone who ever created a label — and it would blank the authorship of every
 * message, audit row and knowledge item they touched.
 *
 * Gated like ADDING (canAddMembers → org-scoped members.manage, ORG-level only),
 * then the usual rank guard: never yourself, never the owner, admins only by
 * the owner.
 */
export async function removeOrgMember(
  teamId: string,
  memberId: string,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  const rankError = await guardRankedTarget(orgId, access.userId, memberId);
  if (rankError) return { error: rankError };

  const db = getDb();
  const [member] = await db
    .select({
      userId: userProfile.id,
      isAdmin: userProfile.isAdmin,
      displayName: userProfile.displayName,
      email: userProfile.emailId,
      globalRoleId: userProfile.globalRoleId,
      authId: userProfile.authId,
    })
    .from(userProfile)
    .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)))
    .limit(1);

  if (!member) {
    return { error: "Member not found." };
  }

  if (
    !canRemoveMemberFromOrg(access, {
      isAdmin: member.isAdmin,
      userId: member.userId,
    })
  ) {
    return {
      error: "You do not have permission to remove members from this account.",
    };
  }

  // The org owner is already refused by guardRankedTarget above (their account
  // is the platform team's to manage). This is the other account the deletion
  // below must never reach: one that also signs in to the platform admin app
  // on the SAME auth user. Fails closed — see lib/access/platform-admin.ts.
  if (await isPlatformAdminAccount(member.authId)) {
    return { error: PLATFORM_ADMIN_REMOVAL_MESSAGE };
  }

  const assignments = await db
    .select({
      teamId: userTeamAssignments.teamId,
      roleId: userTeamAssignments.roleId,
    })
    .from(userTeamAssignments)
    .where(eq(userTeamAssignments.userId, member.userId));

  // Hand their open chats back to the queue BEFORE the membership goes: once
  // the assignment rows are gone the chat worker refuses them, and a
  // conversation still assigned to them would be answerable by nobody.
  await releaseAgentConversations(
    member.userId,
    assignments.map((row) => row.teamId),
  );

  try {
    // DELETE the Supabase auth user — this is what marks the profile removed.
    //
    // `user_profile.auth_id` references auth.users ON DELETE SET NULL
    // (…20260901000100_user_profile_auth_id_fk.sql), so Postgres — not this
    // code — nulls the column, and "auth_id IS NULL means deleted" is the rule
    // ten loaders already gate on. SET NULL rather than CASCADE is deliberate:
    // the profile row outlives its login because conversation custody, audit
    // attribution and every authored ticket comment FK to user_profile.id.
    //
    // Done FIRST for the same reason the ban was: if it fails we have not
    // half-removed anybody. A profile whose auth user is already gone (404, or
    // auth_id already null) is not a reason to refuse — it is the state we are
    // trying to reach.
    const admin = createAdminClient();
    if (member.authId) {
      const { error } = await admin.auth.admin.deleteUser(member.authId);
      if (error && error.status !== 404) {
        return { error: error.message };
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .delete(userTeamAssignments)
        .where(eq(userTeamAssignments.userId, member.userId));

      await tx
        .update(userProfile)
        .set({
          isActive: false,
          agentRole: null,
          agentAvailabilityStatus: "OFFLINE",
          globalRoleId: null,
          updatedAt: new Date(),
        })
        .where(eq(userProfile.id, member.userId));

      // Their auto-created per-member roles are theirs alone (one role per
      // member, created by the add dialog), so they go with them. System roles
      // and anything shared org-wide are never touched.
      const roleIds = [
        ...new Set(
          [
            member.globalRoleId,
            ...assignments.map((row) => row.roleId),
          ].filter((id): id is string => id !== null),
        ),
      ];

      if (roleIds.length > 0) {
        await tx
          .update(roles)
          .set({
            isDeleted: true,
            isActive: false,
            deletedAt: new Date(),
            deletedBy: access.userId,
          })
          .where(
            and(
              inArray(roles.id, roleIds),
              eq(roles.orgId, orgId),
              eq(roles.isSystem, false),
            ),
          );
      }
    });
  } catch (error) {
    console.error("[team-detail] removeOrgMember failed", error);
    return { error: "Failed to remove the member." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "member.removed_from_org",
    label: "Member removed from the organization",
    category: "Members",
    detail: member.displayName
      ? `${member.displayName} — ${member.email}`
      : member.email,
    metadata: { teamIds: assignments.map((row) => row.teamId) },
  });

  revalidateTeamDetail(teamId);
  revalidatePath("/dashboard/settings/live-agents");
  return {
    success: `${memberLabelOf(member)} was removed from your account.`,
  };
}

/**
 * Grant or revoke tenant ADMIN rank (user_profile.is_admin). Org owner only:
 * admins hold every permission, so promoting/demoting them is the one
 * member-management action that stays above the admin rank itself.
 */
export async function setTeamMemberAdmin(
  teamId: string,
  memberId: string,
  isAdmin: boolean,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!access.isOrgOwner) {
    return { error: "Only the organization owner can change admin status." };
  }
  const rankError = await guardRankedTarget(orgId, access.userId, memberId);
  if (rankError) return { error: rankError };

  const db = getDb();
  const [[target], [assignmentCount]] = await Promise.all([
    db
      .select({ globalRoleId: userProfile.globalRoleId })
      .from(userProfile)
      .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)))
      .limit(1),
    db
      .select({ n: count() })
      .from(userTeamAssignments)
      .where(eq(userTeamAssignments.userId, memberId)),
  ]);
  if (!target) {
    return { error: "Member not found." };
  }

  // Admins are always ORG-level (DB CHECK user_profile_admin_is_org_level).
  // On revoke, drop back to TEAM level when they have team assignments and
  // no global role (a TEAM-level profile may not carry one); otherwise they
  // stay org-level and their access comes from their global role.
  const userLevel = isAdmin
    ? ("ORG" as const)
    : (assignmentCount?.n ?? 0) > 0 && !target.globalRoleId
      ? ("TEAM" as const)
      : ("ORG" as const);

  await db
    .update(userProfile)
    .set({ isAdmin, userLevel, updatedAt: new Date() })
    .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)));

  revalidatePath(`/dashboard/business/${teamId}`);
  revalidatePath("/dashboard/settings/live-agents");
  return {
    success: isAdmin ? "Member promoted to admin." : "Admin rank removed.",
  };
}

/**
 * Enable or disable a member's ACCOUNT. Disabling flips user_profile.is_active
 * off AND bans the Supabase auth user (~100 years) so they cannot log in;
 * enabling reverses both. Rank rules apply: no self-disable, the org owner is
 * untouchable, admins only manageable by the owner.
 */
export async function setMemberActiveAction(
  teamId: string,
  memberId: string,
  active: boolean,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditMembersTab(access)) {
    return { error: "You do not have permission to manage members." };
  }

  const rankError = await guardRankedTarget(orgId, access.userId, memberId);
  if (rankError) return { error: rankError };

  const db = getDb();
  const [member] = await db
    .select({
      id: userProfile.id,
      displayName: userProfile.displayName,
      email: userProfile.emailId,
    })
    .from(userProfile)
    .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)))
    .limit(1);

  if (!member) {
    return { error: "Member not found." };
  }

  try {
    // Block/unblock the login at the Supabase auth level first — if this
    // fails we haven't half-disabled the account.
    const admin = createAdminClient();
    const { error } = await admin.auth.admin.updateUserById(memberId, {
      ban_duration: active ? "none" : "876000h",
    });
    if (error) {
      return { error: error.message };
    }

    await db
      .update(userProfile)
      .set({
        isActive: active,
        // A disabled member must also stop receiving chats immediately.
        ...(active ? {} : { agentAvailabilityStatus: "AWAY" as const }),
        updatedAt: new Date(),
      })
      .where(eq(userProfile.id, memberId));
  } catch (error) {
    console.error("[team-detail] setMemberActiveAction failed", error);
    return { error: "Failed to update the member's account." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: active ? "member.enabled" : "member.disabled",
    label: active ? "Team member enabled" : "Team member disabled",
    category: "Members",
    detail: member.displayName
      ? `${member.displayName} — ${member.email}`
      : member.email,
  });

  revalidateTeamDetail(teamId);
  revalidatePath("/dashboard/settings/live-agents");
  return {
    success: active
      ? "Member enabled. They can log in again."
      : "Member disabled. They can no longer log in.",
  };
}

/**
 * Send a password reset email to a member via Supabase (standard recovery
 * flow → /auth/update-password). Rank rules apply, same as other account
 * actions.
 */
export async function resetMemberPasswordAction(
  teamId: string,
  memberId: string,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditMembersTab(access)) {
    return { error: "You do not have permission to manage members." };
  }

  const rankError = await guardRankedTarget(orgId, access.userId, memberId);
  if (rankError) return { error: rankError };

  const db = getDb();
  const [member] = await db
    .select({ email: userProfile.emailId })
    .from(userProfile)
    .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)))
    .limit(1);

  if (!member) {
    return { error: "Member not found." };
  }

  const baseUrl = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://app.replycleverly.com"
  ).replace(/\/+$/, "");

  try {
    const admin = createAdminClient();
    const { error } = await admin.auth.resetPasswordForEmail(member.email, {
      redirectTo: `${baseUrl}/auth/update-password`,
    });
    if (error) {
      return { error: error.message };
    }
  } catch (error) {
    console.error("[team-detail] resetMemberPasswordAction failed", error);
    return { error: "Failed to send the password reset email." };
  }

  return { success: "Password reset email sent." };
}

/**
 * The role row holding a member's individual permission grants. Reuses their
 * current role when it is org-owned, non-system and used by NO other member
 * (the per-member roles the add flow creates); otherwise creates a fresh
 * per-member role so shared/system roles are never mutated.
 */
async function resolveMemberPermissionRole(
  tx: DbTransaction,
  candidateRoleId: string | null,
  opts: {
    orgId: string;
    scope: "ORG" | "TEAM";
    memberLabel: string;
    createdBy: string;
  },
): Promise<string> {
  if (candidateRoleId) {
    const [role] = await tx
      .select({ id: roles.id, isSystem: roles.isSystem, orgId: roles.orgId })
      .from(roles)
      .where(eq(roles.id, candidateRoleId))
      .limit(1);

    if (role && !role.isSystem && role.orgId === opts.orgId) {
      const [[teamUses], [globalUses]] = await Promise.all([
        tx
          .select({ n: count() })
          .from(userTeamAssignments)
          .where(eq(userTeamAssignments.roleId, role.id)),
        tx
          .select({ n: count() })
          .from(userProfile)
          .where(eq(userProfile.globalRoleId, role.id)),
      ]);
      if ((teamUses?.n ?? 0) + (globalUses?.n ?? 0) <= 1) {
        return role.id;
      }
    }
  }

  const [created] = await tx
    .insert(roles)
    .values({
      name: `${opts.memberLabel} — Custom`.slice(0, 80),
      description: `Auto-created role for ${opts.memberLabel}.`,
      orgId: opts.orgId,
      scope: opts.scope,
      createdBy: opts.createdBy,
    })
    .returning({ id: roles.id });

  if (!created) {
    throw new Error("Failed to create the member's permission role.");
  }
  return created.id;
}

/**
 * Current access details for one member, for the edit dialog: rank, account
 * scope, home team and the raw permission slugs granted on their role (the
 * home-team assignment role for TEAM users, the global role for ORG users).
 */
export async function fetchMemberAccess(
  teamId: string,
  memberId: string,
): Promise<
  | {
      data: {
        role: "admin" | "member";
        userLevel: "ORG" | "TEAM";
        /** Teams the member is assigned to (user_team_assignments). */
        teamIds: string[];
        /** Teams the member takes live chats for (is_agent). */
        agentTeamIds: string[];
        /** Live-agent master switch (agent_role) — for ORG-level members
         *  this means "serves every business". */
        isAgent: boolean;
        permissionSlugs: string[];
      };
    }
  | { error: string }
> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditMembersTab(access)) {
    return { error: "You do not have permission to manage members." };
  }

  const db = getDb();
  const [[target], assignments] = await Promise.all([
    db
      .select({
        id: userProfile.id,
        isAdmin: userProfile.isAdmin,
        userLevel: userProfile.userLevel,
        globalRoleId: userProfile.globalRoleId,
        agentRole: userProfile.agentRole,
      })
      .from(userProfile)
      .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)))
      .limit(1),
    db
      .select({
        teamId: userTeamAssignments.teamId,
        roleId: userTeamAssignments.roleId,
        isAgent: userTeamAssignments.isAgent,
      })
      .from(userTeamAssignments)
      .where(eq(userTeamAssignments.userId, memberId)),
  ]);

  if (!target) {
    return { error: "Member not found." };
  }

  // Grants live on the global role for ORG-level members, and on the shared
  // per-member role attached to the team assignments for TEAM-level members.
  const roleId =
    target.userLevel === "ORG"
      ? target.globalRoleId
      : (assignments.find((row) => row.roleId !== null)?.roleId ?? null);

  const slugRows = roleId
    ? await db
        .select({ slug: rolePermissions.permissionSlug })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, roleId))
    : [];

  const slugScopes = await loadActiveSlugScopes();

  return {
    data: {
      role: target.isAdmin ? "admin" : "member",
      userLevel: target.userLevel,
      teamIds: assignments.map((row) => row.teamId),
      agentTeamIds: assignments
        .filter((row) => row.isAgent)
        .map((row) => row.teamId),
      isAgent: target.agentRole !== null,
      permissionSlugs: slugRows
        .map((row) => row.slug)
        .filter((slug) => slugScopes.has(slug)),
    },
  };
}

/**
 * Full access edit for Settings → Members: display name, rank, account scope,
 * team assignments and permission grants — kept mutually consistent:
 *  - role admin ⇒ is_admin = true AND user_level = 'ORG' (DB CHECK); grants
 *    are irrelevant (admins short-circuit every permission check).
 *  - role member ⇒ is_admin = false; TEAM level requires at least one valid
 *    org team and clears global_role_id (DB CHECK); ORG level stores grants
 *    on the global role and holds no team assignments (org users are not
 *    restricted to a team).
 *  - Team membership is synced to user_team_assignments (the single source
 *    of truth); TEAM-level members share ONE per-member role across all
 *    their assignments.
 *  - Changing the rank in either direction is the org owner's call alone;
 *    guardRankedTarget additionally blocks self-edits, the owner as a target
 *    and admin targets for non-owners.
 */
export async function updateMemberAccess(
  teamId: string,
  memberId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditMembersTab(access)) {
    return { error: "You do not have permission to edit members." };
  }

  const rankError = await guardRankedTarget(orgId, access.userId, memberId);
  if (rankError) return { error: rankError };

  const parsed = updateMemberAccessSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const db = getDb();
  const [[target], currentAssignments] = await Promise.all([
    db
      .select({
        id: userProfile.id,
        displayName: userProfile.displayName,
        email: userProfile.emailId,
        isAdmin: userProfile.isAdmin,
        userLevel: userProfile.userLevel,
        globalRoleId: userProfile.globalRoleId,
      })
      .from(userProfile)
      .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)))
      .limit(1),
    db
      .select({
        teamId: userTeamAssignments.teamId,
        roleId: userTeamAssignments.roleId,
      })
      .from(userTeamAssignments)
      .where(eq(userTeamAssignments.userId, memberId)),
  ]);

  if (!target) {
    return { error: "Member not found." };
  }

  const wantAdmin = parsed.data.role === "admin";
  if (wantAdmin !== target.isAdmin && !access.isOrgOwner) {
    return { error: "Only the organization owner can change a member's role." };
  }

  // Admins are always ORG-level (DB CHECK user_profile_admin_is_org_level).
  const finalLevel = wantAdmin ? "ORG" : parsed.data.userLevel;

  // Grants validated against the permission_slugs table; org-only slugs
  // (allowed_scope 'ORG', e.g. members.*) are never grantable to TEAM-level
  // members.
  const slugScopes = wantAdmin ? null : await loadActiveSlugScopes();
  const slugs =
    wantAdmin || !slugScopes
      ? []
      : [
          ...new Set(
            parsed.data.permissionSlugs.filter(
              (slug) =>
                slugScopes.has(slug) &&
                (finalLevel === "ORG" || slugScopes.get(slug) !== "ORG"),
            ),
          ),
        ];
  const memberLabel = parsed.data.displayName || target.email;

  try {
    await db.transaction(async (tx) => {
      let globalRoleId: string | null = target.globalRoleId;

      if (!wantAdmin && finalLevel === "TEAM") {
        // Team membership and agent duty are managed by assignMemberTeams;
        // here we only maintain the ONE shared per-member role carrying the
        // grants across their existing assignments. A member with no
        // assignments yet gets their grants when teams are assigned.
        if (currentAssignments.length > 0) {
          const roleId = await resolveMemberPermissionRole(
            tx,
            currentAssignments.find((row) => row.roleId !== null)?.roleId ??
              null,
            { orgId, scope: "TEAM", memberLabel, createdBy: access.userId },
          );

          await tx
            .update(userTeamAssignments)
            .set({ roleId })
            .where(eq(userTeamAssignments.userId, target.id));

          await tx
            .delete(rolePermissions)
            .where(eq(rolePermissions.roleId, roleId));
          if (slugs.length > 0) {
            await tx
              .insert(rolePermissions)
              .values(slugs.map((slug) => ({ roleId, permissionSlug: slug })));
          }
        }

        // A TEAM-level profile may not carry a global role (DB CHECK).
        globalRoleId = null;
      }

      if (!wantAdmin && finalLevel === "ORG") {
        // Grants live on the member's global role; org-level users hold no
        // team assignments.
        const roleId = await resolveMemberPermissionRole(
          tx,
          target.globalRoleId,
          { orgId, scope: "ORG", memberLabel, createdBy: access.userId },
        );
        await tx
          .delete(rolePermissions)
          .where(eq(rolePermissions.roleId, roleId));
        if (slugs.length > 0) {
          await tx
            .insert(rolePermissions)
            .values(slugs.map((slug) => ({ roleId, permissionSlug: slug })));
        }
        globalRoleId = roleId;

        await tx
          .delete(userTeamAssignments)
          .where(eq(userTeamAssignments.userId, target.id));
      }

      if (wantAdmin) {
        // Admins span the whole org; team assignments are meaningless.
        await tx
          .delete(userTeamAssignments)
          .where(eq(userTeamAssignments.userId, target.id));
      }

      // Live-agent duty: ORG-level members carry the org-wide flag from the
      // dialog; demoting ORG → TEAM clears duty (no enrolments yet — the
      // Assign teams dialog grants them); TEAM → TEAM leaves duty untouched.
      const demotedToTeam =
        finalLevel === "TEAM" && target.userLevel === "ORG";
      const agentFields =
        finalLevel === "ORG"
          ? parsed.data.orgLevelAgent
            ? { agentRole: "AGENT" as const }
            : {
                agentRole: null,
                agentAvailabilityStatus: "AWAY" as const,
              }
          : demotedToTeam
            ? { agentRole: null, agentAvailabilityStatus: "AWAY" as const }
            : {};

      await tx
        .update(userProfile)
        .set({
          displayName: parsed.data.displayName,
          isAdmin: wantAdmin,
          userLevel: finalLevel,
          globalRoleId,
          ...agentFields,
          updatedAt: new Date(),
        })
        .where(eq(userProfile.id, target.id));
    });
  } catch (error) {
    console.error("[team-detail] updateMemberAccess failed", error);
    return { error: "Failed to update the member." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "member.access_updated",
    label: "Team member access updated",
    category: "Members",
    detail: parsed.data.displayName
      ? `${parsed.data.displayName} — ${target.email}`
      : target.email,
    metadata: {
      role: parsed.data.role,
      userLevel: finalLevel,
      permissionSlugs: slugs,
    },
  });

  revalidateTeamDetail(teamId);
  revalidatePath("/dashboard/settings/live-agents");
  return { success: "Member access updated." };
}

/**
 * Assign-teams dialog: sync a TEAM-level member's team memberships and
 * per-team live-agent duty (user_team_assignments is the single source of
 * truth). All assignments share the member's ONE permission role; the
 * agent_role master switch follows the duty selection, and losing the last
 * enrolment forces presence offline. Rank rules apply as everywhere.
 */
export async function assignMemberTeams(
  teamId: string,
  memberId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditMembersTab(access)) {
    return { error: "You do not have permission to edit members." };
  }

  const rankError = await guardRankedTarget(orgId, access.userId, memberId);
  if (rankError) return { error: rankError };

  const parsed = assignMemberTeamsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const db = getDb();
  const [[target], currentAssignments] = await Promise.all([
    db
      .select({
        id: userProfile.id,
        displayName: userProfile.displayName,
        email: userProfile.emailId,
        userLevel: userProfile.userLevel,
      })
      .from(userProfile)
      .where(and(eq(userProfile.id, memberId), eq(userProfile.orgId, orgId)))
      .limit(1),
    db
      .select({
        teamId: userTeamAssignments.teamId,
        roleId: userTeamAssignments.roleId,
      })
      .from(userTeamAssignments)
      .where(eq(userTeamAssignments.userId, memberId)),
  ]);

  if (!target) {
    return { error: "Member not found." };
  }
  if (target.userLevel === "ORG") {
    return {
      error: "Organization-level members already have access to every team.",
    };
  }

  const finalTeamIds = [...new Set(parsed.data.teamIds)];
  const finalAgentTeamIds = new Set(
    parsed.data.agentTeamIds.filter((id) => finalTeamIds.includes(id)),
  );

  for (const candidateTeamId of finalTeamIds) {
    const teamCheck = await validateActiveTeamInOrg(candidateTeamId, orgId);
    if (!teamCheck.ok) {
      return { error: teamCheck.error };
    }
  }

  const memberLabel = target.displayName || target.email;

  try {
    await db.transaction(async (tx) => {
      // One shared per-member role across every assignment.
      const roleId = await resolveMemberPermissionRole(
        tx,
        currentAssignments.find((row) => row.roleId !== null)?.roleId ?? null,
        { orgId, scope: "TEAM", memberLabel, createdBy: access.userId },
      );

      const currentTeamIds = new Set(
        currentAssignments.map((row) => row.teamId),
      );
      const keptTeamIds = new Set(finalTeamIds);

      const removedTeamIds = [...currentTeamIds].filter(
        (id) => !keptTeamIds.has(id),
      );
      if (removedTeamIds.length > 0) {
        await tx
          .delete(userTeamAssignments)
          .where(
            and(
              eq(userTeamAssignments.userId, target.id),
              inArray(userTeamAssignments.teamId, removedTeamIds),
            ),
          );
      }

      for (const assignedTeamId of finalTeamIds) {
        const isAgent = finalAgentTeamIds.has(assignedTeamId);
        if (currentTeamIds.has(assignedTeamId)) {
          await tx
            .update(userTeamAssignments)
            .set({ roleId, isAgent })
            .where(
              and(
                eq(userTeamAssignments.userId, target.id),
                eq(userTeamAssignments.teamId, assignedTeamId),
              ),
            );
        } else {
          await tx.insert(userTeamAssignments).values({
            userId: target.id,
            teamId: assignedTeamId,
            roleId,
            isAgent,
          });
        }
      }

      const hasDuty = finalAgentTeamIds.size > 0;
      await tx
        .update(userProfile)
        .set({
          agentRole: hasDuty ? "AGENT" : null,
          ...(hasDuty ? {} : { agentAvailabilityStatus: "AWAY" as const }),
          updatedAt: new Date(),
        })
        .where(eq(userProfile.id, target.id));
    });
  } catch (error) {
    console.error("[team-detail] assignMemberTeams failed", error);
    return { error: "Failed to update the member's teams." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "member.teams_updated",
    label: "Team member assignments updated",
    category: "Members",
    detail: memberLabel,
    metadata: {
      teamIds: finalTeamIds,
      agentTeamIds: [...finalAgentTeamIds],
    },
  });

  revalidateTeamDetail(teamId);
  revalidatePath("/dashboard/settings/live-agents");
  return { success: "Team assignments updated." };
}

export async function addTeamRole(
  teamId: string,
  input: unknown,
): Promise<AddTeamRoleResult> {
  const parsed = addRoleSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditRolesTab(access)) {
    return { error: "You do not have permission to add roles." };
  }

  const db = getDb();

  const [created] = await db
    .insert(roles)
    .values({
      name: parsed.data.name,
      description: parsed.data.description,
      orgId,
      scope: "TEAM",
      createdBy: access.userId,
    })
    .returning({ id: roles.id });

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "role.created",
    label: "Role created",
    category: "Roles",
    detail: parsed.data.name,
  });

  revalidateTeamDetail(teamId);
  return { success: "Role created successfully.", roleId: created?.id };
}

export async function updateTeamRole(
  teamId: string,
  roleId: string,
  input: unknown,
): Promise<TeamDetailMutationResult> {
  const parsed = updateRoleSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditRolesTab(access)) {
    return { error: "You do not have permission to edit roles." };
  }

  const db = getDb();

  const updated = await db
    .update(roles)
    .set({
      name: parsed.data.name,
      description: parsed.data.description,
      isActive: parsed.data.isActive,
      updatedAt: new Date(),
      updatedBy: access.userId,
    })
    .where(
      and(
        eq(roles.id, roleId),
        eq(roles.orgId, orgId),
        eq(roles.scope, "TEAM"),
        eq(roles.isSystem, false),
        eq(roles.isDeleted, false),
      ),
    )
    .returning({ id: roles.id });

  if (updated.length === 0) {
    return { error: "Role not found." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "role.updated",
    label: parsed.data.isActive ? "Role updated" : "Role deactivated",
    category: "Roles",
    detail: parsed.data.name,
  });

  revalidateTeamDetail(teamId);
  return { success: "Role updated successfully." };
}

export async function removeTeamRole(
  teamId: string,
  roleId: string,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditRolesTab(access)) {
    return { error: "You do not have permission to remove roles." };
  }

  const db = getDb();

  const deleted = await db
    .update(roles)
    .set({
      isDeleted: true,
      deletedAt: new Date(),
      deletedBy: access.userId,
      updatedAt: new Date(),
      updatedBy: access.userId,
    })
    .where(
      and(
        eq(roles.id, roleId),
        eq(roles.orgId, orgId),
        eq(roles.scope, "TEAM"),
        // System roles cannot be deleted.
        eq(roles.isSystem, false),
        eq(roles.isDeleted, false),
      ),
    )
    .returning({ id: roles.id, name: roles.name });

  if (deleted.length === 0) {
    return { error: "Failed to remove role." };
  }

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "role.removed",
    label: "Role removed",
    category: "Roles",
    detail: deleted[0]?.name ?? roleId,
  });

  revalidateTeamDetail(teamId);
  return { success: "Role removed successfully." };
}

export async function addRolePermission(
  teamId: string,
  roleId: string,
  permissionSlug: string,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditRolesTab(access)) {
    return { error: "You do not have permission to edit role permissions." };
  }

  // Validated against the permission_slugs table (the source of truth for
  // what is grantable and its allowed scope).
  const slugScopes = await loadActiveSlugScopes();
  const slugScope = slugScopes.get(permissionSlug);
  if (!slugScope) {
    return { error: "Unknown permission." };
  }

  const roleCheck = await validateTeamRole(roleId, orgId, { allowSystem: false });
  if (!roleCheck.ok) {
    return { error: roleCheck.error };
  }

  const db = getDb();

  // Org-only slugs (allowed_scope = 'ORG', e.g. members.*) may not live on
  // TEAM-scoped roles.
  if (slugScope === "ORG") {
    const [role] = await db
      .select({ scope: roles.scope })
      .from(roles)
      .where(eq(roles.id, roleId))
      .limit(1);
    if (role?.scope === "TEAM") {
      return {
        error: "This permission can only be granted to organization-level roles.",
      };
    }
  }

  // Grants are plain (role, slug) rows — inserting an existing grant is a no-op.
  await db
    .insert(rolePermissions)
    .values({ roleId, permissionSlug })
    .onConflictDoNothing();

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "role.permission.added",
    label: "Role permission granted",
    category: "Roles",
    detail: permissionSlug,
    metadata: { roleId, permissionSlug },
  });

  revalidateTeamDetail(teamId);
  return { success: "Permission added to role." };
}

export async function removeRolePermissionBySlug(
  teamId: string,
  roleId: string,
  permissionSlug: string,
): Promise<TeamDetailMutationResult> {
  const accessResult = await getTeamDetailAccessContext(teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  if (!canEditRolesTab(access)) {
    return { error: "You do not have permission to edit role permissions." };
  }

  const roleCheck = await validateTeamRole(roleId, orgId, { allowSystem: false });
  if (!roleCheck.ok) {
    return { error: roleCheck.error };
  }

  const db = getDb();

  await db
    .delete(rolePermissions)
    .where(
      and(
        eq(rolePermissions.roleId, roleId),
        eq(rolePermissions.permissionSlug, permissionSlug),
      ),
    );

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "role.permission.removed",
    label: "Role permission revoked",
    category: "Roles",
    detail: permissionSlug,
    metadata: { roleId, permissionSlug },
  });

  revalidateTeamDetail(teamId);
  return { success: "Permission removed from role." };
}

export async function fetchRolePermissions(roleId: string, teamId: string) {
  const { getRolePermissionData } = await import("./queries");
  return getRolePermissionData(roleId, teamId);
}

"use server";

import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";

import { purgeWidgetConfigCache } from "@/lib/ai-agent/widget-cache";
import { logAudit } from "@/lib/audit/log";
import { getDb } from "@/lib/db";
import { chatbotScripts, organizations, teams } from "@/lib/db/schema";
import { BUSINESS_SETTINGS_PATH } from "./constants";
import {
  canCreateTeam,
  canDeleteTeam,
  canEditOrganization,
  canMutateTeam,
  canToggleTeamActive,
  canToggleTeamChannels,
} from "./permissions";
import { updateOrganizationSchema } from "./schemas";
import {
  getBusinessAccessForMutation,
  getTeamForFlagMutation,
  getTeamForMutation,
} from "./queries";
import type { BusinessMutationResult } from "./types";
import {
  getVendorClientLimitState,
  VENDOR_CLIENT_LIMIT_REACHED_MESSAGE,
} from "./vendor-client-limit";

const TEAM_NAME_MIN = 1;
const TEAM_NAME_MAX = 120;

function validateTeamName(value: string): string | null {
  const trimmed = value.trim();

  if (trimmed.length < TEAM_NAME_MIN) {
    return "Business name is required.";
  }

  if (trimmed.length > TEAM_NAME_MAX) {
    return `Business name must be ${TEAM_NAME_MAX} characters or fewer.`;
  }

  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    return "Business name contains invalid characters.";
  }

  return null;
}

const PROFILE_SETTINGS_PATH = "/dashboard/settings/profile";

function revalidateBusinessPage() {
  revalidatePath(BUSINESS_SETTINGS_PATH);
  // The profile page hosts the Business overview fallback, and the sidebar
  // team switcher reads team names from the server, so refresh both so a
  // rename reflects everywhere on reload.
  revalidatePath(PROFILE_SETTINGS_PATH);
  revalidatePath("/dashboard", "layout");
}

/**
 * Drop the widget worker's cached config for every widget token on a team.
 *
 * The worker caches the chatbot_scripts + teams lookup in KV, so a flag flip on
 * `teams` stays invisible until the entry expires unless it is purged.
 * Best-effort by design — purgeWidgetConfigCache logs and never throws, because
 * a stale cache entry must not fail the user's save.
 */
async function purgeTeamWidgetConfigCache(
  db: ReturnType<typeof getDb>,
  teamId: string,
): Promise<void> {
  const scripts = await db
    .select({ widgetToken: chatbotScripts.widgetToken })
    .from(chatbotScripts)
    .where(eq(chatbotScripts.teamId, teamId));

  await Promise.all(
    scripts.map((script) => purgeWidgetConfigCache(script.widgetToken)),
  );
}

export async function updateOrganization(
  _prevState: BusinessMutationResult,
  formData: FormData,
): Promise<BusinessMutationResult> {
  const parsed = updateOrganizationSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const accessResult = await getBusinessAccessForMutation();
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canEditOrganization(access)) {
    return {
      error: "You do not have permission to edit organization details.",
    };
  }

  const db = getDb();

  const updated = await db
    .update(organizations)
    .set({
      name: parsed.data.name,
      description: parsed.data.description,
      updatedAt: new Date(),
      updatedBy: access.userId,
    })
    .where(eq(organizations.id, orgId))
    .returning({ id: organizations.id });

  if (updated.length === 0) {
    return { error: "Failed to update organization." };
  }

  await logAudit({
    // Org-wide setting change — not tied to one team.
    teamId: "",
    orgId,
    actorId: access.userId,
    action: "settings.organization.updated",
    label: "Organization details updated",
    category: "Settings",
    detail: parsed.data.name,
  });

  revalidateBusinessPage();
  return { success: "Organization updated successfully." };
}

export async function createBusinessTeam(
  _prevState: BusinessMutationResult,
  formData: FormData,
): Promise<BusinessMutationResult> {
  const rawName = formData.get("name");

  if (typeof rawName !== "string") {
    return { error: "Business name is required." };
  }

  const validationError = validateTeamName(rawName);
  if (validationError) {
    return { error: validationError };
  }

  const accessResult = await getBusinessAccessForMutation();
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canCreateTeam(access)) {
    return { error: "You do not have permission to add a business." };
  }

  const limitState = await getVendorClientLimitState(orgId);
  if (!limitState.canAddMore) {
    return { error: VENDOR_CLIENT_LIMIT_REACHED_MESSAGE };
  }

  const db = getDb();
  const name = rawName.trim();

  try {
    await db.insert(teams).values({
      name,
      orgId,
      isMaster: false,
      isActive: true,
    });
  } catch {
    return { error: "Failed to create business. Please try again." };
  }

  revalidateBusinessPage();
  return { success: "Business created successfully." };
}

export async function renameBusinessTeam(
  _prevState: BusinessMutationResult,
  formData: FormData,
): Promise<BusinessMutationResult> {
  const rawTeamId = formData.get("teamId");
  const rawName = formData.get("name");

  if (typeof rawTeamId !== "string" || rawTeamId.trim().length === 0) {
    return { error: "Invalid business." };
  }

  if (typeof rawName !== "string") {
    return { error: "Business name is required." };
  }

  const validationError = validateTeamName(rawName);
  if (validationError) {
    return { error: validationError };
  }

  const accessResult = await getBusinessAccessForMutation();
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;
  const teamId = rawTeamId.trim();

  if (!canMutateTeam(access, teamId)) {
    return { error: "You do not have permission to rename this business." };
  }

  const teamResult = await getTeamForMutation(teamId, orgId);
  if (!teamResult.ok) {
    return { error: teamResult.error };
  }

  const db = getDb();
  const name = rawName.trim();

  const updated = await db
    .update(teams)
    .set({
      name,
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
    return { error: "Failed to rename business." };
  }

  revalidateBusinessPage();
  return { success: "Business renamed successfully." };
}

/**
 * Switch a business on or off (teams.is_active).
 *
 * Enforces the organization-level invariant: at least one active, non-deleted
 * business must exist at all times. Switching off the last active one is
 * refused here, and the table hides the affordance for the same row — but this
 * check is the authority, since the client's view of the other rows can be
 * stale (or forged).
 *
 * A switched-off business drops out of the team switcher and out of every
 * runtime lookup that filters on teams.is_active — including the widget worker
 * and agent routing — so the widget config cache is purged here for the same
 * reason setBusinessTeamChannelsEnabled does it.
 */
export async function setBusinessTeamActive(
  teamId: string,
  isActive: boolean,
): Promise<BusinessMutationResult> {
  if (!teamId) {
    return { error: "Invalid business." };
  }

  const accessResult = await getBusinessAccessForMutation();
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canToggleTeamActive(access, teamId)) {
    return { error: "You do not have permission to update this business." };
  }

  const teamResult = await getTeamForFlagMutation(teamId, orgId);
  if (!teamResult.ok) {
    return { error: teamResult.error };
  }

  const db = getDb();

  if (!isActive) {
    const otherActive = await db
      .select({ id: teams.id })
      .from(teams)
      .where(
        and(
          eq(teams.orgId, orgId),
          eq(teams.isDeleted, false),
          eq(teams.isActive, true),
          ne(teams.id, teamId),
        ),
      );

    if (otherActive.length === 0) {
      return {
        error:
          "You must keep at least one active business. Enable another business first.",
      };
    }
  }

  const updated = await db
    .update(teams)
    .set({
      isActive,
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
    return { error: "Failed to update business status." };
  }

  await purgeTeamWidgetConfigCache(db, teamId);

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "settings.business.status_toggled",
    label: isActive ? "Business enabled" : "Business disabled",
    category: "Settings",
    detail: teamResult.team.name,
    metadata: { isActive },
  });

  revalidateBusinessPage();
  return {
    success: isActive ? "Business enabled." : "Business disabled.",
  };
}

/**
 * Flip the business-wide communication channels switch (teams.channels_enabled).
 *
 * Turning this off takes the business off the air on every channel at once: the
 * widget worker stops resolving the widget token, and no channel_connections row
 * for the team resolves, so WhatsApp/Instagram/Messenger inbound and outbound
 * both stop. The widget worker caches its config in KV, so every widget token on
 * the team is purged here — without that the widget keeps serving for up to the
 * cache TTL and the toggle looks like it did not apply.
 *
 * There is intentionally no counterpart for `teams.is_active`: that flag is
 * account lifecycle, owned by the platform, and is read-only to the tenant.
 */
export async function setBusinessTeamChannelsEnabled(
  teamId: string,
  channelsEnabled: boolean,
): Promise<BusinessMutationResult> {
  if (!teamId) {
    return { error: "Invalid business." };
  }

  const accessResult = await getBusinessAccessForMutation();
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  if (!canToggleTeamChannels(access, teamId)) {
    return { error: "You do not have permission to update this business." };
  }

  const teamResult = await getTeamForFlagMutation(teamId, orgId);
  if (!teamResult.ok) {
    return { error: teamResult.error };
  }

  const db = getDb();

  const updated = await db
    .update(teams)
    .set({
      channelsEnabled,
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
    return { error: "Failed to update channel availability." };
  }

  await purgeTeamWidgetConfigCache(db, teamId);

  await logAudit({
    teamId,
    orgId,
    actorId: access.userId,
    action: "settings.business.channels_toggled",
    label: channelsEnabled
      ? "Business channels enabled"
      : "Business channels disabled",
    category: "Settings",
    detail: teamResult.team.name,
    metadata: { channelsEnabled },
  });

  revalidateBusinessPage();
  return {
    success: channelsEnabled
      ? "Channels enabled. Customers can reach this business again."
      : "Channels disabled. All customer channels are now switched off.",
  };
}

export async function deleteBusinessTeam(
  teamId: string,
): Promise<BusinessMutationResult> {
  if (!teamId) {
    return { error: "Invalid business." };
  }

  const accessResult = await getBusinessAccessForMutation();
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  const { access, orgId } = accessResult;

  const teamResult = await getTeamForMutation(teamId, orgId);
  if (!teamResult.ok) {
    return { error: teamResult.error };
  }

  if (!canDeleteTeam(access, teamId, teamResult.team.isMaster)) {
    if (teamResult.team.isMaster) {
      return { error: "The default business cannot be deleted." };
    }
    return { error: "You do not have permission to delete this business." };
  }

  const db = getDb();

  // Same invariant the status toggle enforces: an organization must always be
  // left with at least one ACTIVE, non-deleted business. Counting only
  // non-deleted rows is not enough — deleting the sole active business while a
  // switched-off one remains would leave the org with nothing running.
  const otherTeams = await db
    .select({ id: teams.id, isActive: teams.isActive })
    .from(teams)
    .where(
      and(
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
        ne(teams.id, teamId),
      ),
    );

  if (otherTeams.length === 0) {
    return { error: "You can't delete your only business." };
  }

  if (!otherTeams.some((team) => team.isActive)) {
    return {
      error:
        "You must keep at least one active business. Enable another business first.",
    };
  }

  const deleted = await db
    .update(teams)
    .set({
      isDeleted: true,
      deletedAt: new Date(),
      deletedBy: access.userId,
    })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, orgId),
        eq(teams.isDeleted, false),
        eq(teams.isMaster, false),
      ),
    )
    .returning({ id: teams.id });

  if (deleted.length === 0) {
    return { error: "Failed to delete business." };
  }

  revalidateBusinessPage();
  return { success: "Business deleted successfully." };
}

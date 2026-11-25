"use server";

import {
  assertPermissionSlug,
  requireActionPermission,
} from "@/lib/access/route-guard";

import { uploadAiAgentBrandingLogo } from "./branding-mutations";
import { getAiAgentDeploymentChannels } from "./deployment-channels";
import { saveAiAgentSettings } from "./mutations";
import {
  getActiveSystemAiTones,
  getActiveSystemDomainIndustries,
  getAiAgentConfig,
  getAiAgentPlanInfo,
  getAiAgentTeamData,
} from "./queries";
import {
  saveAgentBehaviourConfig,
  saveAgentRuntimeConfig,
  saveChatCsatConfig,
  saveDataCollectionConfig,
} from "./runtime-mutations";
import {
  createAiAgentWidget,
  saveAiAgentWidgetSettings,
  setAiAgentWidgetActive,
  uploadAiAgentWidgetAvatar,
  uploadAiAgentWidgetLauncherIcon,
} from "./widget-mutations";
import type {
  AiAgentConfigData,
  AiAgentCreateWidgetResult,
  AiAgentConfigError,
  AiAgentIndustriesData,
  AiAgentIndustriesError,
  AiAgentSaveResult,
  AiAgentTeamData,
  AiAgentTeamError,
  AiAgentTonesData,
  AiAgentTonesError,
} from "./types";
import type { AiAgentPlanInfo, AiAgentPlanInfoError } from "./queries";
import type { DeploymentChannel } from "./constants";

export async function fetchAiAgentTeamData(teamId: string) {
  await assertPermissionSlug("ai_setup.view");
  return getAiAgentTeamData(teamId);
}

export async function fetchAiAgentIndustries() {
  await assertPermissionSlug("ai_setup.view");
  return getActiveSystemDomainIndustries();
}

export async function fetchAiAgentTones() {
  await assertPermissionSlug("ai_setup.view");
  return getActiveSystemAiTones();
}

export async function fetchAiAgentConfig(teamId: string) {
  await assertPermissionSlug("ai_setup.view");
  return getAiAgentConfig(teamId);
}

export async function fetchAiAgentPlanInfo(teamId: string) {
  await assertPermissionSlug("ai_setup.view");
  return getAiAgentPlanInfo(teamId);
}

/**
 * Chat channels for the Deployment step, from the shared integrations catalog
 * (integration_providers, category 'chat') + live channel_connections status —
 * identical to Settings → Integrations. Reads the active-team context, so it
 * takes no teamId (mirrors getIntegrationsStatus).
 */
export async function fetchAiAgentDeploymentChannels() {
  await assertPermissionSlug("ai_setup.view");
  return getAiAgentDeploymentChannels();
}

/** Everything the AI Agent wizard reads when it opens, in ONE round trip. */
export type AiAgentBootstrap = {
  /** Null when no team is selected (team-scoped reads are skipped). */
  team: AiAgentTeamData | AiAgentTeamError | null;
  config: AiAgentConfigData | AiAgentConfigError | null;
  plan: AiAgentPlanInfo | AiAgentPlanInfoError | null;
  industries: AiAgentIndustriesData | AiAgentIndustriesError;
  tones: AiAgentTonesData | AiAgentTonesError;
  /** Null when the channel list couldn't be read (the UI shows only Website). */
  channels: DeploymentChannel[] | null;
};

/**
 * The wizard used to open with six separate server actions. Next.js runs a
 * browser's server actions one at a time, so they queued — about 0.7 s each.
 * This runs the same reads side by side in a single request, checking the
 * permission once. Each read keeps its own failure: one that throws becomes
 * that section's error value instead of failing the whole load.
 */
export async function fetchAiAgentBootstrap(
  teamId: string | null,
): Promise<AiAgentBootstrap> {
  await assertPermissionSlug("ai_setup.view");

  const failure = (label: string, error: unknown) => {
    console.error(`[ai-agent] bootstrap ${label} failed`, error);
    return { message: `Couldn't load ${label}. Please try again.` };
  };

  const [team, config, plan, industries, tones, channels] = await Promise.all([
    teamId
      ? getAiAgentTeamData(teamId).catch((e) => failure("your business", e))
      : null,
    teamId
      ? getAiAgentConfig(teamId).catch((e) => failure("your agent settings", e))
      : null,
    teamId
      ? getAiAgentPlanInfo(teamId).catch((e) => failure("your plan", e))
      : null,
    getActiveSystemDomainIndustries().catch((e) => failure("industries", e)),
    getActiveSystemAiTones().catch((e) => failure("tones", e)),
    getAiAgentDeploymentChannels().catch((e) => {
      console.error("[ai-agent] deployment channels load failed", e);
      return null;
    }),
  ]);

  return { team, config, plan, industries, tones, channels };
}

export async function saveAiAgentWizardSettings(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveAiAgentSettings(teamId, input);
}

export async function saveAiAgentWizardWidgetSettings(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveAiAgentWidgetSettings(teamId, input);
}

/** Create the web widget (chatbot_scripts row + token) for a team that has none. */
export async function createAiAgentWizardWidget(
  teamId: string,
): Promise<AiAgentCreateWidgetResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return createAiAgentWidget(teamId);
}

/** Enable/disable the web widget (chatbot_scripts.is_active). */
export async function saveAiAgentWizardWidgetActive(
  teamId: string,
  active: boolean,
): Promise<AiAgentSaveResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return setAiAgentWidgetActive(teamId, active);
}

export async function saveAiAgentWizardRuntimeConfig(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveAgentRuntimeConfig(teamId, input);
}

export async function saveAiAgentWizardBehaviourConfig(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveAgentBehaviourConfig(teamId, input);
}

export async function saveAiAgentWizardDataCollectionConfig(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveDataCollectionConfig(teamId, input);
}

/** Post-chat CSAT (Data Collection step) → teams.customer_service_config.csat. */
export async function saveAiAgentWizardCsatConfig(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveChatCsatConfig(teamId, input);
}

export async function uploadAiAgentWizardBrandingLogo(
  teamId: string,
  formData: FormData,
): Promise<AiAgentSaveResult & { logoUrl?: string | null }> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return uploadAiAgentBrandingLogo(teamId, formData);
}

export async function uploadAiAgentWizardWidgetAvatar(
  teamId: string,
  formData: FormData,
): Promise<AiAgentSaveResult & { avatarUrl?: string | null }> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return uploadAiAgentWidgetAvatar(teamId, formData);
}

export async function uploadAiAgentWizardWidgetLauncherIcon(
  teamId: string,
  formData: FormData,
): Promise<AiAgentSaveResult & { launcherIconUrl?: string | null }> {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return uploadAiAgentWidgetLauncherIcon(teamId, formData);
}

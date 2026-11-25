import "server-only";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { invalidateAnswerCache } from "@/lib/ai/retrieval";
import { logAudit } from "@/lib/audit/log";
import { integrationProviders } from "@/lib/db/integrations-schema";
import { channelConnections, teams } from "@/lib/db/schema";
import {
  defaultAgentBehaviourConfig,
  defaultAgentRuntimeConfig,
  defaultDataCollectionConfig,
  type AgentBehaviourConfig,
  type AgentRuntimeConfig,
  type DataCollectionConfig,
} from "@/lib/ai-setup/types";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  agentBehaviourConfigSaveSchema,
  agentRuntimeConfigSaveSchema,
  chatCsatSaveSchema,
  dataCollectionConfigSaveSchema,
} from "./schemas";
import {
  commentAiBlockReason,
  deploymentChannelBlockReason,
} from "./constants";
import type { AiAgentSaveResult } from "./types";

const AI_AGENT_PATH = "/dashboard/ai-agent";

function mergeRuntimeConfig(
  existing: unknown,
  patch: Partial<AgentRuntimeConfig>,
): AgentRuntimeConfig {
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? (existing as Partial<AgentRuntimeConfig>)
      : {};
  const defaults = defaultAgentRuntimeConfig();

  return {
    ...defaults,
    ...base,
    ...patch,
    channels: {
      ...defaults.channels,
      ...(base.channels ?? {}),
      ...(patch.channels ?? {}),
    },
    voice: {
      ...defaults.voice,
      ...(base.voice ?? {}),
      ...(patch.voice ?? {}),
      advanced: {
        ...defaults.voice.advanced,
        ...(base.voice?.advanced ?? {}),
        ...(patch.voice?.advanced ?? {}),
      },
    },
    deploymentChannels: {
      ...defaults.deploymentChannels,
      ...(base.deploymentChannels ?? {}),
      ...(patch.deploymentChannels ?? {}),
    },
    commentAiChannels: {
      ...defaults.commentAiChannels,
      ...(base.commentAiChannels ?? {}),
      ...(patch.commentAiChannels ?? {}),
    },
    // testMode is preserved from the stored value (defaults to true); never set here.
    testMode:
      typeof base.testMode === "boolean" ? base.testMode : defaults.testMode,
  };
}

/** The refusal for the first channel being switched ON that isn't available, or null. */
async function findBlockedDeploymentChannel(
  toggles: Record<string, boolean> | undefined,
): Promise<string | null> {
  const requested = Object.entries(toggles ?? {})
    .filter(([, on]) => on)
    .map(([channel]) => channel);
  if (requested.length === 0) return null;

  const rows = await getDb()
    .select({
      channelKey: integrationProviders.channelKey,
      name: integrationProviders.name,
      availability: integrationProviders.availability,
    })
    .from(integrationProviders)
    .where(inArray(integrationProviders.channelKey, requested));

  for (const row of rows) {
    const availability =
      row.availability === "coming_soon" || row.availability === "unavailable"
        ? row.availability
        : "available";
    const reason = deploymentChannelBlockReason(row.name, availability);
    if (reason) return reason;
  }
  return null;
}

/**
 * The refusal for the first "AI replies to comments" toggle switched ON that
 * can't be: the channel has no comments to answer, its provider isn't
 * available, or the business hasn't connected it. Switching OFF is always fine.
 */
async function findBlockedCommentAi(
  teamId: string,
  toggles: Record<string, boolean> | undefined,
): Promise<string | null> {
  const requested = Object.entries(toggles ?? {})
    .filter(([, on]) => on)
    .map(([channel]) => channel);
  if (requested.length === 0) return null;

  const db = getDb();
  const [providers, connections] = await Promise.all([
    db
      .select({
        channelKey: integrationProviders.channelKey,
        name: integrationProviders.name,
        availability: integrationProviders.availability,
        supportsComments: integrationProviders.supportsComments,
      })
      .from(integrationProviders)
      .where(inArray(integrationProviders.channelKey, requested)),
    db
      .select({ channel: channelConnections.channel })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.teamId, teamId),
          eq(channelConnections.isActive, true),
          inArray(channelConnections.channel, requested),
        ),
      ),
  ]);
  const connected = new Set(connections.map((row) => row.channel));

  for (const channel of requested) {
    const provider = providers.find((row) => row.channelKey === channel);
    if (!provider) {
      return `${channel} comments can't be answered by the AI.`;
    }
    const reason = commentAiBlockReason({
      name: provider.name,
      supportsComments: provider.supportsComments,
      connected: connected.has(channel),
      availability:
        provider.availability === "coming_soon" ||
        provider.availability === "unavailable"
          ? provider.availability
          : "available",
    });
    if (reason) return reason;
  }
  return null;
}

export async function saveAgentRuntimeConfig(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = agentRuntimeConfigSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  // The Deployment toggles are an affordance; this is the enforcement. A
  // channel whose provider isn't `available` (coming soon, no API yet) cannot
  // have its AI switched on, whatever the client sent.
  const blocked = await findBlockedDeploymentChannel(
    parsed.data.deploymentChannels,
  );
  if (blocked) {
    return { error: blocked };
  }
  const commentBlocked = await findBlockedCommentAi(
    teamScope.teamId,
    parsed.data.commentAiChannels,
  );
  if (commentBlocked) {
    return { error: commentBlocked };
  }

  const db = getDb();
  const [existing] = await db
    .select({ agentRuntimeConfig: teams.agentRuntimeConfig })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!existing) {
    return { error: "Business not found." };
  }

  const next = mergeRuntimeConfig(existing.agentRuntimeConfig, parsed.data);

  const updated = await db
    .update(teams)
    .set({ agentRuntimeConfig: next, updatedAt: new Date() })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to save AI Agent runtime settings." };
  }

  revalidatePath(AI_AGENT_PATH);
  return { success: "AI Agent settings saved." };
}

/**
 * Save the AI Agent behaviour config (teams.agent_behaviour_config): the
 * wizard's Creativity + Tone of Voice + "When No Information" cards. The whole
 * column is overwritten with the validated payload merged onto defaults — it is
 * a self-contained config with no admin-only fields to preserve.
 */
export async function saveAgentBehaviourConfig(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = agentBehaviourConfigSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const next: AgentBehaviourConfig = {
    ...defaultAgentBehaviourConfig(),
    ...parsed.data,
    tone_of_voice: {
      ...defaultAgentBehaviourConfig().tone_of_voice,
      ...parsed.data.tone_of_voice,
    },
  };

  const db = getDb();
  const updated = await db
    .update(teams)
    .set({ agentBehaviourConfig: next, updatedAt: new Date() })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to save AI Agent behaviour settings." };
  }

  revalidatePath(AI_AGENT_PATH);
  return { success: "AI Agent settings saved." };
}

/** Shared with the assistant-chat route so a direct call gets the UI's answer. */
export const GUARDRAIL_DENIED_MESSAGE =
  "You don't have permission to change how the AI replies. Ask the business owner or an admin to add this rule.";

/** Cap on the persisted aiAssist guardrail block so it cannot grow unbounded. */
const AI_ASSIST_MAX_LENGTH = 8000;

export type AppendGuardrailResult =
  | { ok: true; aiAssist: string }
  | { ok: false; error: string; denied?: boolean };

/**
 * Append a single binding guardrail rule to the team's
 * AgentRuntimeConfig.aiAssist block (the "OWNER AI-ASSIST RULES (binding)"
 * layer the live customer-facing prompt enforces — see
 * lib/ai-setup/prompt-builder.ts).
 *
 * The rule is appended as a new line, de-duplicated against existing lines
 * (case-insensitive, trimmed) and the whole block is capped to a reasonable
 * length. Team-scoped and guarded by isDbConfigured(); no migration.
 */
export async function appendAgentGuardrail(
  teamId: string,
  rule: string,
): Promise<AppendGuardrailResult> {
  if (!isDbConfigured()) {
    return { ok: false, error: "Database is not configured." };
  }

  // Same slug that gates editing these rules in the AI Agent wizard.
  if (!(await hasPermissionSlug("ai_setup.manage"))) {
    return { ok: false, error: GUARDRAIL_DENIED_MESSAGE, denied: true };
  }

  const trimmedRule = rule.trim();
  if (!trimmedRule) {
    return { ok: false, error: "Guardrail rule is empty." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { ok: false, error: teamScope.error, denied: true };
  }

  const db = getDb();
  const [existing] = await db
    .select({ agentRuntimeConfig: teams.agentRuntimeConfig })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!existing) {
    return { ok: false, error: "Business not found." };
  }

  const stored =
    existing.agentRuntimeConfig &&
    typeof existing.agentRuntimeConfig === "object" &&
    !Array.isArray(existing.agentRuntimeConfig)
      ? (existing.agentRuntimeConfig as Partial<AgentRuntimeConfig>)
      : {};
  const currentAiAssist =
    typeof stored.aiAssist === "string" ? stored.aiAssist.trim() : "";

  // De-duplicate against existing guardrail lines (trimmed, case-insensitive).
  const existingLines = currentAiAssist
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const normalized = trimmedRule.toLowerCase();
  const alreadyPresent = existingLines.some(
    (line) => line.toLowerCase() === normalized,
  );

  // Nothing to change: no write, no cache flush, no audit noise.
  if (alreadyPresent) {
    return { ok: true, aiAssist: currentAiAssist };
  }

  let nextAiAssist = currentAiAssist
    ? `${currentAiAssist}\n${trimmedRule}`
    : trimmedRule;
  // Cap to a reasonable length, keeping the most recent guardrails.
  if (nextAiAssist.length > AI_ASSIST_MAX_LENGTH) {
    nextAiAssist = nextAiAssist
      .slice(nextAiAssist.length - AI_ASSIST_MAX_LENGTH)
      .replace(/^[^\n]*\n/, "")
      .trim();
  }

  const next = mergeRuntimeConfig(existing.agentRuntimeConfig, {
    aiAssist: nextAiAssist,
  });

  const updated = await db
    .update(teams)
    .set({ agentRuntimeConfig: next, updatedAt: new Date() })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { ok: false, error: "Failed to save AI guardrail." };
  }

  // Cached answers were produced without this rule — drop them so the next
  // customer reply follows it.
  try {
    await invalidateAnswerCache(teamId);
  } catch {
    /* best-effort */
  }

  await logAudit({
    teamId,
    orgId: teamScope.orgId,
    actorId: teamScope.profileUserId,
    action: "ai.guardrails.added",
    label: "AI guardrail added",
    category: "AI Agent",
    detail: trimmedRule,
  });

  revalidatePath(AI_AGENT_PATH);
  return { ok: true, aiAssist: nextAiAssist };
}

export async function saveDataCollectionConfig(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = dataCollectionConfigSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const defaults = defaultDataCollectionConfig();
  const next: DataCollectionConfig = {
    ...defaults,
    ...parsed.data,
    standardFields: {
      ...defaults.standardFields,
      ...parsed.data.standardFields,
    },
  };

  const db = getDb();
  const updated = await db
    .update(teams)
    .set({ dataCollectionConfig: next, updatedAt: new Date() })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to save data collection settings." };
  }

  revalidatePath(AI_AGENT_PATH);
  return { success: "Data collection settings saved." };
}

/**
 * Post-chat CSAT (the 1–5 rating the AI asks for once a chat is resolved).
 *
 * The card lives in AI Agent → Data Collection, but the value stays in
 * `teams.customer_service_config.csat`, which is what the chat worker and the
 * CSAT reports read. Only the `csat` key — and, when the payload carries one,
 * `followUp` (the after-chat nudge → end-session ladder edited in the same
 * card) — is rewritten; the rest of the blob (SLA targets, trigger words, …)
 * is passed through untouched so the Customer Service wizard and this save can
 * never clobber each other.
 */
export async function saveChatCsatConfig(
  teamId: string,
  input: unknown,
): Promise<AiAgentSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const parsed = chatCsatSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const db = getDb();
  const [team] = await db
    .select({ customerServiceConfig: teams.customerServiceConfig })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!team) {
    return { error: "Business not found." };
  }

  const existing =
    team.customerServiceConfig &&
    typeof team.customerServiceConfig === "object" &&
    !Array.isArray(team.customerServiceConfig)
      ? (team.customerServiceConfig as Record<string, unknown>)
      : {};

  const { followUp, ...csatFields } = parsed.data;
  const { enabled, promptMessage, ratingStyle } = csatFields;

  const updated = await db
    .update(teams)
    .set({
      customerServiceConfig: {
        ...existing,
        csat: { enabled, promptMessage, ratingStyle },
        // Absent from an older payload = "leave it alone", not "reset it".
        ...(followUp ? { followUp } : {}),
      },
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .returning({ id: teams.id });

  if (updated.length === 0) {
    return { error: "Failed to save satisfaction survey settings." };
  }

  revalidatePath(AI_AGENT_PATH);
  return { success: "Satisfaction survey settings saved." };
}

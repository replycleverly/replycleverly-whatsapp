import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  chatbotScripts,
  organizations,
  pricingPlans,
  systemAiTones,
  systemDomains,
  teams,
} from "@/lib/db/schema";
import { DEFAULT_LAUNCHER_BG_COLOR } from "@/lib/ai-agent/constants";
import {
  DEFAULT_WIDGET_FONT,
  normalizeWidgetFont,
} from "@/lib/ai-agent/fonts";
import {
  DATA_COLLECTION_FIELD_TYPES,
  defaultAgentBehaviourConfig,
  defaultAgentRuntimeConfig,
  defaultDataCollectionConfig,
  NO_INFORMATION_BEHAVIOURS,
  type AgentBehaviourConfig,
  type AgentRuntimeConfig,
  type DataCollectionConfig,
  type DataCollectionFieldType,
  type NoInformationBehaviour,
} from "@/lib/ai-setup/types";
import {
  evaluateTicketFallbackReadiness,
  mergeCustomerServiceConfig,
} from "@/lib/customer-service/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";
import type {
  KnowledgeBaseEntitlements,
  PlanFeatures,
} from "@/lib/plans/entitlements";
import {
  fetchPlanFeaturesFromDb,
  fetchPlanKnowledgeBase,
} from "@/lib/plans/limits";
import { resolveOrgWhitelabelState } from "@/lib/plans/whitelabel";
import { resolveStoredImageUrl } from "@/lib/storage/r2";
import { readWhiteLabelConfig } from "./white-label";

import type {
  AiAgentConfigData,
  AiAgentConfigError,
  AiAgentIndustriesData,
  AiAgentIndustriesError,
  AiAgentTeamData,
  AiAgentTeamError,
  AiAgentTonesData,
  AiAgentTonesError,
  AiAgentWidgetConfig,
} from "./types";

function mergeRuntimeConfig(value: unknown): AgentRuntimeConfig {
  const defaults = defaultAgentRuntimeConfig();
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return defaults;
  }
  const stored = value as Partial<AgentRuntimeConfig>;
  return {
    ...defaults,
    ...stored,
    channels: { ...defaults.channels, ...(stored.channels ?? {}) },
    voice: {
      ...defaults.voice,
      ...(stored.voice ?? {}),
      advanced: {
        ...defaults.voice.advanced,
        ...(stored.voice?.advanced ?? {}),
      },
    },
    deploymentChannels: {
      ...defaults.deploymentChannels,
      ...(stored.deploymentChannels ?? {}),
    },
    commentAiChannels: {
      ...defaults.commentAiChannels,
      ...(stored.commentAiChannels ?? {}),
    },
  };
}

function mergeBehaviourConfig(value: unknown): AgentBehaviourConfig {
  const defaults = defaultAgentBehaviourConfig();
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return defaults;
  }
  const stored = value as Partial<AgentBehaviourConfig>;
  const behaviour = stored.behaviour_on_no_information;
  return {
    ai_temp:
      typeof stored.ai_temp === "number" ? stored.ai_temp : defaults.ai_temp,
    tone_of_voice: {
      ...defaults.tone_of_voice,
      ...(stored.tone_of_voice ?? {}),
    },
    behaviour_on_no_information: (
      NO_INFORMATION_BEHAVIOURS as readonly string[]
    ).includes(behaviour as string)
      ? (behaviour as NoInformationBehaviour)
      : defaults.behaviour_on_no_information,
  };
}

function mergeDataCollectionConfig(value: unknown): DataCollectionConfig {
  const defaults = defaultDataCollectionConfig();
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return defaults;
  }
  const stored = value as Partial<DataCollectionConfig>;
  return {
    ...defaults,
    ...stored,
    standardFields: {
      ...defaults.standardFields,
      ...(stored.standardFields ?? {}),
    },
    // Configs saved before the type dropdown existed have no `type` — default
    // those fields to "text" so the wizard and prompt builders always see one.
    customFields: Array.isArray(stored.customFields)
      ? stored.customFields.map((field) => ({
          ...field,
          type: DATA_COLLECTION_FIELD_TYPES.includes(
            field.type as DataCollectionFieldType,
          )
            ? field.type
            : "text",
        }))
      : defaults.customFields,
  };
}

function readWidgetConfig(
  appearance: unknown,
  whiteLabel: unknown,
): AiAgentWidgetConfig {
  // Powered-by branding + disclaimer live in chatbot_scripts.white_label.
  const wl = readWhiteLabelConfig(whiteLabel);
  const defaults: AiAgentWidgetConfig = {
    agentDisplayName: "",
    widgetHeaderName: "",
    widgetTagline: "",
    widgetColor: "#1A35D8",
    bubblePosition: "right",
    replyTime: "in_a_few_minutes",
    avatarUrl: null,
    avatarIcon: "",
    displayFilePicker: true,
    displayEmojiPicker: true,
    allowEndConversation: true,
    messageFeedbackEnabled: false,
    welcomeMessage: "",
    chatScreenEnabled: true,
    greetingMessage: "Hi there! How can I help you today?",
    starterQuestions: [
      "What services do you offer?",
      "How can I contact support?",
      "Tell me about pricing",
    ],
    welcomeBannerEnabled: true,
    welcomeTitle: "Welcome!",
    welcomeSubtitle: "I'm here to help you via chat",
    welcomeDelaySeconds: 5,
    notificationSound: true,
    logoUrl: null,
    primaryColor: "#0242d8",
    headerTextColor: "",
    iconBgColor: DEFAULT_LAUNCHER_BG_COLOR,
    launcherIconColor: "",
    fontFamily: DEFAULT_WIDGET_FONT,
    chatBackgroundColor: "",
    cardColor: "",
    cardTextColor: "",
    theme: "auto",
    launcherShape: "round",
    launcherIcon: "ti-robot",
    launcherIconUrl: null,
    poweredByEnabled: wl.enabled,
    poweredByName: wl.brandName,
    poweredByLogoUrl: wl.logoUrl,
    disclaimer: wl.disclaimer,
  };

  // The AI persona name ("Agent Display Name") lives in
  // appearance.agentDisplayName (the widget embed config).
  if (!appearance || typeof appearance !== "object" || Array.isArray(appearance)) {
    return defaults;
  }
  const w = appearance as Record<string, unknown>;
  const str = (v: unknown, fallback: string) =>
    typeof v === "string" ? v : fallback;
  const bool = (v: unknown, fallback: boolean) =>
    typeof v === "boolean" ? v : fallback;
  /** First non-blank colour in the list, "" when every candidate is blank. */
  const firstColor = (...values: unknown[]) =>
    values.find((v): v is string => typeof v === "string" && v.trim() !== "") ??
    "";

  return {
    agentDisplayName: str(w.agentDisplayName, defaults.agentDisplayName),
    widgetHeaderName: str(w.widgetHeaderName, defaults.widgetHeaderName),
    widgetTagline: str(w.widgetTagline, defaults.widgetTagline),
    widgetColor: str(w.widgetColor, defaults.widgetColor),
    bubblePosition:
      w.bubblePosition === "left" ||
      w.bubblePosition === "right" ||
      w.bubblePosition === "center"
        ? w.bubblePosition
        : defaults.bubblePosition,
    replyTime:
      w.replyTime === "in_a_few_minutes" ||
      w.replyTime === "in_a_few_hours" ||
      w.replyTime === "in_a_day"
        ? w.replyTime
        : defaults.replyTime,
    // Stored host-independent (relative object path); resolve to a browser-usable
    // URL for the wizard preview. Legacy absolute values pass through unchanged.
    avatarUrl: resolveStoredImageUrl(
      typeof w.avatarUrl === "string" ? w.avatarUrl : null,
    ),
    avatarIcon: str(w.avatarIcon, defaults.avatarIcon),
    displayFilePicker: bool(w.displayFilePicker, defaults.displayFilePicker),
    displayEmojiPicker: bool(w.displayEmojiPicker, defaults.displayEmojiPicker),
    allowEndConversation: bool(
      w.allowEndConversation,
      defaults.allowEndConversation,
    ),
    messageFeedbackEnabled: bool(
      w.messageFeedbackEnabled,
      defaults.messageFeedbackEnabled,
    ),
    welcomeMessage: str(w.welcomeMessage, defaults.welcomeMessage),
    chatScreenEnabled: bool(w.chatScreenEnabled, defaults.chatScreenEnabled),
    greetingMessage: str(w.greetingMessage, defaults.greetingMessage),
    starterQuestions: Array.isArray(w.starterQuestions)
      ? (w.starterQuestions.filter((q) => typeof q === "string") as string[])
      : defaults.starterQuestions,
    welcomeBannerEnabled: bool(
      w.welcomeBannerEnabled,
      defaults.welcomeBannerEnabled,
    ),
    welcomeTitle: str(w.welcomeTitle, defaults.welcomeTitle),
    welcomeSubtitle: str(w.welcomeSubtitle, defaults.welcomeSubtitle),
    welcomeDelaySeconds:
      typeof w.welcomeDelaySeconds === "number"
        ? w.welcomeDelaySeconds
        : defaults.welcomeDelaySeconds,
    notificationSound: bool(w.notificationSound, defaults.notificationSound),
    logoUrl: typeof w.logoUrl === "string" ? w.logoUrl : null,
    primaryColor: str(w.primaryColor, defaults.primaryColor),
    headerTextColor: str(w.headerTextColor, defaults.headerTextColor),
    iconBgColor: str(w.iconBgColor, defaults.iconBgColor),
    launcherIconColor: str(w.launcherIconColor, defaults.launcherIconColor),
    // Unsupported/legacy families render as Inter in the widget regardless, so
    // normalize instead of feeding the select a value it has no option for.
    fontFamily: normalizeWidgetFont(w.fontFamily),
    chatBackgroundColor: str(
      w.chatBackgroundColor,
      defaults.chatBackgroundColor,
    ),
    // Widgets saved before the colours were merged carry `botBubbleColor` /
    // `welcomeBannerColor` (and their text colours) instead. Read them as the
    // card colour so an existing widget keeps the look it was saved with; the
    // next save writes the merged keys and the legacy ones stop being read.
    cardColor: firstColor(w.cardColor, w.botBubbleColor, w.welcomeBannerColor),
    cardTextColor: firstColor(
      w.cardTextColor,
      w.welcomeBannerTextColor,
      // The legacy body text colour only ever painted a bubble that had a
      // background of its own, so it carries over only in that case.
      firstColor(w.botBubbleColor) ? w.bodyTextColor : "",
    ),
    theme:
      w.theme === "light" || w.theme === "dark" || w.theme === "auto"
        ? w.theme
        : defaults.theme,
    launcherShape:
      w.launcherShape === "round" ||
      w.launcherShape === "square" ||
      w.launcherShape === "wide"
        ? w.launcherShape
        : defaults.launcherShape,
    launcherIcon: str(w.launcherIcon, defaults.launcherIcon),
    // Stored relative (with its ?v= cache-buster) like the avatar; resolve for
    // the wizard preview.
    launcherIconUrl: resolveStoredImageUrl(
      typeof w.launcherIconUrl === "string" ? w.launcherIconUrl : null,
    ),
    poweredByEnabled: wl.enabled,
    poweredByName: wl.brandName,
    poweredByLogoUrl: wl.logoUrl,
    disclaimer: wl.disclaimer,
  };
}

export type AiAgentPlanInfo = {
  /** Resolved plan id for the team's organization (e.g. "free", "starter"). */
  planId: string;
  /** True when the org is on any non-free, paid subscription plan. */
  isPaidPlan: boolean;
  /**
   * True when the organization has whitelabel active — either included by
   * plan (Scale/Enterprise) or via the $25/mo add-on (see
   * lib/plans/whitelabel.ts). Org-level, not per-business: applies the same
   * to every team in the org. Only then may the owner hide the "Powered by
   * ReplyCleverly" branding.
   */
  brandingRemoved: boolean;
  /**
   * True when buying the $25/mo add-on would unlock whitelabel — the org is
   * on a paid plan that doesn't include it and hasn't bought it yet.
   */
  whitelabelPurchasable: boolean;
  /** Knowledge-base tab capabilities allowed by the resolved plan. */
  knowledgeBase: KnowledgeBaseEntitlements;
  /** Full published feature matrix for the resolved plan (e.g. `aiVoice`). */
  features: PlanFeatures;
};

export type AiAgentPlanInfoError = {
  message: string;
  denied?: boolean;
};

/**
 * Resolves whether the team's organization is on a paid plan. Used to gate the
 * white-label ("Powered by") toggle in the Appearance step — only paid
 * businesses may remove the ReplyCleverly branding.
 */
export async function getAiAgentPlanInfo(
  teamId: string,
): Promise<AiAgentPlanInfo | AiAgentPlanInfoError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const db = getDb();
  const [org] = await db
    .select({ orgPlanId: organizations.orgPlanId })
    .from(organizations)
    .where(eq(organizations.id, teamScope.orgId))
    .limit(1);

  const whitelabel = await resolveOrgWhitelabelState(teamScope.orgId);
  const brandingRemoved = whitelabel.active;

  const planId = org?.orgPlanId ?? "free";
  // KB tabs + feature matrix resolved from plan_permissions, and the paid flag
  // from the plan's own pricing_plans row, so plan management stays
  // data-driven.
  const [knowledgeBase, features, [planRow]] = await Promise.all([
    fetchPlanKnowledgeBase(planId),
    fetchPlanFeaturesFromDb(planId),
    db
      .select({
        price: pricingPlans.price,
        isCustomPricing: pricingPlans.isCustomPricing,
      })
      .from(pricingPlans)
      .where(eq(pricingPlans.id, planId))
      .limit(1),
  ]);
  // Paid = a real catalog plan that costs something (or is custom-priced). An
  // unknown/garbage id has no row, so it is never treated as "paid".
  const isPaidPlan =
    planId !== "free" &&
    planRow !== undefined &&
    (Number(planRow.price) > 0 || planRow.isCustomPricing);

  return {
    planId,
    isPaidPlan,
    brandingRemoved,
    whitelabelPurchasable: whitelabel.purchasable,
    knowledgeBase,
    features,
  };
}

export async function getActiveSystemDomainIndustries(): Promise<
  AiAgentIndustriesData | AiAgentIndustriesError
> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const db = getDb();
  const rows = await db
    .select({ key: systemDomains.key, displayName: systemDomains.displayName })
    .from(systemDomains)
    .where(eq(systemDomains.isActive, true))
    .orderBy(asc(systemDomains.key))
    .limit(200);

  return {
    industries: rows.map((row) => ({
      key: row.key,
      displayName: row.displayName,
    })),
  };
}

export async function getActiveSystemAiTones(): Promise<
  AiAgentTonesData | AiAgentTonesError
> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const db = getDb();
  const rows = await db
    .select({
      key: systemAiTones.key,
      displayName: systemAiTones.displayName,
      aiPrompt: systemAiTones.aiPrompt,
    })
    .from(systemAiTones)
    .where(eq(systemAiTones.isActive, true))
    .orderBy(asc(systemAiTones.key))
    .limit(200);

  return {
    tones: rows.map((row) => ({
      value: row.key,
      label: row.displayName,
      aiPrompt: row.aiPrompt,
    })),
  };
}

export async function getAiAgentTeamData(
  teamId: string,
): Promise<AiAgentTeamData | AiAgentTeamError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return {
      message: teamScope.error,
      denied: true,
    };
  }

  const db = getDb();
  const [team] = await db
    .select({
      id: teams.id,
      name: teams.name,
      aiAgentType: teams.aiAgentType,
      description: teams.description,
      website: teams.website,
      contactEmail: teams.contactEmail,
      contactPhone: teams.contactPhone,
      businessIndustry: teams.businessIndustry,
      fallbackResponse: teams.fallbackResponse,
    })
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
    return { message: "Business not found." };
  }

  return {
    teamId: team.id,
    teamName: team.name,
    name: team.name,
    agentType:
      team.aiAgentType === "VOICE"
        ? "voice"
        : team.aiAgentType === "TEXTANDVOICE"
          ? "hybrid"
          : team.aiAgentType === "TEXT"
            ? "text"
            : null,
    description: team.description,
    website: team.website,
    contactEmail: team.contactEmail,
    contactPhone: team.contactPhone,
    businessIndustry: team.businessIndustry
      ? {
          key: team.businessIndustry.key,
          displayName: team.businessIndustry.displayName,
          ...(team.businessIndustry.customLabel
            ? { customLabel: team.businessIndustry.customLabel }
            : {}),
        }
      : null,
    fallbackResponse: team.fallbackResponse ?? null,
  };
}

/**
 * Loads the proprietary widget config, runtime config, data-collection config
 * and widget token for a team. Replaces the prior Chatwoot inbox fetch.
 */
export async function getAiAgentConfig(
  teamId: string,
): Promise<AiAgentConfigData | AiAgentConfigError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const db = getDb();
  const [team] = await db
    .select({
      agentRuntimeConfig: teams.agentRuntimeConfig,
      agentBehaviourConfig: teams.agentBehaviourConfig,
      dataCollectionConfig: teams.dataCollectionConfig,
      // Post-chat CSAT is edited in the Data Collection step but keeps living in
      // teams.customer_service_config.csat — the same value the chat worker reads.
      customerServiceConfig: teams.customerServiceConfig,
      // Only read to tell the "Create a ticket" fallback whether ticket alerts
      // can actually be delivered (see ticketFallback below).
      emailConfig: teams.emailConfig,
    })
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
    return { message: "Business not found." };
  }

  // Widget appearance + token live on the team's chatbot_scripts row (the
  // widget embed registry) — the same source the widget worker renders from.
  // Load the team's widget row regardless of is_active — the wizard needs to
  // read (and re-enable) a disabled widget, and there is only ever one row.
  const [script] = await db
    .select({
      id: chatbotScripts.id,
      appearance: chatbotScripts.appearance,
      whiteLabel: chatbotScripts.whiteLabel,
      widgetToken: chatbotScripts.widgetToken,
      isActive: chatbotScripts.isActive,
      adminBlocked: chatbotScripts.adminBlocked,
      allowedDomains: chatbotScripts.allowedDomains,
    })
    .from(chatbotScripts)
    .where(eq(chatbotScripts.teamId, teamId))
    .orderBy(asc(chatbotScripts.createdAt))
    .limit(1);

  const runtime = mergeRuntimeConfig(team.agentRuntimeConfig);
  // One merge for both blocks the Data Collection step edits (post-chat CSAT
  // and the after-chat follow-up ladder) — they share the same column.
  const customerServiceConfig = mergeCustomerServiceConfig(
    team.customerServiceConfig,
  );

  return {
    widget: readWidgetConfig(
      script?.appearance ?? null,
      script?.whiteLabel ?? null,
    ),
    runtime,
    behaviour: mergeBehaviourConfig(team.agentBehaviourConfig),
    dataCollection: mergeDataCollectionConfig(team.dataCollectionConfig),
    widgetToken: script?.widgetToken ?? null,
    widgetId: script?.id ?? null,
    // No row yet → a fresh widget is created active on first save.
    csat: customerServiceConfig.csat,
    followUp: customerServiceConfig.followUp,
    // Drives the hint under "When No Information is Available" → Create a
    // ticket: that mode raises tickets instead of routing to a human, which is
    // only useful if the team is alerted about them.
    ticketFallback: evaluateTicketFallbackReadiness({
      customerServiceConfig: team.customerServiceConfig,
      emailConfig: team.emailConfig,
    }),
    widgetActive: script?.isActive ?? true,
    widgetAdminBlocked: script?.adminBlocked ?? false,
    // NULL / empty = the widget may be embedded anywhere.
    allowedDomains: script?.allowedDomains ?? [],
  };
}

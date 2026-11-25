import { z } from "zod";

import { parseAllowedDomains } from "@/lib/ai-agent/allowed-domains";
import { WIDGET_FONT_OPTIONS } from "@/lib/ai-agent/fonts";
import {
  expandShorthandHex,
  hexColorMessage,
  isTransparentColor,
  isValidHexColor,
  TRANSPARENT_COLOR,
} from "@/lib/ai-agent/hex-color";
import {
  DATA_COLLECTION_FIELD_TYPES,
  NO_INFORMATION_BEHAVIOURS,
  FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE,
  FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE,
  TICKET_CSAT_RATING_STYLES,
} from "@/lib/ai-setup/types";
import { OTHER_INDUSTRY_KEY, OTHER_INDUSTRY_MAX_LENGTH } from "@/lib/ai-agent/types";

export const aiAgentSaveSchema = z.object({
  fallbackResponse: z.string().max(5000),
  businessName: z
    .string()
    .trim()
    .min(1, "Business name is required.")
    .max(120, "Business name must be 120 characters or fewer."),
  /* Additive step-1 fields (defaults keep older payloads valid). */
  description: z.string().trim().max(5000).optional().default(""),
  industry: z
    .object({
      key: z.string().trim().min(1).max(120),
      displayName: z.string().trim().min(1).max(200),
      // Free-text description for the "Others" option. Length-capped here so the
      // stored jsonb (and any prompt reading it) can't grow unbounded.
      customLabel: z
        .string()
        .trim()
        .max(
          OTHER_INDUSTRY_MAX_LENGTH,
          `Please keep it to ${OTHER_INDUSTRY_MAX_LENGTH} characters or fewer.`,
        )
        .optional(),
    })
    .nullable()
    .optional()
    .default(null)
    // The "Others" option is meaningless without a description — require one, and
    // strip a stale description off any catalog industry so it never lingers.
    .superRefine((value, ctx) => {
      if (value?.key === OTHER_INDUSTRY_KEY && !value.customLabel) {
        ctx.addIssue({
          code: "custom",
          message: "Please describe your industry for the “Others” option.",
          path: ["customLabel"],
        });
      }
    })
    .transform((value) => {
      if (!value) return value;
      if (value.key === OTHER_INDUSTRY_KEY) return value;
      // Drop customLabel for catalog industries.
      const { key, displayName } = value;
      return { key, displayName };
    }),
  agentType: z.enum(["text", "voice", "hybrid"]).optional().default("text"),
});

/* ── Widget colors ───────────────────────────────────────────────────────────
 * Validate (and normalize shorthand) here instead of storing a value the widget
 * silently drops at render. The same rules back the inline field errors in the
 * Appearance form — see lib/ai-agent/hex-color.ts for why 6-digit only.
 */
const hexColor = (label: string) =>
  z
    .string()
    .trim()
    .transform(expandShorthandHex)
    .refine((value) => isValidHexColor(value), hexColorMessage(label));

/** Optional widget color — "" is meaningful: "follow the widget theme". */
const optionalHexColor = (label: string) =>
  z
    .string()
    .trim()
    .transform(expandShorthandHex)
    .refine(
      (value) => isValidHexColor(value, { allowEmpty: true }),
      hexColorMessage(label),
    )
    .optional();

/**
 * Optional launcher color that additionally accepts the `transparent` keyword
 * (normalized to lowercase) — so a tenant can drop the fill behind a custom
 * launcher icon image. "" still means "follow the theme/primary".
 */
const optionalLauncherColor = (label: string) =>
  z
    .string()
    .trim()
    .transform((value) =>
      isTransparentColor(value) ? TRANSPARENT_COLOR : expandShorthandHex(value),
    )
    .refine(
      (value) =>
        value === TRANSPARENT_COLOR || isValidHexColor(value, { allowEmpty: true }),
      hexColorMessage(label),
    )
    .optional();

/**
 * Proprietary chat widget appearance — persisted in chatbot_scripts.appearance.
 * No Chatwoot inbox API involved; the widget reads these via its widget token
 * at runtime.
 */
/**
 * Deployment → Allowed Domains. Owner-typed entries are validated and stored
 * normalized (bare hostname, optional leading `*.`); blanks and duplicates are
 * dropped, and the count is capped. An empty array means "no restriction".
 */
const allowedDomainsSchema = z
  .array(z.string().max(300))
  .superRefine((values, ctx) => {
    const result = parseAllowedDomains(values);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", message: result.error });
    }
  })
  .transform((values) => {
    const result = parseAllowedDomains(values);
    return result.ok ? result.domains : [];
  });

export const aiAgentWidgetSaveSchema = z.object({
  agentDisplayName: z.string().trim().max(120),
  widgetHeaderName: z.string().trim().max(120),
  widgetTagline: z.string().trim().max(240),
  widgetColor: hexColor("Widget Color"),
  bubblePosition: z.enum(["left", "right", "center"]),
  replyTime: z.enum(["in_a_few_minutes", "in_a_few_hours", "in_a_day"]),
  avatarUrl: z
    .union([z.string().trim(), z.null()])
    .optional()
    .transform((value) => (value ? value : null)),
  // Preset icon used as the chat profile picture when no avatar image is set.
  // Same preset keys as `launcherIcon`; "" falls back to the agent's initials.
  avatarIcon: z.string().trim().max(60).optional(),
  displayFilePicker: z.boolean(),
  displayEmojiPicker: z.boolean(),
  allowEndConversation: z.boolean(),
  // Like/dislike buttons under the AI's replies. Optional so payloads saved
  // before the toggle existed still parse (the mutation leaves it untouched).
  messageFeedbackEnabled: z.boolean().optional(),
  welcomeMessage: z.string().trim().max(500).optional().default(""),
  /* ── Additive Appearance fields (mockup #biz-appearance) ── */
  chatScreenEnabled: z.boolean().optional(),
  greetingMessage: z.string().trim().max(500).optional(),
  starterQuestions: z.array(z.string().trim().max(240)).max(20).optional(),
  welcomeBannerEnabled: z.boolean().optional(),
  welcomeTitle: z.string().trim().max(120).optional(),
  welcomeSubtitle: z.string().trim().max(240).optional(),
  welcomeDelaySeconds: z.number().min(0).max(600).optional(),
  notificationSound: z.boolean().optional(),
  logoUrl: z
    .union([z.string().trim(), z.null()])
    .optional()
    .transform((value) => (value ? value : null)),
  primaryColor: optionalHexColor("Header Color"),
  headerTextColor: optionalHexColor("Header Text Color"),
  // Widget launcher button background — accepts `transparent` (see the Widget
  // Launcher Icon card). Legacy key name kept to avoid an appearance migration.
  iconBgColor: optionalLauncherColor("Launcher Background Color"),
  // Widget launcher icon (foreground) colour — "" renders the default white.
  launcherIconColor: optionalLauncherColor("Launcher Icon Color"),
  // Only the fonts the widget can actually render — see lib/ai-agent/fonts.ts.
  fontFamily: z
    .enum(WIDGET_FONT_OPTIONS, "Choose one of the supported widget fonts.")
    .optional(),
  // Chat pane background + the cards on it (AI bubbles and the welcome
  // banner). One pair drives both — there is no per-surface colour any more.
  chatBackgroundColor: optionalHexColor("Background Color"),
  cardColor: optionalHexColor("Card Color"),
  cardTextColor: optionalHexColor("Card Text Color"),
  theme: z.enum(["light", "dark", "auto"]).optional(),
  launcherShape: z.enum(["round", "square", "wide"]).optional(),
  launcherIcon: z.string().trim().max(60).optional(),
  // Custom launcher icon image. Kept separate from `launcherIcon` (a preset
  // key) so the widget can tell "render this image" from "render this SVG".
  // undefined = not provided (left as-is), null = cleared back to a preset.
  launcherIconUrl: z
    .union([z.string().trim().max(500), z.null()])
    .optional()
    .transform((value) =>
      value === undefined ? undefined : value ? value : null,
    ),
  poweredByEnabled: z.boolean().optional(),
  poweredByName: z.string().trim().max(120).optional(),
  poweredByLogoUrl: z
    .union([z.string().trim(), z.null()])
    .optional()
    .transform((value) => (value ? value : null)),
  disclaimer: z.string().trim().max(500).optional(),
  // Deployment step. undefined = not provided (left as-is); [] clears the list
  // and lets the widget load on any domain again.
  allowedDomains: allowedDomainsSchema.optional(),
});

/* ── AI Agent runtime config (teams.agentRuntimeConfig) ─────────────────── */

export const agentRuntimeConfigSaveSchema = z.object({
  // The persona name (agentDisplayName) is saved into chatbot_scripts.appearance
  // via the Appearance/widget save — not here.
  /** Optional admin-set generation tuning (no wizard UI; preserved on save). */
  topP: z.number().optional(),
  topK: z.number().optional(),
  maxOutputTokens: z.number().optional(),
  aiAssist: z.string().max(20000),
  replyInCustomerLanguage: z.boolean(),
  channels: z.object({
    website: z.boolean(),
    voice: z.boolean(),
    sms: z.boolean(),
  }),
  voice: z.object({
    enabled: z.boolean(),
    provider: z.enum(["twilio", "telnyx", "exotel", "sip", "none"]),
    greeting: z.string().max(2000),
    inboundOnly: z.boolean(),
    /** Google Gemini prebuilt voice name (additive; defaults for back-compat). */
    voiceName: z.string().trim().max(60).default("Kore"),
    /** Voice behaviour toggles (additive; defaults fill older payloads). */
    autoDetectLanguage: z.boolean().default(true),
    allowInterruption: z.boolean().default(true),
    askForFeedback: z.boolean().default(false),
    /** Advanced voice tuning (additive; defaults fill older payloads). */
    advanced: z
      .object({
        speed: z.number().min(0.25).max(4),
        minSilenceSeconds: z.number().min(0).max(60),
        endSilenceSeconds: z.number().min(0).max(3600),
        maxDurationMinutes: z.number().min(0).max(600),
        minSpeechSeconds: z.number().min(0).max(60),
        popupDelaySeconds: z.number().min(0).max(600),
      })
      .default({
        speed: 1,
        minSilenceSeconds: 0.5,
        endSilenceSeconds: 60,
        maxDurationMinutes: 10,
        minSpeechSeconds: 0.35,
        popupDelaySeconds: 0.1,
      }),
  }),
  cacheEnabled: z.boolean(),
  deploymentChannels: z.record(z.string(), z.boolean()).optional(),
  commentAiChannels: z.record(z.string(), z.boolean()).optional(),
});

/* ── AI Agent behaviour config (teams.agentBehaviourConfig) ─────────────────
 * The wizard's Creativity + Tone of Voice + "When No Information is Available"
 * cards. Snake_case keys match the stored jsonb exactly. The no-answer MESSAGE
 * is NOT here — it lives in teams.fallback_response (saved via
 * aiSetupSchema.fallbackResponse) and is used only by the custom_response mode. */

export const agentBehaviourConfigSaveSchema = z.object({
  /** AI Creativity slider. */
  ai_temp: z.number().min(0).max(1).default(0.5),
  tone_of_voice: z
    .object({
      /** Tone key (system_ai_tones) or 'custom'. */
      mode: z.string().trim().max(120).default("professional"),
      /** Frozen tone prompt snapshot (owner's own text for a custom tone). */
      prompt: z.string().max(2000).default(""),
      additional_note: z.string().max(5000).default(""),
    })
    .default({ mode: "professional", prompt: "", additional_note: "" }),
  behaviour_on_no_information: z
    .enum(NO_INFORMATION_BEHAVIOURS)
    .default("escalate_to_human"),
});

/* ── Pre-chat data collection config (teams.dataCollectionConfig) ───────── */

export const dataCollectionConfigSaveSchema = z.object({
  enabled: z.boolean(),
  timing: z.enum(["before", "after", "smart"]),
  standardFields: z.object({
    fullName: z.object({ enabled: z.boolean(), required: z.boolean() }),
    email: z.object({ enabled: z.boolean(), required: z.boolean() }),
    mobile: z.object({ enabled: z.boolean(), required: z.boolean() }),
  }),
  customFields: z.array(
    z.object({
      key: z.string().trim().max(120),
      label: z.string().trim().max(120),
      aiPrompt: z.string().trim().max(500),
      // Expected answer type; defaulted so configs saved before the type
      // dropdown existed still parse.
      type: z.enum(DATA_COLLECTION_FIELD_TYPES).default("text"),
      required: z.boolean(),
    }),
  ),
  applyAcrossChannels: z.boolean(),
});

/* ── After-chat follow-up (teams.customer_service_config.followUp) ─────── */

/**
 * The nudge → end-session ladder the chat worker runs on a quiet conversation.
 * Bounds are the same ones mergeCustomerServiceConfig clamps to, stated here so
 * the owner gets a message instead of a silently-corrected value.
 */
export const chatFollowUpSaveSchema = z.object({
  enabled: z.boolean(),
  nudgeAfterSeconds: z
    .number()
    .int("Enter a whole number of seconds.")
    .min(
      FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE.min,
      `Wait at least ${FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE.min} seconds before the follow-up.`,
    )
    .max(
      FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE.max,
      "The follow-up delay cannot be longer than an hour.",
    ),
  nudgeMessage: z
    .string()
    .trim()
    .min(1, "Enter a follow-up message.")
    .max(2000),
  endAfterNudgeSeconds: z
    .number()
    .int("Enter a whole number of seconds.")
    .min(
      FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE.min,
      `Wait at least ${FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE.min} seconds before ending the chat.`,
    )
    .max(
      FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE.max,
      "The end-session delay cannot be longer than an hour.",
    ),
});

/* ── Post-chat CSAT (teams.customer_service_config.csat) ────────────────── */

/**
 * Edited in AI Agent → Data Collection (it is the AI's own after-chat question),
 * but persisted where it has always lived so the chat worker and the Reports
 * pages keep reading the same value. Mirrors the `csat` shape in
 * lib/customer-service/schemas.ts.
 */
export const chatCsatSaveSchema = z.object({
  enabled: z.boolean(),
  promptMessage: z
    .string()
    .trim()
    .min(1, "Enter a CSAT prompt message.")
    .max(2000),
  // How the 1–5 scale is written under the request in the chat. Defaulted so
  // payloads saved before the style existed still parse.
  ratingStyle: z.enum(TICKET_CSAT_RATING_STYLES).default("emoji"),
  // The after-chat follow-up ladder is edited in the same card and written to
  // teams.customer_service_config.followUp. Optional so a payload saved before
  // the ladder existed still parses (the merge then supplies the defaults).
  followUp: chatFollowUpSaveSchema.optional(),
});

export type AiAgentSaveInput = z.infer<typeof aiAgentSaveSchema>;
export type AiAgentWidgetSaveInput = z.infer<typeof aiAgentWidgetSaveSchema>;
export type AgentRuntimeConfigSaveInput = z.infer<
  typeof agentRuntimeConfigSaveSchema
>;
export type DataCollectionConfigSaveInput = z.infer<
  typeof dataCollectionConfigSaveSchema
>;
export type ChatCsatSaveInput = z.infer<typeof chatCsatSaveSchema>;
export type ChatFollowUpSaveInput = z.infer<typeof chatFollowUpSaveSchema>;

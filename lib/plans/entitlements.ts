/**
 * Plan entitlement TYPES and the mapping from entitlement keys to the
 * `plan_permissions` codes that govern them.
 *
 * This file holds NO per-plan values. What each plan includes lives entirely in
 * the database (`plan_permissions` + `plan_permissions_assignment`, edited from
 * the admin panel) and is resolved by lib/plans/limits.ts. A plan's values are
 * never hard-coded here, so changing a plan never needs a deploy.
 *
 * `credits` and `storageMb` are POOLED at the account (organization) level and
 * shared across all of that account's businesses (teams). -1 means "unlimited".
 *
 * Add-on purchasing (credit boosters, extra business, whitelabel, onboarding)
 * is out of scope here — see the `addon_pricing` table and
 * lib/billing/addon-pricing.ts.
 *
 * This file must stay isomorphic (no "server-only", no DB imports): client
 * components import its types and constants.
 */

export type PlanChannel = "website" | "all";

/**
 * Which AI Agent → Knowledge Base tabs a plan may use. `text`/`files`/`links`/
 * `faqs` are available on every plan and have no plan_permissions code; the rest
 * are governed by {@link KNOWLEDGE_BASE_CODES}.
 */
export type KnowledgeBaseEntitlements = {
  /** Text Input tab. */
  text: boolean;
  /** File Upload tab. */
  files: boolean;
  /** URL Links tab. */
  links: boolean;
  /** FAQs tab. */
  faqs: boolean;
  /** AI Chat Assist tab. */
  aiAssist: boolean;
  /** CTA Links tab. */
  cta: boolean;
  /** Image Upload tab. */
  image: boolean;
  /** Upsell / Promotions / Offers tab. */
  upsell: boolean;
};

/**
 * Every boolean entitlement a plan can grant. The type is flat so individual
 * gates can be looked up by key (see {@link FeatureKey}); which plan holds which
 * key is data — see {@link FEATURE_SOURCES} for the code behind each key.
 */
export type PlanFeatures = {
  // ── CORE ────────────────────────────────────────────────────────────────
  /** AI Voice agent. */
  aiVoice: boolean;
  /** AI Setup → Customer Service (ai_customer_service_enabled). */
  aiCustomerService: boolean;
  /** AI Setup → Customer Reviews (ai_customer_review_enabled). */
  aiCustomerReview: boolean;
  /** Phone / SIP calling. */
  phoneSip: boolean;
  /** Smart alerts. */
  smartAlerts: boolean;
  /** AI Chat Assist / Smart Assist. */
  aiChatAssist: boolean;
  /** Single sign-on. */
  sso: boolean;
  /** Audit logs. */
  auditLogs: boolean;
  /** On-premise deployment. */
  onPremise: boolean;
  /** Data tokenization. */
  dataTokenization: boolean;

  // ── CHANNELS ──────────────────────────────────────────────────────────────
  /** Website chat widget. */
  websiteChat: boolean;
  /** Email channel. */
  email: boolean;
  /** SMS channel. */
  sms: boolean;
  /** WhatsApp channel. */
  whatsapp: boolean;
  /** Facebook / Messenger channel. */
  facebook: boolean;
  /** Instagram channel. */
  instagram: boolean;
  /** Google Business Messages channel. */
  googleBusiness: boolean;
  /** TikTok channel. */
  tiktok: boolean;
  /** Telegram channel. */
  telegram: boolean;
  /** LINE channel. */
  line: boolean;
  /** API integrations. */
  apiIntegrations: boolean;
  /** Webhooks. */
  webhooks: boolean;
  /** Twitter / X channel. */
  twitter: boolean;

  // ── AI AUTOMATION ─────────────────────────────────────────────────────────
  /** Autonomous replies. */
  autonomousReplies: boolean;
  /** Knowledge-base auto-learning. */
  kbAutoLearning: boolean;
  /** Smart tagging. */
  smartTagging: boolean;
  /** Image responses. */
  imageResponses: boolean;
  /** CTA automation. */
  ctaAutomation: boolean;
  /** AI ticketing. */
  aiTicketing: boolean;
  /** Smart booking. */
  smartBooking: boolean;
  /** Questionnaires (surveys, feedback forms). */
  questionnaires: boolean;
  /** Online payments. */
  onlinePayments: boolean;

  // ── ANALYTICS ─────────────────────────────────────────────────────────────
  /** Live view. */
  liveView: boolean;
  /** Conversation reports. */
  conversationReports: boolean;
  /** Inbox reports. */
  inboxReports: boolean;
  /** Label reports. */
  labelReports: boolean;
  /** CSAT reports. */
  csatReports: boolean;
  /** Per-message feedback (AI reply like/dislike) reports. */
  messageFeedbackReports: boolean;
  /** CSAT review notes. */
  csatReviewNotes: boolean;
  /** Download reports. */
  downloadReports: boolean;

  // ── CRM ───────────────────────────────────────────────────────────────────
  /** Human takeover. */
  humanTakeover: boolean;
  /** Contact details. */
  contactDetails: boolean;
  /** Download contacts. */
  downloadContacts: boolean;
  /** Conversation history. */
  conversationHistory: boolean;
  /** Smart search. */
  smartSearch: boolean;

  // ── MARKETING ─────────────────────────────────────────────────────────────
  /** SMS campaign. */
  smsCampaign: boolean;
  /** WhatsApp campaign. */
  whatsappCampaign: boolean;

  // ── TEAM ──────────────────────────────────────────────────────────────────
  /** Roles & permissions. */
  rolesPermissions: boolean;
  /** Shared inbox. */
  sharedInbox: boolean;
  /** Team collaboration. */
  teamCollaboration: boolean;
  /** Conversation assignment. */
  conversationAssignment: boolean;
  /** Internal notes. */
  internalNotes: boolean;

  // ── SUPPORT ───────────────────────────────────────────────────────────────
  /** Email support. */
  emailSupport: boolean;
  /** Chat support. */
  chatSupport: boolean;
  /** Priority support. */
  prioritySupport: boolean;
  /** Dedicated account manager. */
  dedicatedManager: boolean;
  /** Service-level agreement. */
  sla: boolean;
};

/** A single entitlement key in the {@link PlanFeatures} matrix. */
export type FeatureKey = keyof PlanFeatures;

/**
 * Where an entitlement's value comes from. `code` is the plan_permissions
 * code; the feature is ON for a plan when its resolved value equals `on`
 * ("true" for boolean codes, "all" for the `enabled_channels` text code).
 * `always` marks entitlements that are not plan-gated at all.
 */
export type FeatureSource =
  | { code: string; on: "true" | "all" }
  | { always: true };

const flag = (code: string): FeatureSource => ({ code, on: "true" });
const channel: FeatureSource = { code: "enabled_channels", on: "all" };
const collaboration = flag("team_collaboration_enabled");

/**
 * Exhaustive entitlement → plan_permissions code map. Typed as a Record over
 * every {@link FeatureKey}, so adding a key without deciding where its value
 * comes from is a compile error. Several keys may share one code (the
 * collaboration bundle, the channel group).
 */
export const FEATURE_SOURCES: Record<FeatureKey, FeatureSource> = {
  // CORE
  aiVoice: flag("ai_voice_enabled"),
  aiCustomerService: flag("ai_customer_service_enabled"),
  aiCustomerReview: flag("ai_customer_review_enabled"),
  phoneSip: flag("phone_sip_enabled"),
  smartAlerts: flag("smart_alerts_enabled"),
  aiChatAssist: flag("ai_chat_assist_enabled"),
  sso: flag("sso_saml_enabled"),
  auditLogs: flag("audit_logs_enabled"),
  onPremise: flag("on_premise_deployment_enabled"),
  dataTokenization: flag("data_tokenization_enabled"),
  // CHANNELS — governed collectively by `enabled_channels` ("website" | "all").
  // Website chat itself is on every plan.
  websiteChat: { always: true },
  email: channel,
  sms: channel,
  whatsapp: channel,
  facebook: channel,
  instagram: channel,
  googleBusiness: channel,
  tiktok: channel,
  telegram: channel,
  line: channel,
  twitter: channel,
  apiIntegrations: flag("api_integrations_enabled"),
  webhooks: flag("webhooks_enabled"),
  // AI AUTOMATION
  autonomousReplies: flag("ai_response_enabled"),
  kbAutoLearning: flag("kb_auto_learning_enabled"),
  smartTagging: flag("smart_tagging_enabled"),
  imageResponses: flag("ai_image_responses_enabled"),
  ctaAutomation: flag("cta_automation_enabled"),
  aiTicketing: flag("ai_ticketing_enabled"),
  smartBooking: flag("smart_booking_enabled"),
  questionnaires: flag("questionnaires_enabled"),
  onlinePayments: flag("online_payments_enabled"),
  // ANALYTICS
  liveView: flag("live_view_enabled"),
  conversationReports: flag("conversation_reports_enabled"),
  inboxReports: flag("inbox_reports_enabled"),
  labelReports: flag("label_reports_enabled"),
  csatReports: flag("csat_reports_enabled"),
  messageFeedbackReports: flag("message_feedback_reports_enabled"),
  csatReviewNotes: flag("csat_review_notes_enabled"),
  downloadReports: flag("download_reports_enabled"),
  // CRM
  humanTakeover: flag("human_takeover_enabled"),
  contactDetails: flag("contact_details_enabled"),
  downloadContacts: flag("download_contacts_enabled"),
  conversationHistory: flag("conversation_history_enabled"),
  smartSearch: flag("smart_search_enabled"),
  // MARKETING
  smsCampaign: flag("sms_campaign_enabled"),
  whatsappCampaign: flag("whatsapp_campaign_enabled"),
  // TEAM — one code governs the whole collaboration bundle.
  rolesPermissions: flag("role_management_enabled"),
  sharedInbox: collaboration,
  teamCollaboration: collaboration,
  conversationAssignment: collaboration,
  internalNotes: collaboration,
  // SUPPORT
  emailSupport: flag("email_support_enabled"),
  chatSupport: flag("chat_support_enabled"),
  prioritySupport: flag("priority_support_enabled"),
  dedicatedManager: flag("dedicated_account_manager_enabled"),
  sla: flag("sla_enabled"),
};

/** Knowledge-base tab → the plan_permissions code that gates it. */
export const KNOWLEDGE_BASE_CODES: Record<
  Exclude<keyof KnowledgeBaseEntitlements, "text" | "files" | "links" | "faqs">,
  string
> = {
  aiAssist: "ai_chat_assist_enabled",
  cta: "cta_automation_enabled",
  image: "ai_image_responses_enabled",
  upsell: "upsell_offers_enabled",
};

/**
 * Knowledge-base tabs before a plan is known: the always-on tabs, with every
 * plan-gated tab locked. A UI placeholder only — never a plan's real values.
 */
export const BASE_KNOWLEDGE_BASE: KnowledgeBaseEntitlements = {
  text: true,
  files: true,
  links: true,
  faqs: true,
  aiAssist: false,
  cta: false,
  image: false,
  upsell: false,
};

/** Every entitlement set to one value (used for unresolved / unlocked states). */
export function featuresWith(value: boolean): PlanFeatures {
  const out = {} as PlanFeatures;
  for (const key of Object.keys(FEATURE_SOURCES) as FeatureKey[]) {
    out[key] = value;
  }
  return out;
}

/**
 * Standard plan tiers, lowest to highest. Used ONLY to order plans when
 * deriving the lowest plan that includes a feature for upgrade copy; it carries
 * no entitlement values.
 */
export const PLAN_ORDER = [
  "free",
  "starter",
  "growth",
  "scale",
  "enterprise",
] as const;

/** A known plan id in tier order. */
export type PlanId = (typeof PLAN_ORDER)[number];

/** Lowest plan that includes each feature, derived from the database. */
export type FeatureMinPlans = Partial<Record<FeatureKey, PlanId | null>>;

/** A plan's resolved features plus the upgrade path for the ones it lacks. */
export type PlanAccess = {
  features: PlanFeatures;
  minPlans: FeatureMinPlans;
};

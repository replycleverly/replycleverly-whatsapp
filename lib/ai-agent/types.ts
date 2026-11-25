import type {
  AgentBehaviourConfig,
  AgentRuntimeConfig,
  CustomerServiceConfig,
  DataCollectionConfig,
} from "@/lib/ai-setup/types";
import type { TicketFallbackReadiness } from "@/lib/customer-service/types";

export type AgentType = "text" | "voice" | "hybrid";

export type PreviewTheme = "light" | "dark";

export type VoiceGender = "all" | "male" | "female";

export type KnowledgeBaseTab =
  | "ai-assist"
  | "text"
  | "files"
  | "links"
  | "faqs"
  | "cta"
  | "image"
  | "offers";

export type DeploymentTab = "website" | "domains" | "social" | "telephony";

export type CustomFieldType =
  | "text"
  | "email"
  | "phone"
  | "number"
  | "date"
  | "select";

export type AiToneOption = {
  value: string;
  label: string;
  aiPrompt: string | null;
};

/**
 * A Google Gemini prebuilt voice (Live + TTS).
 *
 * `id` is the EXACT Gemini voice name passed to the API
 * (prebuiltVoiceConfig.voiceName), e.g. "Kore". `name` mirrors it for display,
 * `gender` groups the picker into Female / Male, and `description` is Google's
 * short characteristic for that voice.
 */
export type VoiceOption = {
  id: string;
  name: string;
  gender: "female" | "male";
  description: string;
};

export type FaqItem = {
  id: string;
  question: string;
  answer: string;
};

export type CustomFieldItem = {
  id: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
};

export type ChannelStatus = "connected" | "not_connected" | "coming_soon";

export type IntegrationChannel = {
  id: string;
  name: string;
  description: string;
  status: ChannelStatus;
  disabled?: boolean;
};

/**
 * Sentinel key for the synthetic "Others" industry option. It is NOT a
 * system_domains row — it is appended client-side so owners whose business
 * doesn't match a listed industry can type their own. When selected,
 * `customLabel` holds the owner's free-text industry description.
 */
export const OTHER_INDUSTRY_KEY = "other";
/** Display label for the synthetic "Others" industry option. */
export const OTHER_INDUSTRY_LABEL = "Others";
/** Max length of the owner-authored "Others" industry description. */
export const OTHER_INDUSTRY_MAX_LENGTH = 100;

export type BusinessIndustry = {
  key: string;
  displayName: string;
  /**
   * Free-text industry description. Present only when `key` is
   * OTHER_INDUSTRY_KEY (the "Others" option); undefined for catalog industries.
   */
  customLabel?: string;
};

/**
 * The industry name to surface to the AI (prompts, intent detection, review
 * replies). For the "Others" option the catalog display name is the useless
 * literal "Others", so the owner's free-text `customLabel` is used instead;
 * returns null when there is no meaningful label to show.
 */
export function resolveIndustryLabel(
  industry: BusinessIndustry | null | undefined,
): string | null {
  if (!industry) return null;
  if (industry.key === OTHER_INDUSTRY_KEY) {
    const custom = industry.customLabel?.trim();
    return custom ? custom : null;
  }
  return industry.displayName?.trim() || null;
}

export type AiAgentTeamData = {
  teamId: string;
  teamName: string;
  name: string;
  /** Persisted agent type (teams.ai_agent_type); null when never saved. */
  agentType: AgentType | null;
  description: string | null;
  website: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  businessIndustry: BusinessIndustry | null;
  fallbackResponse: string | null;
};

/**
 * Proprietary chat widget appearance config — persisted in
 * chatbot_scripts.appearance. The embeddable widget reads this via its widget
 * token (chatbot_scripts.widget_token).
 */
export type AiAgentWidgetConfig = {
  agentDisplayName: string;
  widgetHeaderName: string;
  widgetTagline: string;
  widgetColor: string;
  bubblePosition: "left" | "right" | "center";
  replyTime: "in_a_few_minutes" | "in_a_few_hours" | "in_a_day";
  avatarUrl: string | null;
  /**
   * Built-in icon used as the chat profile picture instead of an uploaded
   * image. Same preset keys as `launcherIcon` (e.g. "ti-robot"); "" falls back
   * to the agent's initials. An `avatarUrl` always wins over this.
   */
  avatarIcon: string;
  displayFilePicker: boolean;
  displayEmojiPicker: boolean;
  allowEndConversation: boolean;
  /** Show the like / dislike buttons under the AI's replies in the widget.
   *  Off by default — turning it on adds a control to a live widget. */
  messageFeedbackEnabled: boolean;
  welcomeMessage: string;
  /* ── Additive Appearance fields (from the mockup #biz-appearance) ── */
  /** Chat-screen greeting + starter questions toggle. */
  chatScreenEnabled: boolean;
  /** Greeting message shown at the top of the chat. */
  greetingMessage: string;
  /** Starter / suggested questions. */
  starterQuestions: string[];
  /** Auto welcome message banner toggle + content. */
  welcomeBannerEnabled: boolean;
  welcomeTitle: string;
  welcomeSubtitle: string;
  welcomeDelaySeconds: number;
  /** Notification sound on/off. */
  notificationSound: boolean;
  /** Branding & colours. */
  logoUrl: string | null;
  primaryColor: string;
  /**
   * Foreground color of the widget header bar (agent name, status line, the
   * call/close buttons). "" renders the default white — never derived from the
   * brand color, so a light header still gets readable text only on request.
   */
  headerTextColor: string;
  /**
   * Widget launcher button background. "" follows the primary color;
   * "transparent" drops the fill (e.g. to show a custom launcher icon image
   * on its own). Legacy field name — no longer tied to the header avatar.
   */
  iconBgColor: string;
  /** Widget launcher icon (foreground) color. "" renders the default white. */
  launcherIconColor: string;
  /** Font & display options. */
  fontFamily: string;
  /**
   * Background of the chat pane itself — the scrolling message area behind the
   * bubbles. "" = theme default.
   */
  chatBackgroundColor: string;
  /**
   * One colour for every card floating on that background: the AI → customer
   * message bubbles and the welcome banner. "" = theme default.
   */
  cardColor: string;
  /** Text colour inside those cards. "" = theme default. */
  cardTextColor: string;
  /** Widget theme: light only / dark only / auto. */
  theme: "light" | "dark" | "auto";
  /** Widget launcher icon shape + icon. */
  launcherShape: "round" | "square" | "wide";
  launcherIcon: string;
  /** Custom launcher icon image; when set it wins over the `launcherIcon` preset. */
  launcherIconUrl: string | null;
  /** Powered-by (white label) footer. */
  poweredByEnabled: boolean;
  poweredByName: string;
  poweredByLogoUrl: string | null;
  disclaimer: string;
};

export type AiAgentConfigData = {
  widget: AiAgentWidgetConfig;
  runtime: AgentRuntimeConfig;
  behaviour: AgentBehaviourConfig;
  dataCollection: DataCollectionConfig;
  /** Post-chat CSAT, edited in the Data Collection step. Stored where it always
   *  was — teams.customer_service_config.csat — so the chat worker is unaffected. */
  csat: CustomerServiceConfig["csat"];
  /** After-chat follow-up ladder (nudge → end session), edited in the same card
   *  and stored alongside it in teams.customer_service_config.followUp. */
  followUp: CustomerServiceConfig["followUp"];
  widgetToken: string | null;
  /** chatbot_scripts.id — the widget embed row id, used to build the test-page URL. */
  widgetId: string | null;
  /** chatbot_scripts.is_active — the tenant's web-widget enable switch. */
  widgetActive: boolean;
  /** chatbot_scripts.admin_blocked — platform-admin block (tenant can't clear). */
  widgetAdminBlocked: boolean;
  /** chatbot_scripts.allowed_domains — sites allowed to load the widget. Empty
   *  = no restriction. */
  allowedDomains: string[];
  /** Whether the "Create a ticket" fallback would actually alert anyone —
   *  read from Customer Service → Triggers & Alerts + the business's SMTP. */
  ticketFallback: TicketFallbackReadiness;
};

export type AiAgentConfigError = {
  message: string;
  denied?: boolean;
};

export type AiAgentIndustriesData = {
  industries: BusinessIndustry[];
};

export type AiAgentTeamError = {
  message: string;
  denied?: boolean;
};

export type AiAgentIndustriesError = {
  message: string;
};

export type AiAgentTonesData = {
  tones: AiToneOption[];
};

export type AiAgentTonesError = {
  message: string;
};

export type AiAgentSaveResult =
  | { success: string; error?: never; denied?: never }
  | { error: string; success?: never; denied?: boolean };

/** Result of creating a team's web widget: the embed token + the row id. */
export type AiAgentCreateWidgetResult =
  | { widgetToken: string; widgetId: string; error?: never; denied?: never }
  | { error: string; widgetToken?: never; widgetId?: never; denied?: boolean };

export type WizardStep = {
  id: number;
  label: string;
};

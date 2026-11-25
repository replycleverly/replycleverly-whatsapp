import type { IntegrationChannel, WizardStep } from "./types";

export const AI_AGENT_PERMISSIONS = {
  EDIT: "ai_setup.manage",
} as const;

export type AiAgentPermissionSlug =
  (typeof AI_AGENT_PERMISSIONS)[keyof typeof AI_AGENT_PERMISSIONS];

export const WIZARD_STEPS: WizardStep[] = [
  { id: 1, label: "AI Agent" },
  { id: 2, label: "Website Appearance" },
  { id: 3, label: "Data Collection" },
  { id: 4, label: "Knowledge Base" },
  { id: 5, label: "Deployment" },
];

/**
 * Launcher button fill used whenever `iconBgColor` is blank. The launcher is
 * deliberately NOT tied to the header/brand color (`primaryColor`) — a blank
 * field means "the ReplyCleverly blue", never "follow the header". Mirrored as
 * DEFAULT_LAUNCHER_BG in widget/src/script.js, which paints the live launcher —
 * keep the two in sync.
 */
export const DEFAULT_LAUNCHER_BG_COLOR = "#0242d8";

/**
 * Built-in icon presets, offered both for the widget launcher button
 * (`launcherIcon`) and as a stand-in for an uploaded chat avatar
 * (`avatarIcon`). The keys are Tabler class names in the dashboard; the widget
 * maps them to Material symbols in LAUNCHER_ICON_SYMBOLS
 * (public/widget/frame.html) — keep the two lists in sync.
 */
export const WIDGET_ICON_PRESETS = [
  { key: "ti-robot", label: "Bot" },
  { key: "ti-headset", label: "Support" },
  { key: "ti-sparkles", label: "Star" },
  { key: "ti-message-circle-2", label: "Chat" },
] as const;

/**
 * One deployment channel surfaced in the Deployment step. The list is now
 * data-driven — the chat channels come from `integration_providers`
 * (category 'chat') via getAiAgentDeploymentChannels, so it stays identical to
 * the Settings → Integrations "Chat Channels" section; the Website card is
 * prepended by the wizard. Each channel has an AI on/off toggle (persisted in
 * AgentRuntimeConfig.deploymentChannels, keyed by `id`). `connected` reflects a
 * live channel_connections row; a not-connected channel's toggle is disabled
 * and a "Connect in Settings" hint is shown.
 */
export type DeploymentChannel = {
  /** channel_connections.channel key (also the AI-toggle map key). */
  id: string;
  name: string;
  description: string;
  connected: boolean;
  /**
   * integration_providers.availability. Only `available` channels can have the
   * AI switched on; `coming_soon` / `unavailable` mirror the disabled card on
   * Settings → Integrations.
   */
  availability: DeploymentChannelAvailability;
  /**
   * integration_providers.supports_comments: the channel has public comments the
   * AI can answer, so its card gets an "AI replies to comments" toggle.
   */
  supportsComments: boolean;
};

export type DeploymentChannelAvailability =
  | "available"
  | "unavailable"
  | "coming_soon";

/**
 * Why a channel's AI toggle is locked, or null when it is not. One string for
 * the tooltip and the server rejection, so a direct call gets the same answer.
 */
export function deploymentChannelBlockReason(
  name: string,
  availability: DeploymentChannelAvailability,
): string | null {
  if (availability === "coming_soon") {
    return `${name} is coming soon, so the AI can't be switched on for it yet.`;
  }
  if (availability === "unavailable") {
    return `${name} has no official API yet, so the AI can't be switched on for it.`;
  }
  return null;
}

/**
 * Comments are replied to by a person only, for now: the AI toggle is locked off
 * on every channel, in the UI and on the server. Flip this to false to let a
 * business switch "AI replies to comments" on (the chat worker already honours
 * the stored toggle).
 */
export const COMMENT_AI_PAUSED = true;

/** The reason shown on the locked toggle and returned by the server. */
export const COMMENT_AI_PAUSED_REASON =
  "Manual replies only for now. Comments are answered by your team, not the AI.";

/**
 * Why a channel's "AI replies to comments" toggle is locked, or null. One string
 * for the tooltip and the server rejection, like deploymentChannelBlockReason.
 */
export function commentAiBlockReason(
  channel: Pick<
    DeploymentChannel,
    "name" | "connected" | "availability" | "supportsComments"
  >,
): string | null {
  if (!channel.supportsComments) {
    return `${channel.name} comments can't be answered by the AI.`;
  }
  if (COMMENT_AI_PAUSED) return COMMENT_AI_PAUSED_REASON;
  const unavailable = deploymentChannelBlockReason(
    channel.name,
    channel.availability,
  );
  if (unavailable) return unavailable;
  if (!channel.connected) return "Connect this channel first";
  return null;
}

/** Per-channel icon/branding, keyed by channel id — the catalog carries none. */
type ChannelVisual = { icon: string; iconColor: string; iconBg: string };

export const DEPLOYMENT_CHANNEL_VISUALS: Record<string, ChannelVisual> = {
  website: {
    icon: "ti-device-desktop",
    iconColor: "var(--accent)",
    iconBg: "var(--accent-soft)",
  },
  whatsapp: { icon: "ti-brand-whatsapp", iconColor: "#25D366", iconBg: "#1A4730" },
  instagram: {
    icon: "ti-brand-instagram",
    iconColor: "#fff",
    iconBg: "linear-gradient(135deg,#833AB4,#FD1D1D,#FCB045)",
  },
  facebook: { icon: "ti-brand-facebook", iconColor: "#1877F2", iconBg: "#1A2340" },
  telegram: { icon: "ti-brand-telegram", iconColor: "#2AABEE", iconBg: "#1A3A4A" },
  line: { icon: "ti-message-circle", iconColor: "#fff", iconBg: "#00B900" },
  twitter: { icon: "ti-brand-x", iconColor: "#fff", iconBg: "#000" },
  tiktok: { icon: "ti-brand-tiktok", iconColor: "#fff", iconBg: "#000" },
  threads: { icon: "ti-brand-threads", iconColor: "#fff", iconBg: "#000" },
  youtube: { icon: "ti-brand-youtube", iconColor: "#fff", iconBg: "#FF0000" },
  linkedin: { icon: "ti-brand-linkedin", iconColor: "#0A66C2", iconBg: "#10243A" },
  sms: {
    icon: "ti-device-mobile-message",
    iconColor: "#4ADE80",
    iconBg: "#1A3A20",
  },
};

/** Fallback branding for a channel key with no explicit visual. */
export const DEFAULT_DEPLOYMENT_CHANNEL_VISUAL: ChannelVisual = {
  icon: "ti-plug-connected",
  iconColor: "var(--text-muted)",
  iconBg: "var(--bg-input)",
};

/**
 * The Website chat widget — a fixed leading card (not a chat-catalog provider).
 * It is the widget the embed snippet on this same page installs, so it is
 * always present and always "connected".
 */
export const WEBSITE_DEPLOYMENT_CHANNEL: DeploymentChannel = {
  id: "website",
  name: "Website Chat",
  description: "Embed the chat widget on your website.",
  connected: true,
  availability: "available",
  supportsComments: false,
};

/** Placeholder card count for the Deployment step's loading skeleton. */
export const DEPLOYMENT_SKELETON_CARD_COUNT = 9;

export const CUSTOM_FIELD_TYPES = [
  { value: "text", label: "Text" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date" },
  { value: "select", label: "Select" },
] as const;

export const VOICE_PAGE_SIZE = 8;

export const DEPLOY_SNIPPET =
  '<script src="https://cdn.replycleverly.xyz/widget.js" data-team-id="YOUR_TEAM_ID" async></script>';

export const INTEGRATION_CHANNELS: IntegrationChannel[] = [
  {
    id: "website",
    name: "Website Chat Widget",
    description: "Embed a chat widget on your website.",
    status: "connected",
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    description: "Connect WhatsApp Business messaging.",
    status: "not_connected",
  },
  {
    id: "instagram",
    name: "Instagram",
    description: "Respond to Instagram DMs automatically.",
    status: "not_connected",
  },
  {
    id: "facebook",
    name: "Facebook Messenger",
    description: "Handle Messenger conversations.",
    status: "coming_soon",
    disabled: true,
  },
  {
    id: "email",
    name: "Email",
    description: "AI-powered email responses.",
    status: "not_connected",
  },
  {
    id: "telegram",
    name: "Telegram",
    description: "Connect your Telegram bot.",
    status: "coming_soon",
    disabled: true,
  },
  {
    id: "sms",
    name: "SMS",
    description: "Send and receive SMS messages.",
    status: "not_connected",
  },
  {
    id: "voice",
    name: "Voice",
    description: "Enable voice call handling.",
    status: "not_connected",
  },
];

export const SOCIAL_INTEGRATIONS: IntegrationChannel[] = [
  {
    id: "whatsapp",
    name: "WhatsApp Business",
    description: "Connect via Meta Business Suite.",
    status: "not_connected",
  },
  {
    id: "instagram",
    name: "Instagram",
    description: "Link your Instagram business account.",
    status: "not_connected",
  },
  {
    id: "facebook",
    name: "Facebook Page",
    description: "Connect your Facebook page.",
    status: "coming_soon",
    disabled: true,
  },
];

export const TELEPHONY_INTEGRATIONS: IntegrationChannel[] = [
  {
    id: "twilio",
    name: "Twilio",
    description: "Voice and SMS via Twilio.",
    status: "not_connected",
  },
  {
    id: "vonage",
    name: "Vonage",
    description: "Enterprise telephony integration.",
    status: "coming_soon",
    disabled: true,
  },
];

/**
 * Channel types plus the per-channel spec shapes they describe. `key` is the
 * channel_connections.channel value (also the chat worker's
 * /channels/<provider> webhook segment); `fields` are the credential keys the
 * provider's sendReply reads from Vault
 * (workers/rc-widget-websocket/utils/channel-providers.ts).
 *
 * NOT the integrations catalog. Settings → Integrations and the channel
 * connection actions read `integration_providers` exclusively
 * (lib/integrations/catalog.ts) — nothing here is consulted as a fallback.
 * CHAT_CHANNEL_SPECS below survives only as the channel key/name list behind
 * agent-group routing (lib/agent-groups/channels.ts), so a channel added to
 * the catalog table must still be added there to appear as routing criteria.
 *
 * Client-safe: no secrets, no server imports.
 *
 * `telegram_business` is the Telegram path: the business links our shared bot
 * to its own Telegram account through Telegram Business (deep link + Telegram's
 * Chatbots settings), with a "use your own bot" fallback that reads `fields`
 * (just the BotFather token). See lib/channels/telegram/ and
 * supabase/migrations/20261005000000_telegram_business.sql.
 *
 * `getgabs` is the WhatsApp onboarding path: the business is linked to a
 * GetGabs account server-side and completes Meta's WABA signup inside an
 * embedded iframe. Unlike `dualhook`/`nango` it mints no channel_connections
 * row and no Vault token for the chat worker — GetGabs holds the WABA. See
 * lib/channels/GETGABS-ONBOARDING.md.
 *
 * `getgabs_self_serve` is the customer-driven GetGabs path: the business signs
 * up, completes Meta's WhatsApp signup in a new tab, and we store the account's
 * API key in Vault as an ordinary `channel_connections` row (provider
 * 'getgabs') and register the webhook — see lib/channels/getgabs/self-serve.ts.
 *
 * Meta channels connected by hand (WhatsApp always, Instagram/Facebook when the
 * OAuth path isn't used) run on the TENANT's own Meta app, so `appSecret` and
 * `verifyToken` are required: the chat worker verifies each inbound webhook
 * against that connection's own credentials and rejects the delivery when they
 * are missing — no platform-level secret can stand in for them.
 * See workers/rc-widget-websocket/routes/channel-webhook.ts.
 */

export type ChannelCredentialField = {
  /** Key inside the credentials JSON stored in Vault. */
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
  /** Render as a password input and mask in UI. */
  secret?: boolean;
};

/**
 * How a channel's connection is established. Sourced from
 * integration_providers.auth_mode / .auth_config — NOT hardcoded per channel.
 * The values carried by CHAT_CHANNEL_SPECS below are inert leftovers; no code
 * path reads them.
 *
 * `buttonLabel` — the OAuth CTA; `targetNoun` — what the post-OAuth picker is
 * choosing (a Facebook Page, an Instagram account). Both are client-safe. The
 * Nango integration key lives in auth_config.providerConfigKey and is resolved
 * server-side (lib/channels/nango.ts) — it is never sent to the client.
 */
export const CHANNEL_AUTH_MODES = [
  "manual",
  "nango",
  "dualhook",
  "getgabs",
  "getgabs_self_serve",
  "meta_embedded",
  "telegram_business",
  "contact_support",
] as const;

export type ChannelAuthMode = (typeof CHANNEL_AUTH_MODES)[number];

export function isChannelAuthMode(value: unknown): value is ChannelAuthMode {
  return (
    typeof value === "string" &&
    (CHANNEL_AUTH_MODES as readonly string[]).includes(value)
  );
}

export type ChannelAuthSpec = {
  mode: ChannelAuthMode;
  /** OAuth CTA copy. Only meaningful when mode is a hosted-OAuth mechanism. */
  buttonLabel: string;
  /** What the post-OAuth picker selects, e.g. "Facebook Page". */
  targetNoun: string;
};

/** Fallback used when a provider row carries no auth_mode of its own. */
export const DEFAULT_CHANNEL_AUTH: ChannelAuthSpec = {
  mode: "manual",
  buttonLabel: "",
  targetNoun: "",
};

/** True when the mode drives the Nango-hosted OAuth dialog. */
export function isOAuthAuthMode(mode: ChannelAuthMode): boolean {
  return mode === "nango";
}

/**
 * Plain-language "how to get these credentials" note shown above the manual
 * connect form. Authored in integration_providers.connect_spec.setupGuide so
 * the copy can change without a deploy.
 */
export type ChannelSetupGuide = {
  title: string;
  steps: string[];
};

export type ChatChannelSpec = {
  /** channel_connections.channel value / webhook route segment. */
  key: string;
  name: string;
  /** What the provider-side account id is called for this channel. */
  externalIdLabel: string;
  externalIdPlaceholder: string;
  /** Help text shown in the connect dialog. */
  externalIdHint: string;
  fields: ChannelCredentialField[];
  /** Optional onboarding note for the manual form; see ChannelSetupGuide. */
  setupGuide?: ChannelSetupGuide;
  /**
   * How this channel connects. Populated from integration_providers
   * (auth_mode / auth_config). Always client-safe — no provider keys.
   */
  auth: ChannelAuthSpec;
};

export const CHAT_CHANNEL_SPECS: Record<string, ChatChannelSpec> = {
  whatsapp: {
    key: "whatsapp",
    name: "WhatsApp",
    externalIdLabel: "Phone number ID",
    externalIdPlaceholder: "e.g. 106540352242922",
    externalIdHint:
      "The WhatsApp Cloud API phone-number ID inbound webhooks are addressed to.",
    fields: [
      {
        key: "accessToken",
        label: "Access token",
        placeholder: "Meta system-user access token",
        required: true,
        secret: true,
      },
      {
        key: "graphVersion",
        label: "Graph API version (optional)",
        placeholder: "v21.0",
        required: false,
      },
      {
        key: "appSecret",
        label: "App secret",
        placeholder: "Your Meta app's App Secret — verifies webhook signatures",
        required: true,
        secret: true,
      },
      {
        key: "verifyToken",
        label: "Webhook verify token",
        placeholder: "Same token you enter in Meta webhook setup",
        required: true,
        secret: true,
      },
    ],
    auth: { mode: "contact_support", buttonLabel: "", targetNoun: "" },
  },
  instagram: {
    key: "instagram",
    name: "Instagram",
    externalIdLabel: "Instagram account / page ID",
    externalIdPlaceholder: "e.g. 17841400000000000",
    externalIdHint:
      "The IG professional account (or linked page) ID that receives DMs.",
    fields: [
      {
        key: "pageAccessToken",
        label: "Page access token",
        placeholder: "Meta page access token",
        required: true,
        secret: true,
      },
      {
        key: "appSecret",
        label: "App secret",
        placeholder: "Your Meta app's App Secret — verifies webhook signatures",
        required: true,
        secret: true,
      },
      {
        key: "verifyToken",
        label: "Webhook verify token",
        placeholder: "Same token you enter in Meta webhook setup",
        required: true,
        secret: true,
      },
    ],
    auth: {
      mode: "nango",
      buttonLabel: "Connect with Instagram",
      targetNoun: "Instagram account",
    },
  },
  facebook: {
    key: "facebook",
    name: "Facebook Messenger",
    externalIdLabel: "Facebook Page ID",
    externalIdPlaceholder: "e.g. 104297561234567",
    externalIdHint: "The page whose Messenger conversations route here.",
    fields: [
      {
        key: "pageAccessToken",
        label: "Page access token",
        placeholder: "Meta page access token",
        required: true,
        secret: true,
      },
      {
        key: "appSecret",
        label: "App secret",
        placeholder: "Your Meta app's App Secret — verifies webhook signatures",
        required: true,
        secret: true,
      },
      {
        key: "verifyToken",
        label: "Webhook verify token",
        placeholder: "Same token you enter in Meta webhook setup",
        required: true,
        secret: true,
      },
    ],
    auth: {
      mode: "nango",
      buttonLabel: "Connect with Facebook",
      targetNoun: "Facebook Page",
    },
  },
  telegram: {
    key: "telegram",
    name: "Telegram",
    externalIdLabel: "Bot ID",
    externalIdPlaceholder: "e.g. 7123456789",
    externalIdHint:
      "The numeric bot id (the part of the bot token before the colon).",
    fields: [
      {
        key: "botToken",
        label: "Bot token",
        placeholder: "123456:ABC-DEF…",
        required: true,
        secret: true,
      },
      {
        key: "webhookSecret",
        label: "Webhook secret token (recommended)",
        placeholder: "The secret_token you set via setWebhook",
        required: false,
        secret: true,
      },
    ],
    auth: DEFAULT_CHANNEL_AUTH,
  },
  line: {
    key: "line",
    name: "LINE",
    externalIdLabel: "Channel ID",
    externalIdPlaceholder: "e.g. 1656008923",
    externalIdHint: "The LINE Official Account channel ID.",
    fields: [
      {
        key: "channelAccessToken",
        label: "Channel access token",
        placeholder: "Long-lived channel access token",
        required: true,
        secret: true,
      },
      {
        key: "channelSecret",
        label: "Channel secret (recommended)",
        placeholder: "Verifies X-Line-Signature on inbound webhooks",
        required: false,
        secret: true,
      },
    ],
    auth: DEFAULT_CHANNEL_AUTH,
  },
  twitter: {
    key: "twitter",
    name: "Twitter / X",
    externalIdLabel: "Account ID",
    externalIdPlaceholder: "e.g. 2244994945",
    externalIdHint: "The numeric X account id that receives DMs.",
    fields: [
      {
        key: "bearerToken",
        label: "Bearer token",
        placeholder: "OAuth2 token with dm.write scope",
        required: true,
        secret: true,
      },
      {
        key: "apiSecret",
        label: "API / consumer secret (recommended)",
        placeholder: "Signs Account Activity webhooks (CRC + payloads)",
        required: false,
        secret: true,
      },
    ],
    auth: DEFAULT_CHANNEL_AUTH,
  },
  linkedin: {
    key: "linkedin",
    name: "LinkedIn",
    externalIdLabel: "Organization URN / ID",
    externalIdPlaceholder: "e.g. urn:li:organization:12345678",
    externalIdHint:
      "The LinkedIn organization (or member) URN whose messages route here.",
    fields: [
      {
        key: "accessToken",
        label: "Access token",
        placeholder: "LinkedIn OAuth access token",
        required: true,
        secret: true,
      },
    ],
    auth: {
      mode: "nango",
      buttonLabel: "Connect with LinkedIn",
      targetNoun: "LinkedIn account",
    },
  },
  sms: {
    key: "sms",
    name: "SMS (Twilio)",
    externalIdLabel: "Twilio phone number",
    externalIdPlaceholder: "+15551234567",
    externalIdHint:
      "The E.164 number customers text — Twilio's \"To\" on inbound webhooks.",
    fields: [
      {
        key: "accountSid",
        label: "Account SID",
        placeholder: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        required: true,
      },
      {
        key: "authToken",
        label: "Auth token",
        placeholder: "Twilio auth token",
        required: true,
        secret: true,
      },
      {
        key: "messagingServiceSid",
        label: "Messaging service SID (optional)",
        placeholder: "MGxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        required: false,
      },
    ],
    auth: DEFAULT_CHANNEL_AUTH,
  },
};

export function getChatChannelSpec(channel: string): ChatChannelSpec | null {
  return CHAT_CHANNEL_SPECS[channel] ?? null;
}


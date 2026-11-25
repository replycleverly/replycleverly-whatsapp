import "server-only";

/**
 * GetGabs Platform Integration configuration + guards. GetGabs is a WhatsApp
 * Business API Meta partner; a partner platform (us) links a customer to a
 * GetGabs account server-to-server, then embeds GetGabs pages in an iframe so
 * the customer completes Meta's WABA onboarding there.
 *
 * Unlike Dualhook/Nango, GetGabs is NOT a token broker for our own chat worker:
 * the WABA lives on GetGabs' side and nothing here writes a Cloud API token to
 * Vault for workers/rc-widget-websocket to read. What we store per team is the
 * customer's 64-char `platformToken` — an admin-equivalent credential that must
 * never reach a browser (lib/channels/getgabs/account.ts keeps it in Vault).
 *
 * Env:
 *   GETGABS_API_BASE       REST + iframe origin, e.g. https://app.getgabs.com (defaulted).
 *   GETGABS_PARTNER_SLUG   Our partner slug in the signup URL path. Case-sensitive;
 *                          'ReplyCleverly' unless GetGabs says otherwise.
 *   GETGABS_KEY            The 30-char X-Signup-Getgabs partner signup secret.
 *                          Its first 6 chars are the partner's x_signup_prefix
 *                          in GetGabs' own partner record ("t8TMHO" for us) —
 *                          a quick way to confirm the right value is in place.
 *   GETGABS_TOKEN          The 100-char partner bearer token.
 *
 * Whether the flow is offered is `integration_providers.auth_mode` in the
 * database; the server actions still guard on these credentials.
 *
 * See GETGABS-API-REFERENCE.md for the endpoint-by-endpoint transcription.
 */

const DEFAULT_BASE = "https://app.getgabs.com";
const DEFAULT_PARTNER_SLUG = "ReplyCleverly";

export function getgabsApiBase(): string {
  return (process.env.GETGABS_API_BASE || DEFAULT_BASE).replace(/\/$/, "");
}

/**
 * Path segment of the signup/merge URLs. GetGabs matches it exactly — a
 * lowercased slug 404s — so it is never normalised here.
 */
export function getgabsPartnerSlug(): string {
  return process.env.GETGABS_PARTNER_SLUG?.trim() || DEFAULT_PARTNER_SLUG;
}

export function getgabsSignupSecret(): string | null {
  return process.env.GETGABS_KEY?.trim() || null;
}

export function getgabsPartnerToken(): string | null {
  return process.env.GETGABS_TOKEN?.trim() || null;
}

/** True when the backend holds both partner credentials the signup APIs need. */
export function isGetgabsConfigured(): boolean {
  return Boolean(getgabsSignupSecret() && getgabsPartnerToken());
}

/**
 * The embeddable GetGabs pages, keyed by the value the frame route accepts as
 * `?page=`. Allow-listed rather than free-form: the route appends a session
 * token to whatever it builds, so an attacker-supplied path would be a way to
 * post a live credential wherever they liked.
 */
export const GETGABS_FRAME_PAGES = {
  onboarding: {
    label: "WhatsApp onboarding",
    path: "/partners/accountSetup/onboarding",
  },
  chat: { label: "Chat", path: "/partners/managechat/chat/index" },
  templates: {
    label: "Template designer",
    path: "/partners/template/designtemplate",
  },
  automation: {
    label: "Automation",
    path: "/partners/automation/autoreply/index",
  },
  broadcast: { label: "Broadcast", path: "/partners/broadcast/index" },
  settings: { label: "Settings", path: "/partners/settings/userlist" },
} as const;

export type GetgabsFramePage = keyof typeof GETGABS_FRAME_PAGES;

export function isGetgabsFramePage(value: unknown): value is GetgabsFramePage {
  return typeof value === "string" && value in GETGABS_FRAME_PAGES;
}

/**
 * Re-exported for server callers. The constant itself lives in ./frame-attrs so
 * the browser component can import it without pulling in this server-only file.
 */
export { GETGABS_FRAME_ALLOW } from "./frame-attrs";

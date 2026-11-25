import type { ChannelAuthMode } from "./catalog";

/**
 * The onboarding mode a team's existing channel_connections row was set up
 * with, in the same vocabulary as integration_providers.auth_mode.
 *
 * The catalog's auth_mode is an app-level setting for NEW onboarding; flipping
 * it must not change how a connected team is managed. So once a row exists,
 * the connect dialog and Disconnect follow this, and only a team with no row
 * falls back to the catalog (`resolveConnectionMode(...) ?? spec.auth.mode`).
 *
 * Derived from two columns that answer different questions:
 *   auth_provider — how the credentials were obtained / who manages the token
 *                   (manual, nango, dualhook, meta_embedded, telegram_business).
 *   provider      — WhatsApp only: the transport (meta_cloud, getgabs,
 *                   rc_whatsapp). A GetGabs row and a hand-pasted Meta row are
 *                   both auth_provider 'manual'; provider tells them apart.
 *
 * Returns null for an auth_provider this build doesn't know, so the caller
 * falls back to the catalog instead of guessing.
 *
 * Client-safe: no server imports.
 */
export function resolveConnectionMode(
  channel: string,
  row: { authProvider: string; provider: string | null },
): ChannelAuthMode | null {
  switch (row.authProvider) {
    case "nango":
      return "nango";
    case "dualhook":
      return "dualhook";
    case "telegram_business":
      return "telegram_business";
    case "meta_embedded":
      return "meta_embedded";
    case "manual":
      if (channel === "whatsapp") {
        // GetGabs rows are the customer's own to manage; any other WhatsApp
        // transport (the tenant's own Meta app) is managed by our team — the
        // server refuses customer changes to it (lib/channels/actions.ts).
        return row.provider === "getgabs"
          ? "getgabs_self_serve"
          : "contact_support";
      }
      // Telegram's dialog covers both a Business link and a pasted own bot.
      return channel === "telegram" ? "telegram_business" : "manual";
    default:
      return null;
  }
}

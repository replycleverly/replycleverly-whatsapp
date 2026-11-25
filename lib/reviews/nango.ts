import "server-only";

import {
  createNangoConnectSession,
  deleteNangoConnection,
  getNangoConnectionToken,
  isNangoConfigured,
} from "@/lib/channels/nango";

/**
 * Google Business Profile reviews connect through Nango's "Auth only"
 * integration, exactly like the Meta chat channels: Nango owns the OAuth
 * handshake and refreshes the access token on every read, so the dashboard
 * never stores a Google refresh token. The per-team Nango connection id lives
 * in `review_sources.config` (it is not a secret); the access token is fetched
 * fresh from Nango at sync / reply time.
 *
 * Setup: create an integration in the Nango dashboard for Google Business
 * Profile (OAuth, scope `https://www.googleapis.com/auth/business.manage`,
 * offline access) and set NANGO_PROVIDER_CONFIG_GOOGLE_REVIEWS to its
 * integration key. Defaults to "google-business-reviews".
 */

const DEFAULT_GOOGLE_PROVIDER_CONFIG_KEY = "google-business-reviews";

/** The Nango integration key for the Google Business Profile reviews app. */
export function googleReviewsProviderConfigKey(): string {
  return (
    process.env.NANGO_PROVIDER_CONFIG_GOOGLE_REVIEWS?.trim() ||
    DEFAULT_GOOGLE_PROVIDER_CONFIG_KEY
  );
}

export {
  createNangoConnectSession,
  deleteNangoConnection,
  getNangoConnectionToken,
  isNangoConfigured,
};

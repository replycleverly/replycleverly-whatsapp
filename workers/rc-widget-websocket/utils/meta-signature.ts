import { verifyHmacSha256Hex } from './hmac';

/**
 * Meta webhook payload signature verification.
 *
 * Meta signs every webhook POST with `X-Hub-Signature-256`: `sha256=` followed
 * by the hex HMAC-SHA256 of the RAW request body, keyed with the Meta App
 * Secret of the app that delivered it (each team connects their own app; see
 * routes/channel-webhook.ts for how the secret is resolved per connection).
 * https://developers.facebook.com/docs/graph-api/webhooks/getting-started#validate-payloads
 */

const SIGNATURE_PREFIX = 'sha256=';

/** Verify an X-Hub-Signature-256 header against the raw request body. */
export async function verifyMetaSignature(appSecret: string, rawBody: string, signatureHeader: string | null): Promise<boolean> {
	if (!signatureHeader || !signatureHeader.startsWith(SIGNATURE_PREFIX)) return false;
	return verifyHmacSha256Hex(appSecret, rawBody, signatureHeader.slice(SIGNATURE_PREFIX.length));
}

/** Shared HMAC verification helpers (WebCrypto, constant-time). */

export function hexToBytes(hex: string): Uint8Array | null {
	if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i++) {
		bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return bytes;
}

/** Decode a standard base64 string to bytes, or null when malformed. */
export function base64ToBytes(b64: string): Uint8Array | null {
	try {
		const binary = atob(b64.trim());
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		return bytes;
	} catch {
		return null;
	}
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
	return btoa(binary);
}

type HmacHash = 'SHA-1' | 'SHA-256';

/** Digest byte length per hash — used to reject malformed signatures early. */
const DIGEST_BYTES: Record<HmacHash, number> = { 'SHA-1': 20, 'SHA-256': 32 };

async function importVerifyKey(secret: string, hash: HmacHash, usage: 'sign' | 'verify'): Promise<CryptoKey> {
	const encoder = new TextEncoder();
	return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash }, false, [usage]);
}

async function verifyHmac(secret: string, message: string, signature: Uint8Array, hash: HmacHash): Promise<boolean> {
	if (signature.length !== DIGEST_BYTES[hash]) return false;
	const encoder = new TextEncoder();
	const key = await importVerifyKey(secret, hash, 'verify');
	return crypto.subtle.verify('HMAC', key, signature as unknown as ArrayBuffer, encoder.encode(message) as unknown as ArrayBuffer);
}

/**
 * Verify a hex-encoded HMAC-SHA256 signature over a message. Uses
 * crypto.subtle.verify, which is constant-time — never compare the hex
 * strings directly.
 */
export async function verifyHmacSha256Hex(secret: string, message: string, signatureHex: string): Promise<boolean> {
	const signature = hexToBytes(signatureHex.trim());
	if (!signature) return false;
	return verifyHmac(secret, message, signature, 'SHA-256');
}

/** Verify a base64-encoded HMAC-SHA256 signature (LINE, Twitter Account Activity). */
export async function verifyHmacSha256Base64(secret: string, message: string, signatureB64: string): Promise<boolean> {
	const signature = base64ToBytes(signatureB64);
	if (!signature) return false;
	return verifyHmac(secret, message, signature, 'SHA-256');
}

/** Verify a base64-encoded HMAC-SHA1 signature (Twilio X-Twilio-Signature). */
export async function verifyHmacSha1Base64(secret: string, message: string, signatureB64: string): Promise<boolean> {
	const signature = base64ToBytes(signatureB64);
	if (!signature) return false;
	return verifyHmac(secret, message, signature, 'SHA-1');
}

/** Compute a base64 HMAC-SHA256 (e.g. Twitter CRC response_token). */
export async function hmacSha256Base64(secret: string, message: string): Promise<string> {
	const encoder = new TextEncoder();
	const key = await importVerifyKey(secret, 'SHA-256', 'sign');
	const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(message) as unknown as ArrayBuffer);
	return bytesToBase64(new Uint8Array(digest));
}

/**
 * Constant-time string comparison for shared-secret tokens (Telegram
 * secret_token, generic email webhook secret). Length is allowed to leak;
 * the byte content is compared without early exit.
 */
export function timingSafeEqual(a: string, b: string): boolean {
	const encoder = new TextEncoder();
	const ab = encoder.encode(a);
	const bb = encoder.encode(b);
	if (ab.length !== bb.length) return false;
	let diff = 0;
	for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
	return diff === 0;
}

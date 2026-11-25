/**
 * Field rules for the WhatsApp onboarding forms, shared by the browser and the
 * server actions.
 *
 * Client-safe on purpose (no `server-only`): the connect panel imports these to
 * show inline errors before a round trip, and lib/channels/getgabs/actions.ts
 * imports the SAME functions so the two cannot drift into a form that submits
 * happily and a server that rejects — or worse, the reverse.
 *
 * Each returns an error string for the customer, or null when the value passes.
 * Callers trim/normalise nothing: these take the raw field value and do it
 * themselves, so a stray space is never the difference between the two layers.
 */

export const GETGABS_NAME_MAX = 120;
export const GETGABS_EMAIL_MAX = 200;

/**
 * Deliberately permissive: one @, something either side, a dot in the domain,
 * no whitespace. Anything stricter starts rejecting addresses that are legal
 * and deliverable, and the verification email is the real check anyway — an
 * address that does not receive it never gets a session.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** GetGabs' platformToken is documented as 64 chars; accept the shape only. */
const PLATFORM_TOKEN_RE = /^[A-Za-z0-9]{32,128}$/;

/** E.164 caps the country code + national number at 15 digits together. */
const E164_MAX_DIGITS = 15;

export function digitsOnly(value: string): string {
  return value.replace(/\D+/g, "");
}

export function validateBusinessName(value: string): string | null {
  const name = value.trim();
  if (!name) return "Enter the business name.";
  if (name.length < 2) return "That's too short to be a business name.";
  if (name.length > GETGABS_NAME_MAX) {
    return `Keep the name under ${GETGABS_NAME_MAX} characters.`;
  }
  return null;
}

export function validateEmail(value: string): string | null {
  const email = value.trim();
  if (!email) return "Enter an email address.";
  if (email.length > GETGABS_EMAIL_MAX) return "That email is too long.";
  if (!EMAIL_RE.test(email)) {
    return "That doesn't look like an email address.";
  }
  return null;
}

/**
 * Messages here name the field explicitly. The form shows ONE error row for the
 * country-code/mobile pair, so a bare "Required." would leave the customer
 * guessing which of the two boxes it meant.
 */
export function validateCountryCode(value: string): string | null {
  const code = digitsOnly(value);
  if (!code) return "Enter the country code, e.g. 974.";
  // 1–4 digits covers every assigned country calling code (1 … 998).
  if (code.length > 4) return "That country code is too long.";
  if (code.startsWith("0")) return "Country codes don't start with 0.";
  return null;
}

/**
 * The national number, WITHOUT the country code — the country code is its own
 * field, and a customer who types it into both produces a number that dials
 * nowhere. `countryCode` is passed so the combined E.164 length can be checked.
 */
export function validateMobile(
  value: string,
  countryCode: string,
): string | null {
  const phone = digitsOnly(value);
  const code = digitsOnly(countryCode);
  if (!phone) return "Enter the mobile number.";
  if (phone.startsWith("0")) {
    return "Drop the leading 0 — the country code replaces it.";
  }
  if (code && phone.startsWith(code)) {
    return `Leave off the country code — it's already in the field on the left.`;
  }
  if (phone.length < 6) return "That's too short for a mobile number.";
  if (phone.length + code.length > E164_MAX_DIGITS) {
    return `A number can't be longer than ${E164_MAX_DIGITS} digits including the country code.`;
  }
  return null;
}

export function validatePlatformToken(value: string): string | null {
  const token = value.trim();
  if (!token) return "Paste your access token.";
  if (!PLATFORM_TOKEN_RE.test(token)) {
    return "That doesn't look like a valid token. Copy it again from your WhatsApp platform's developer settings.";
  }
  return null;
}

/** First error across the create form, or null when every field passes. */
export function validateCreateForm(input: {
  name: string;
  email: string;
  countryCode: string;
  phone: string;
}): string | null {
  return (
    validateBusinessName(input.name) ??
    validateEmail(input.email) ??
    validateCountryCode(input.countryCode) ??
    validateMobile(input.phone, input.countryCode)
  );
}

/** First error across the link-existing form, or null. */
export function validateLinkForm(input: {
  platformToken: string;
  email: string;
}): string | null {
  return (
    validatePlatformToken(input.platformToken) ?? validateEmail(input.email)
  );
}

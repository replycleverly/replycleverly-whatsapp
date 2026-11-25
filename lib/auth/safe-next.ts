/**
 * A post-sign-in destination taken from the URL (`?next=`). Only a same-site
 * absolute path is honoured: anything else (another origin, `//host`, a
 * backslash trick) falls back, so the sign-in pages can't be used as an open
 * redirect.
 */
export const DEFAULT_AFTER_AUTH = "/dashboard";

export function safeNextPath(
  raw: string | string[] | null | undefined,
  fallback: string = DEFAULT_AFTER_AUTH,
): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || value.length > 1000) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  return value;
}

/**
 * Allowed domains for the web widget (chatbot_scripts.allowed_domains) — the
 * tenant-managed list of sites that may load and talk to their widget.
 *
 * Empty list = no restriction (the widget works anywhere), which is what every
 * existing row means today. A non-empty list is enforced by the widget worker
 * at session time: `workers/rc-widget-websocket/utils/allowed-domains.ts` holds
 * the matcher for the SAME stored format — keep the two in sync.
 */

/** Hard cap on how many domains one widget may allow. */
export const MAX_ALLOWED_DOMAINS = 10;

/** A single hostname label: alphanumerics and inner hyphens, ≤ 63 chars. */
const LABEL_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export type AllowedDomainParseResult =
  | { ok: true; domain: string }
  | { ok: false; error: string };

/**
 * Normalize one owner-typed entry into the stored form: a bare lowercase
 * hostname, optionally prefixed with `*.` to cover subdomains. Everything a
 * browser address bar adds (scheme, credentials, port, path, query, hash) is
 * stripped, so pasting `https://shop.example.com/cart?x=1` stores
 * `shop.example.com`. The port is dropped on purpose — matching compares
 * hostnames only, so a site on :3000 keeps working.
 */
export function parseAllowedDomain(input: string): AllowedDomainParseResult {
  let value = input.trim().toLowerCase();
  if (!value) {
    return { ok: false, error: "Enter a domain, for example example.com." };
  }

  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, ""); // scheme
  value = value.replace(/^[^/@]*@/, ""); // user:pass@
  value = value.split(/[/?#]/)[0] ?? ""; // path / query / fragment
  value = value.replace(/:\d+$/, ""); // port
  value = value.replace(/\.+$/, ""); // trailing root dot

  let host = value;
  let wildcard = false;
  if (host.startsWith("*.")) {
    wildcard = true;
    host = host.slice(2);
  }

  if (!host) {
    return { ok: false, error: `“${input.trim()}” is not a valid domain.` };
  }
  if (host.includes("*")) {
    return {
      error: "Use a wildcard only as the first label, like *.example.com.",
      ok: false,
    };
  }
  if (host.length > 253) {
    return { ok: false, error: "That domain is too long." };
  }
  if (!host.split(".").every((label) => LABEL_PATTERN.test(label))) {
    return { ok: false, error: `“${input.trim()}” is not a valid domain.` };
  }

  return { ok: true, domain: wildcard ? `*.${host}` : host };
}

export type AllowedDomainListResult =
  | { ok: true; domains: string[] }
  | { ok: false; error: string };

/**
 * Normalize a whole list: blank rows are dropped (the UI keeps an empty input
 * around while the owner types), duplicates collapse, and the first invalid
 * entry aborts with a user-facing message.
 */
export function parseAllowedDomains(
  values: readonly string[],
): AllowedDomainListResult {
  const domains: string[] = [];

  for (const value of values) {
    if (!value.trim()) continue;
    const parsed = parseAllowedDomain(value);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    if (!domains.includes(parsed.domain)) {
      domains.push(parsed.domain);
    }
  }

  if (domains.length > MAX_ALLOWED_DOMAINS) {
    return {
      error: `You can allow up to ${MAX_ALLOWED_DOMAINS} domains. Remove a few and try again.`,
      ok: false,
    };
  }

  return { ok: true, domains };
}

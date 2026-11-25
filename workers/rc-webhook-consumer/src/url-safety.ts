/**
 * Outbound webhook URL rules for the queue consumer.
 *
 * A webhook URL is a tenant-chosen address this worker calls, so it must be a
 * public https host. The dashboard checks the same rules when the URL is saved
 * (webhookUrlProblem in lib/integrations/external-api-validation.ts);
 * this copy re-checks on EVERY delivery, because a hostname can be repointed
 * after it was saved. The two MUST stay in sync.
 */

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".corp",
  ".home.arpa",
  ".localdomain",
];

function isNonPublicIpv4([a, b, c]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/** Why this URL may not be used as an API base URL, or null when it may. */
export function urlSafetyProblem(raw: string | URL): string | null {
  let url: URL;
  try {
    url = typeof raw === "string" ? new URL(raw) : raw;
  } catch {
    return "not a valid URL";
  }
  if (url.protocol !== "https:") return "must use https://";
  if (url.username || url.password) {
    return "must not contain a username or password — use the authentication fields";
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return "has no host";
  if (url.port && url.port !== "443" && Number(url.port) < 1024) {
    return "uses a port that is not allowed";
  }
  if (host.startsWith("[")) {
    const first = host.slice(1).split(":")[0];
    const value = first ? parseInt(first, 16) : 0;
    return value >= 0x2000 && value <= 0x3fff
      ? null
      : "points at a private or reserved address";
  }
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const octets = m.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return "is not a valid host";
    return isNonPublicIpv4(octets)
      ? "points at a private or reserved address"
      : null;
  }
  if (/^[0-9.]+$/.test(host) || /^0x/i.test(host)) return "is not a valid host";
  if (host === "localhost" || !host.includes(".")) {
    return "points at an internal host";
  }
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return "points at an internal host";
  }
  if (url.search || url.hash) {
    return "must not include a query string or #fragment — add query inputs to an operation instead";
  }
  return null;
}

/** Why this URL may not receive webhooks, or null when it may. */
export function webhookUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return "not a valid URL";
  }
  // urlSafetyProblem rejects a query/fragment (right for an API base URL); a
  // webhook may carry both, so judge the host and scheme on a stripped copy.
  url.search = "";
  url.hash = "";
  return urlSafetyProblem(url);
}

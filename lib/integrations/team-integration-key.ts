/**
 * Key policy for integration_providers rows.
 *
 * The catalog is partitioned by integration_providers.team_id:
 *   - GLOBAL rows (team_id NULL) use bare, curated slugs ("whatsapp"). They own
 *     the un-prefixed namespace and may NEVER start with the reserved "t_".
 *   - TEAM-PRIVATE rows (team_id set), minted when a tenant's out-of-catalog
 *     request is approved, are ALWAYS "t_<32hex-of-team-id>_<slug>".
 *
 * Embedding the team id makes a team key globally unambiguous, so a single
 * UNIQUE(key) enforces both global and cross-team uniqueness, and the reserved
 * "t_" prefix makes a team key incapable of colliding with a global one. The
 * DB CHECKs on integration_providers enforce all of this; this module is the
 * canonical way to MINT a conforming key. Keys are immutable once created —
 * renames change `name`, never `key`.
 */

/** Max key length (matches integration_providers_key_shape). */
export const INTEGRATION_KEY_MAX_LENGTH = 96;

/** Full key shape enforced by the DB CHECK. */
export const INTEGRATION_KEY_PATTERN = /^[a-z][a-z0-9_]{1,95}$/;

/** Reserved prefix marking a team-private key. */
export const TEAM_INTEGRATION_KEY_PREFIX = "t_";

/**
 * Lowercase, ASCII-fold, and collapse a free-text integration name into a
 * `[a-z0-9_]` slug. Returns "custom" when nothing survives folding (e.g. an
 * all-emoji name) so a valid key can always be produced.
 */
const DIACRITICS = /[̀-ͯ]/g;

export function slugifyIntegrationName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(DIACRITICS, "") // strip combining diacritical marks
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug || "custom";
}

/** The `t_<32hex>_` prefix for a team's private keys. */
export function teamIntegrationKeyPrefix(teamId: string): string {
  const hex = teamId.replace(/-/g, "").toLowerCase();
  return `${TEAM_INTEGRATION_KEY_PREFIX}${hex}_`;
}

/** True when a key belongs to the team-private namespace. */
export function isTeamIntegrationKey(key: string): boolean {
  return key.startsWith(TEAM_INTEGRATION_KEY_PREFIX);
}

/**
 * Mint a conforming team-private key `t_<32hex-of-teamId>_<slug>` for a
 * requested integration name. Pass `existingKeys` (the team's current keys) to
 * de-duplicate a same-team re-request: a numeric suffix (`_2`, `_3`, …) is
 * appended, trimming the slug to stay within the length budget.
 */
export function deriveTeamIntegrationKey(
  teamId: string,
  name: string,
  existingKeys: Iterable<string> = [],
): string {
  const prefix = teamIntegrationKeyPrefix(teamId);
  const budget = Math.max(1, INTEGRATION_KEY_MAX_LENGTH - prefix.length);
  const taken = new Set(existingKeys);

  const baseSlug =
    slugifyIntegrationName(name).slice(0, budget).replace(/_+$/, "") || "custom";

  let candidate = `${prefix}${baseSlug}`;
  if (!taken.has(candidate)) return candidate;

  for (let n = 2; ; n += 1) {
    const suffix = `_${n}`;
    const trimmed =
      baseSlug.slice(0, Math.max(1, budget - suffix.length)).replace(/_+$/, "") ||
      "custom";
    candidate = `${prefix}${trimmed}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

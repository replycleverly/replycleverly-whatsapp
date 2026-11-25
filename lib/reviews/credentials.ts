import "server-only";

import {
  createVaultSecret,
  deleteVaultSecretByName,
  getVaultSecretByName,
  reviewSecretName,
} from "@/lib/integrations/vault";

/**
 * Review platform credentials live in Supabase Vault under
 * `review_<team_id>_<source_id>` (one JSON-object secret per review_sources
 * row), exactly like chat channels (`channel_…`) and webhooks (`webhook_…`).
 * The row's `credentials` column only ever holds the masked display map
 * (`{ apiKey: "…abcd" }`). Tokens must never be written into the row's
 * `config` jsonb.
 */

/** Trimmed, non-empty credential entries only. */
export function cleanReviewCredentials(
  input: Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    const v = typeof value === "string" ? value.trim() : "";
    if (key.trim() && v) out[key.trim()] = v;
  }
  return out;
}

/** Config keys that look like secrets — stripped so tokens can't bypass Vault. */
const SECRET_CONFIG_KEYS = new Set([
  "apikey",
  "apisecret",
  "accesstoken",
  "refreshtoken",
  "token",
  "secret",
  "password",
  "webhooksecret",
  "credentials",
]);

/** Drop secret-looking keys from a config object before it hits the row. */
export function stripSecretsFromConfig(
  config: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config ?? {})) {
    if (SECRET_CONFIG_KEYS.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  return out;
}

/** Read the decrypted credential map for a review source, or {} when absent. */
export async function getReviewSourceCredentials(
  teamId: string,
  sourceId: string,
): Promise<Record<string, string>> {
  const secret = await getVaultSecretByName(reviewSecretName(teamId, sourceId));
  if (!secret) return {};
  try {
    const parsed: unknown = JSON.parse(secret);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return cleanReviewCredentials(parsed as Record<string, string>);
    }
  } catch {
    /* malformed secret — treat as absent */
  }
  return {};
}

/**
 * Merge `provided` non-empty values over the saved secret and persist to
 * Vault. Returns the masked display map for the row's `credentials` column,
 * or null when nothing was provided (leave row + Vault untouched).
 */
export async function persistReviewSourceCredentials(
  teamId: string,
  sourceId: string,
  provided: Record<string, string> | undefined,
): Promise<Record<string, string> | null> {
  const cleaned = cleanReviewCredentials(provided);
  if (Object.keys(cleaned).length === 0) return null;

  const existing = await getReviewSourceCredentials(teamId, sourceId);
  const merged = { ...existing, ...cleaned };

  // vault.create_secret fails on an existing name — replace by delete+create.
  const vaultName = reviewSecretName(teamId, sourceId);
  await deleteVaultSecretByName(vaultName);
  await createVaultSecret(
    vaultName,
    JSON.stringify(merged),
    `Review platform credentials for source ${sourceId}`,
  );

  const masked: Record<string, string> = {};
  for (const [key, value] of Object.entries(merged)) {
    masked[key] = `…${value.slice(-4)}`;
  }
  return masked;
}

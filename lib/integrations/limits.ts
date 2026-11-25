import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { organizations } from "@/lib/db/schema";

/**
 * Data-driven resource quotas, stored per ORG on
 * `organizations.connection_config` (a `{ slug: max }` map) — plan-driven
 * quotas we raise on request. The value is enforced PER TEAM for every
 * resource: external_api, webhooks, and api_keys are all team-scoped, so the
 * number is "how many a single team may hold" (for api_keys, active/non-revoked
 * keys). A slug absent from the map falls back to the code default below.
 */
export const DEFAULT_CONNECTION_LIMITS = {
  external_api: 1,
  webhooks: 1,
  api_keys: 1,
} as const;

export type ConnectionLimitKey = keyof typeof DEFAULT_CONNECTION_LIMITS;

/**
 * Resolve the configured limit for one resource on this org. Any missing /
 * malformed / negative value falls back to the code default, so a bad config
 * can never open the gate wider than intended by accident — it only ever
 * resolves to a sane number.
 */
export async function getConnectionLimit(
  orgId: string,
  key: ConnectionLimitKey,
): Promise<number> {
  const fallback = DEFAULT_CONNECTION_LIMITS[key];
  const [org] = await getDb()
    .select({ config: organizations.connectionConfig })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  const raw = org?.config?.[key];
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0
    ? raw
    : fallback;
}

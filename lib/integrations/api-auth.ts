import "server-only";

import crypto from "node:crypto";

import { and, eq, isNull } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { apiKeys } from "@/lib/db/integrations-schema";
import { organizations } from "@/lib/db/schema";
import { requirePlanFeature } from "@/lib/plans/features";

export interface ApiAuth {
  orgId: string;
  teamId: string;
  scope: string;
  keyId: string;
}

/**
 * Authenticate a request to the public ReplyCleverly API. Accepts the key via
 * `Authorization: Bearer <key>` or `x-api-key`. Returns the owning team (and
 * its org) on success, or null — a key is scoped to one team, so callers act
 * within `teamId`. Updates last-used (best-effort).
 */
export async function authenticateApiKey(
  request: Request,
): Promise<ApiAuth | null> {
  if (!isDbConfigured()) return null;
  const auth = request.headers.get("authorization");
  const headerKey = request.headers.get("x-api-key");
  const raw = auth?.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : (headerKey?.trim() ?? "");
  if (!raw || !raw.startsWith("rc_live_")) return null;

  const keyHash = crypto.createHash("sha256").update(raw).digest("hex");
  const db = getDb();
  // INNER JOIN on a live org: a key outlives the account that issued it, and
  // nothing revokes keys when an org is deleted (revoked_at is a per-key,
  // user-driven action). Joining the org-wide kill flag here is what stops a
  // deleted tenant's integrations from carrying on through the public API.
  const [joined] = await db
    .select({ key: apiKeys })
    .from(apiKeys)
    .innerJoin(organizations, eq(organizations.id, apiKeys.orgId))
    .where(
      and(
        eq(apiKeys.keyHash, keyHash),
        isNull(apiKeys.revokedAt),
        eq(organizations.isDeleted, false),
      ),
    )
    .limit(1);
  const row = joined?.key;
  if (!row) return null;

  // Plan gate: API access is an entitlement, so a key stops working when its
  // org's plan no longer includes it (fails open if the plan can't be read).
  if (await requirePlanFeature(row.orgId, "apiIntegrations")) return null;

  db.update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.id))
    .catch(() => {});

  return {
    orgId: row.orgId,
    teamId: row.teamId,
    scope: row.scope,
    keyId: row.id,
  };
}

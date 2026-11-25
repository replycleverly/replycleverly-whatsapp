import "server-only";

import { eq } from "drizzle-orm";

import { APP_CONFIG_KEYS, getAppConfigValue } from "@/lib/app-config";
import { getDb } from "@/lib/db";
import { organizations } from "@/lib/db/schema";

/** Used when neither the organization nor `app_config` gives a usable value. */
export const DEFAULT_GRACE_ATTEMPTS = 5;
export const MIN_GRACE_ATTEMPTS = 1;
export const MAX_GRACE_ATTEMPTS = 30;

/** A whole number in range, or null — never coerced, so a bad edit can't become "0" or "unlimited". */
export function parseGraceAttempts(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_GRACE_ATTEMPTS &&
    value <= MAX_GRACE_ATTEMPTS
    ? value
    : null;
}

/**
 * Failed renewal attempts this organization gets before its subscription is
 * dropped: its own `billing_grace_attempts`, else the platform default, else 5.
 * Read at failure time, so an admin's change applies to the very next failed
 * charge. A failed read falls back to the default rather than blocking billing.
 */
export async function getGraceAttemptsForOrg(orgId: string): Promise<number> {
  try {
    const [org] = await getDb()
      .select({ value: organizations.billingGraceAttempts })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const own = parseGraceAttempts(org?.value);
    if (own !== null) return own;
  } catch (error) {
    console.error(`[billing] grace-attempts read failed for org ${orgId}`, error);
  }
  return (
    parseGraceAttempts(
      await getAppConfigValue(APP_CONFIG_KEYS.BILLING_GRACE_ATTEMPTS),
    ) ?? DEFAULT_GRACE_ATTEMPTS
  );
}

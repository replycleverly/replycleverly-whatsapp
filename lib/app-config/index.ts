import "server-only";

import { eq, inArray } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { appConfig } from "@/lib/db/schema";

import {
  APP_CONFIG_DEFAULTS,
  type AppConfigKey,
} from "./keys";

export { APP_CONFIG_KEYS, type AppConfigKey } from "./keys";

/**
 * Reader for app-level (platform-wide) configuration — one row per setting in
 * `public.app_config`, addressed by its key.
 *
 * THREE RULES, all of them load-bearing:
 *
 *  1. A MISSING ROW IS NOT AN ERROR. It means "use the code default" from
 *     APP_CONFIG_DEFAULTS. That is what lets a key be added in code before any
 *     row exists, and lets deleting a row roll a setting back.
 *
 *  2. A FAILED READ FAILS OPEN, to the same default. These values gate ordinary
 *     tenant actions, so a database hiccup must never become a platform-wide
 *     outage of a feature that was working a second earlier. The one thing a
 *     config read may not do is turn a transient error into a refusal.
 *
 *  3. NOT CACHED. Every value here is an operator-facing switch, and the whole
 *     point of one is that flipping it takes effect NOW — a cache would put a
 *     TTL between "we turned it off" and it actually being off, at exactly the
 *     moment someone is watching. Reads happen on low-frequency paths (an
 *     upload, a settings page load), so the round trip is not worth trading for
 *     staleness.
 *
 * NEVER read a secret through this module: `app_config` rows are meant to be
 * rendered in the admin console and are readable by anything holding a database
 * connection. Credentials live in Supabase Vault or the workers' deploy-pushed
 * secrets.
 */
export async function getAppConfigValue(key: AppConfigKey): Promise<unknown> {
  const fallback = APP_CONFIG_DEFAULTS[key];

  if (!isDbConfigured()) {
    return fallback;
  }

  try {
    const db = getDb();
    const [row] = await db
      .select({ value: appConfig.value })
      .from(appConfig)
      .where(eq(appConfig.key, key))
      .limit(1);

    // Rule 1: no row → the code default.
    return row ? row.value : fallback;
  } catch (error) {
    // Rule 2: fail open. Logged (not swallowed) so a persistently broken read
    // is visible rather than silently serving defaults forever.
    console.error(`[app-config] read failed for "${key}"`, error);
    return fallback;
  }
}

/**
 * Several keys in ONE round trip, for a caller that needs a group of related
 * settings together (the knowledge upload limits are four). Obeys the same rules
 * as {@link getAppConfigValue}: a key with no row is its code default, a failed
 * read is every key's code default, and nothing is cached.
 */
export async function getAppConfigValues(
  keys: readonly AppConfigKey[],
): Promise<Record<AppConfigKey, unknown>> {
  const out = {} as Record<AppConfigKey, unknown>;
  for (const key of keys) out[key] = APP_CONFIG_DEFAULTS[key];

  if (!isDbConfigured() || keys.length === 0) {
    return out;
  }

  try {
    const db = getDb();
    const rows = await db
      .select({ key: appConfig.key, value: appConfig.value })
      .from(appConfig)
      .where(inArray(appConfig.key, [...keys]));
    for (const row of rows) {
      out[row.key as AppConfigKey] = row.value;
    }
  } catch (error) {
    console.error("[app-config] batch read failed", error);
  }
  return out;
}

/**
 * Boolean flavour of {@link getAppConfigValue}. Only a real JSON `true`/`false`
 * counts; anything else (a string, a number, an object left behind by a
 * mistyped edit) falls back to the code default rather than being coerced —
 * `Boolean("false")` is `true`, and a kill switch is not the place to discover
 * that.
 */
export async function getAppConfigFlag(key: AppConfigKey): Promise<boolean> {
  const value = await getAppConfigValue(key);
  if (typeof value === "boolean") {
    return value;
  }
  const fallback = APP_CONFIG_DEFAULTS[key];
  return typeof fallback === "boolean" ? fallback : false;
}

/**
 * List-of-strings flavour of {@link getAppConfigValue}. Accepts a JSON array of
 * strings, or a single comma/space separated string; anything else is the
 * code default (an empty list unless a key declares otherwise).
 */
export async function getAppConfigStringList(
  key: AppConfigKey,
): Promise<string[]> {
  const value = await getAppConfigValue(key);
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === "string");
  }
  if (typeof value === "string") {
    return value.split(/[\s,;]+/).filter(Boolean);
  }
  const fallback = APP_CONFIG_DEFAULTS[key];
  return Array.isArray(fallback)
    ? fallback.filter((v): v is string => typeof v === "string")
    : [];
}

import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import { EnhancedQueryLogger } from "drizzle-query-logger";
import postgres from "postgres";
import * as schema from "./schema";

const queryLogger =
  process.env.NODE_ENV === "development"
    ? new EnhancedQueryLogger()
    : undefined;

/**
 * REGION COUPLING: `vercel.json` pins serverless functions to `lhr1` (London)
 * to sit next to the Supabase database at `aws-1-eu-west-2`. A dashboard
 * render issues a dozen-plus sequential round trips on this pool, so the
 * per-query latency is multiplied — running the functions in Vercel's default
 * `iad1` puts a transatlantic hop on every one of them.
 *
 * If you ever move the database to another region, change `regions` in
 * vercel.json to match. Leaving them mismatched is silently slow, not broken,
 * which is exactly why it goes unnoticed.
 */
const connectionString = process.env.DATABASE_URL?.trim() || undefined;
const readUrlsRaw = process.env.DATABASE_READ_URL?.trim();

const readUrls = readUrlsRaw
  ? readUrlsRaw
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean)
  : [];

const poolOptions = { prepare: false, max: 10 } as const;

function createClient(url: string) {
  const client = postgres(url, poolOptions);

  return drizzle(client, {
    schema,
    ...(queryLogger ? { logger: queryLogger } : {}),
  });
}

export type DbClient = ReturnType<typeof createClient>;

/** The `tx` handed to a `db.transaction(async (tx) => ...)` callback. */
export type DbTransaction = Parameters<
  Parameters<DbClient["transaction"]>[0]
>[0];

/**
 * Dev-mode HMR fix: without this, every hot-reload re-evaluates this module
 * and calls `createClient` again, opening a brand-new `postgres()` pool
 * (max: 10 connections each) on top of ones from previous reloads that never
 * got closed. Against Supabase's session-mode pooler (one dedicated Postgres
 * backend per client for the whole session, not multiplexed like transaction
 * mode) this exhausts available connections within a few saves and surfaces
 * as "max pool size" / "too many clients" errors. Caching on `globalThis`
 * (production-safe no-op — each prod process only evaluates this module once
 * anyway) makes hot-reloads reuse the same pool instead of leaking a new one.
 */
const globalForDb = globalThis as unknown as {
  __dbPrimaryClient?: DbClient | null;
  __dbReadClients?: DbClient[];
};

const primaryClient: DbClient | null =
  globalForDb.__dbPrimaryClient !== undefined
    ? globalForDb.__dbPrimaryClient
    : connectionString
      ? createClient(connectionString)
      : null;

const readClients: DbClient[] =
  globalForDb.__dbReadClients !== undefined
    ? globalForDb.__dbReadClients
    : readUrls.length > 0
      ? readUrls.map((url) => createClient(url))
      // No separate read URL configured — reuse primaryClient's pool instead
      // of opening a second one for the same connection string.
      : primaryClient
        ? [primaryClient]
        : [];

if (process.env.NODE_ENV !== "production") {
  globalForDb.__dbPrimaryClient = primaryClient;
  globalForDb.__dbReadClients = readClients;
}

let readIndex = 0;

export function getDb(): DbClient {
  if (!primaryClient) {
    throw new Error(
      "Database is not configured. Set DATABASE_URL in your environment.",
    );
  }

  return primaryClient;
}

export function getDbRead(): DbClient {
  if (readClients.length === 0) {
    throw new Error(
      "Database read pool is not configured. Set DATABASE_URL or DATABASE_READ_URL in your environment.",
    );
  }

  const client = readClients[readIndex % readClients.length];
  readIndex += 1;

  return client;
}

export function isDbConfigured(): boolean {
  return Boolean(connectionString);
}

export * from "./schema";

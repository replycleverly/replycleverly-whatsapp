import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { integrationProviders } from "@/lib/db/integrations-schema";

/**
 * Thin Nango Cloud REST client for the chat-channel "Auth only" integration.
 *
 * Nango owns OAuth + token refresh for the OAuth-able channels (Meta: Instagram
 * DMs and Facebook Messenger). It is used ONLY to acquire and keep provider
 * tokens fresh — the token itself is mirrored into Supabase Vault under the
 * existing `channel_<team>_<connection>` secret and the chat worker keeps
 * reading Vault. Nango is never in the message hot path.
 *
 * All calls go through the backend with the environment secret key; nothing
 * here runs in the browser (the Connect UI uses a short-lived session token
 * minted by `createNangoConnectSession`, not the secret key).
 */

const DEFAULT_HOST = "https://api.nango.dev";

export function nangoHost(): string {
  return (process.env.NANGO_HOST || DEFAULT_HOST).replace(/\/$/, "");
}

function secretKey(): string | null {
  return process.env.NANGO_SECRET_KEY?.trim() || null;
}

/** True when the backend has the credentials needed to talk to Nango. */
export function isNangoConfigured(): boolean {
  return Boolean(secretKey());
}

/**
 * Nango integration key for a chat channel, resolved from the catalog:
 * integration_providers.auth_mode must be 'nango', and the key comes from
 * auth_config.providerConfigKey. Returns null for channels that don't connect
 * through Nango, which is what the action guards check.
 *
 * Precedence: auth_config.providerConfigKey → the channel slug;
 *
 * This is the ONLY place the provider key is resolved; it is deliberately
 * server-only and never included in the client-safe ChannelAuthSpec.
 */
export async function resolveNangoProviderConfigKey(
  channel: string,
): Promise<string | null> {
  const row = await getChannelAuthRow(channel);
  // The catalog row decides the mechanism. No row (fresh env, table not
  // migrated) means no OAuth path — the channel connects manually.
  if (row?.authMode !== "nango") return null;

  const cfg = row?.authConfig;
  const fromDb =
    cfg && typeof cfg === "object" && !Array.isArray(cfg)
      ? (cfg as Record<string, unknown>).providerConfigKey
      : null;

  return (
    (typeof fromDb === "string" && fromDb.trim() ? fromDb.trim() : null) ||
    channel
  );
}

/** Whether a channel connects through Nango. Reads the catalog, not a map. */
export async function isNangoChannel(channel: string): Promise<boolean> {
  return (await resolveNangoProviderConfigKey(channel)) !== null;
}

async function getChannelAuthRow(
  channel: string,
): Promise<{ authMode: string; authConfig: unknown } | null> {
  if (!isDbConfigured()) return null;
  try {
    const [row] = await getDb()
      .select({
        authMode: integrationProviders.authMode,
        authConfig: integrationProviders.authConfig,
      })
      .from(integrationProviders)
      .where(eq(integrationProviders.channelKey, channel))
      .limit(1);
    return row ?? null;
  } catch {
    return null;
  }
}

async function nangoFetch<T>(
  path: string,
  init: RequestInit & { throwOn404?: boolean } = {},
): Promise<T> {
  const key = secretKey();
  if (!key) throw new Error("Nango is not configured (NANGO_SECRET_KEY).");
  const { throwOn404 = true, ...rest } = init;
  const res = await fetch(`${nangoHost()}${path}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(rest.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    if (res.status === 404 && !throwOn404) {
      return undefined as T;
    }
    const detail = await res.text().catch(() => "");
    throw new Error(`Nango ${path} failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

/**
 * Mint a short-lived Connect session token for the browser. The team id is
 * carried both as the end user id and a tag so a refresh webhook / finalize
 * step can attribute the connection back to the tenant.
 */
export async function createNangoConnectSession(params: {
  teamId: string;
  providerConfigKey: string;
}): Promise<{ token: string }> {
  const body = {
    end_user: { id: params.teamId },
    tags: { teamId: params.teamId },
    allowed_integrations: [params.providerConfigKey],
  };
  const data = await nangoFetch<{ data?: { token?: string }; token?: string }>(
    "/connect/sessions",
    { method: "POST", body: JSON.stringify(body) },
  );
  const token = data.data?.token ?? data.token;
  if (!token) throw new Error("Nango did not return a Connect session token.");
  return { token };
}

export type NangoConnectionToken = {
  /** Live OAuth access token (Nango refreshes it before returning). */
  accessToken: string;
  /** Team id Nango recorded for this connection, when available. */
  teamId: string | null;
  /** Raw provider credential blob, for provider-specific fields. */
  raw: Record<string, unknown>;
};

type NangoConnectionResponse = {
  credentials?: { access_token?: string; raw?: Record<string, unknown> };
  end_user?: { id?: string } | null;
  connection_config?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
};

/**
 * Fetch a connection with a fresh access token. Nango checks expiry and
 * refreshes on read, so this always returns a currently-valid token.
 */
export async function getNangoConnectionToken(
  providerConfigKey: string,
  connectionId: string,
): Promise<NangoConnectionToken | null> {
  const data = await nangoFetch<NangoConnectionResponse>(
    `/connection/${encodeURIComponent(connectionId)}?provider_config_key=${encodeURIComponent(
      providerConfigKey,
    )}&force_refresh=true`,
    { method: "GET", throwOn404: false },
  );
  if (!data || !data.credentials?.access_token) return null;
  return {
    accessToken: data.credentials.access_token,
    teamId: data.end_user?.id ?? null,
    raw: data.credentials.raw ?? {},
  };
}

export type NangoIntegrationCredentials = {
  clientSecret: string;
  /** Separate webhook signing secret, for providers that have one. */
  webhookSecret: string | null;
};

type NangoIntegrationResponse = {
  data?: {
    credentials?: {
      client_secret?: string | null;
      webhook_secret?: string | null;
    } | null;
  };
};

/**
 * The OAuth app credentials configured on a Nango integration — i.e. OUR
 * platform app's client secret, entered once in the Nango dashboard. Returns
 * null when the integration doesn't exist or holds no client secret. The
 * NANGO_SECRET_KEY needs the `environment:integrations:read_credentials` scope.
 */
export async function getNangoIntegrationCredentials(
  providerConfigKey: string,
): Promise<NangoIntegrationCredentials | null> {
  const data = await nangoFetch<NangoIntegrationResponse | undefined>(
    `/integrations/${encodeURIComponent(providerConfigKey)}?include=credentials`,
    { method: "GET", throwOn404: false },
  );
  const credentials = data?.data?.credentials;
  const clientSecret = credentials?.client_secret?.trim();
  if (!clientSecret) return null;
  return {
    clientSecret,
    webhookSecret: credentials?.webhook_secret?.trim() || null,
  };
}

/** Best-effort teardown of the Nango connection when a channel is disconnected. */
export async function deleteNangoConnection(
  providerConfigKey: string,
  connectionId: string,
): Promise<void> {
  await nangoFetch(
    `/connection/${encodeURIComponent(connectionId)}?provider_config_key=${encodeURIComponent(
      providerConfigKey,
    )}`,
    { method: "DELETE", throwOn404: false },
  ).catch(() => {});
}

/**
 * Verify a Nango webhook using the secure `X-Nango-Hmac-Sha256` header:
 * HMAC-SHA256(signingKey, rawBody), hex. Uses NANGO_WEBHOOK_SECRET (the
 * Webhooks "signing key" from the Nango environment settings). Compares in
 * constant time. Returns false when the secret is unset so we fail closed.
 */
export function verifyNangoWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
): boolean {
  const signingKey = process.env.NANGO_WEBHOOK_SECRET?.trim();
  if (!signingKey || !signatureHeader) return false;
  const expected = createHmac("sha256", signingKey)
    .update(rawBody)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader.trim(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

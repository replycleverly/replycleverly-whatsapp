"use server";

import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import {
  auditMetadataForInsert,
  auditMetadataPatch,
} from "@/lib/audit/metadata";
import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import {
  channelSecretName,
  channelVerifyTokenSecretName,
  createVaultSecret,
  deleteVaultSecretByName,
  getVaultSecretByName,
} from "@/lib/integrations/vault";
import {
  requireChannelPlan,
  resolveChannelSpec,
} from "@/lib/integrations/catalog";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  activateNangoChannelTarget,
  deriveNangoChannelCredentials,
} from "./nango-mirror";
import {
  createNangoConnectSession,
  deleteNangoConnection,
  getNangoConnectionToken,
  isNangoConfigured,
  resolveNangoProviderConfigKey,
} from "./nango";
import { listOAuthTargets, noOAuthTargetsMessage } from "./oauth-targets";
import { releaseTelegramConnection } from "./telegram/connection";
import { syncChannelAppSecret } from "./platform-app-secrets";
import { subscribeWabaToApp, WABA_ID_PATTERN } from "./whatsapp-subscribe";
import { hasTeamVerifyToken, verifyTokenProblem } from "./verify-token";
import {
  createChannelConnectionSchema,
  finalizeNangoChannelSchema,
  updateChannelConnectionSchema,
} from "./schemas";

/**
 * Server actions for chat channel connections. Provider tokens NEVER touch the
 * channel_connections row: they live in Supabase Vault under
 * `channel_<team_id>_<connection_id>` (one secret per connection, a JSON object
 * string). The row's `credentials` column only keeps a masked display map
 * (`{ accessToken: "…abcd" }`), and every write stamps request audit info
 * (ipAddress, userAgent, location.city/country) on the row's `metadata` column.
 */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

export type ChannelConnectionInput = {
  channel: string;
  externalId: string;
  displayName?: string;
  /**
   * Credential values keyed per lib/channels/catalog.ts. On update, empty
   * values mean "keep the saved one" (mirrors the SMTP password UX).
   */
  credentials?: Record<string, string>;
};

const INTEGRATIONS_PATH = "/dashboard/settings/integrations";
const WHATSAPP_VIA_SUPPORT =
  "WhatsApp is managed by our team. Please contact support to set it up or change it.";
const TELEGRAM_OWN_FLOW =
  "Connect Telegram from its own dialog in Settings → Integrations.";

async function teamGuard(
  teamId: string,
): Promise<Result<{ teamId: string; orgId: string }>> {
  await assertPermissionSlug("settings.manage");
  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };
  return { ok: true, teamId: scope.teamId, orgId: scope.orgId };
}

/** Trimmed, non-empty credential entries only. */
function cleanCredentials(
  input: Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    const v = typeof value === "string" ? value.trim() : "";
    if (key.trim() && v) out[key.trim()] = v;
  }
  return out;
}

/** Display map stored on the row: same keys, values reduced to `…last4`. */
function maskCredentials(
  credentials: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(credentials)) {
    out[key] = `…${value.slice(-4)}`;
  }
  return out;
}

/**
 * Hand-connected WhatsApp: the account id is optional-by-spec on old rows but,
 * when present, must be numeric (it ends up in a Graph URL), and it is the
 * handle for switching on message delivery.
 */
function validateWhatsAppWabaId(
  channel: string,
  credentials: Record<string, string>,
): string | null {
  if (channel !== "whatsapp") return null;
  const wabaId = credentials.wabaId;
  if (wabaId && !WABA_ID_PATTERN.test(wabaId)) {
    return "The WhatsApp Business Account ID should be a number.";
  }
  return null;
}

/** Subscribe the number's WABA to the app; a failure is a warning, not a rollback. */
async function whatsAppDeliveryWarning(
  channel: string,
  credentials: Record<string, string>,
): Promise<string | undefined> {
  if (channel !== "whatsapp") return undefined;
  const { wabaId, accessToken, graphVersion } = credentials;
  if (!wabaId || !accessToken) return undefined;
  const result = await subscribeWabaToApp({ wabaId, accessToken, graphVersion });
  return result.ok
    ? undefined
    : `Saved, but messages won't arrive yet. ${result.error}`;
}

/** True when the row is a WhatsApp connection — which only our team manages. */
async function isWhatsAppConnection(
  teamId: string,
  connectionId: string,
): Promise<boolean> {
  const [row] = await getDb()
    .select({ channel: channelConnections.channel })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, connectionId),
        eq(channelConnections.teamId, teamId),
      ),
    )
    .limit(1);
  return row?.channel === "whatsapp";
}

function friendlyDbError(e: unknown): string {
  const message = e instanceof Error ? e.message : "Failed.";
  if (message.includes("uq_channel_connections_channel_external")) {
    return "This provider account is already connected to a business.";
  }
  return message;
}

/* ───────────────────────── Create ───────────────────────── */

export async function createChannelConnectionAction(
  teamId: string,
  input: ChannelConnectionInput,
): Promise<Result<{ id: string; warning?: string }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;

  const parsed = createChannelConnectionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const spec = await resolveChannelSpec(parsed.data.channel);
  if (!spec) return { ok: false, error: "Unknown channel." };
  const planLocked = await requireChannelPlan(g.orgId, spec.key);
  if (planLocked) return { ok: false, error: planLocked.error };
  // Telegram has its own flow (lib/channels/telegram/actions.ts): a pasted bot
  // needs its webhook registered, and the shared bot creates its row itself.
  if (spec.key === "telegram") {
    return { ok: false, error: TELEGRAM_OWN_FLOW };
  }
  // WhatsApp is connected by our team from the admin app, never by the
  // customer: this is the server-side half of the "contact support" card.
  if (spec.key === "whatsapp") {
    return { ok: false, error: WHATSAPP_VIA_SUPPORT };
  }
  const externalId = parsed.data.externalId;

  const credentials = cleanCredentials(parsed.data.credentials);
  // A team-level verify token is saved on its own, never with the connection.
  const tokenSavedApart = hasTeamVerifyToken(spec.key);
  if (tokenSavedApart) delete credentials.verifyToken;
  for (const field of spec.fields) {
    if (tokenSavedApart && field.key === "verifyToken") continue;
    if (field.required && !credentials[field.key]) {
      return { ok: false, error: `Enter the ${field.label}.` };
    }
  }

  const wabaError = validateWhatsAppWabaId(spec.key, credentials);
  if (wabaError) return { ok: false, error: wabaError };

  // One WhatsApp number per business: the team-scoped webhook URL and its
  // verify token belong to the business, so a second number would share both.
  if (spec.key === "whatsapp") {
    const [existing] = await getDb()
      .select({ id: channelConnections.id })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.teamId, g.teamId),
          eq(channelConnections.channel, "whatsapp"),
          eq(channelConnections.isActive, true),
        ),
      )
      .limit(1);
    if (existing) {
      return {
        ok: false,
        error:
          "This business already has a WhatsApp number connected. Disconnect it before connecting another.",
      };
    }
  }

  // Row id generated here so the vault name is known before insert.
  const connectionId = randomUUID();
  const vaultName = channelSecretName(g.teamId, connectionId);
  try {
    await createVaultSecret(
      vaultName,
      JSON.stringify(credentials),
      `Chat channel credentials for connection ${connectionId}`,
    );
    await getDb().insert(channelConnections).values({
      id: connectionId,
      teamId: g.teamId,
      channel: spec.key,
      externalId,
      displayName: parsed.data.displayName || null,
      wabaId: spec.key === "whatsapp" ? credentials.wabaId || null : null,
      credentials: maskCredentials(credentials),
      metadata: await auditMetadataForInsert(),
    });
    revalidatePath(INTEGRATIONS_PATH);
    const warning = await whatsAppDeliveryWarning(spec.key, credentials);
    return { ok: true, id: connectionId, warning };
  } catch (e) {
    // Don't leave an orphaned vault secret behind if the insert failed.
    await deleteVaultSecretByName(vaultName).catch(() => {});
    return { ok: false, error: friendlyDbError(e) };
  }
}

/* ─────────────────────── Webhook verify token ─────────────────────── */

/**
 * The business's verify token, saved on its own so it can be pasted into Meta
 * before any connection exists. Stored as one plain Vault secret per team +
 * channel; the worker's team-scoped handshake reads it.
 */
export async function saveChannelVerifyTokenAction(
  teamId: string,
  channel: string,
  token: string,
): Promise<Result<{ mask: string }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  if (channel === "whatsapp") return { ok: false, error: WHATSAPP_VIA_SUPPORT };
  if (!hasTeamVerifyToken(channel)) {
    return { ok: false, error: "This channel doesn't use a verify token." };
  }

  const value = typeof token === "string" ? token.trim() : "";
  const problem = verifyTokenProblem(value);
  if (problem) return { ok: false, error: problem };

  const vaultName = channelVerifyTokenSecretName(g.teamId, channel);
  try {
    // vault.create_secret fails on an existing name — replace by delete + create.
    await deleteVaultSecretByName(vaultName);
    await createVaultSecret(
      vaultName,
      value,
      `Webhook verify token for ${channel} (team ${g.teamId})`,
    );
    return { ok: true, mask: `…${value.slice(-4)}` };
  } catch (e) {
    return { ok: false, error: friendlyDbError(e) };
  }
}

/** Whether the business has a verify token saved, and its `…last4` mask. */
export async function getChannelVerifyTokenStatusAction(
  teamId: string,
  channel: string,
): Promise<Result<{ saved: boolean; mask: string | null }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  if (!hasTeamVerifyToken(channel)) return { ok: true, saved: false, mask: null };
  try {
    const value = await getVaultSecretByName(
      channelVerifyTokenSecretName(g.teamId, channel),
    );
    return value
      ? { ok: true, saved: true, mask: `…${value.slice(-4)}` }
      : { ok: true, saved: false, mask: null };
  } catch (e) {
    return { ok: false, error: friendlyDbError(e) };
  }
}

/* ───────────────────────── Update ───────────────────────── */

export async function updateChannelConnectionAction(
  teamId: string,
  connectionId: string,
  input: Omit<ChannelConnectionInput, "channel">,
): Promise<Result<{ warning?: string }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;

  const parsed = updateChannelConnectionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const db = getDb();
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, connectionId),
        eq(channelConnections.teamId, g.teamId),
      ),
    )
    .limit(1);
  if (!row) return { ok: false, error: "Connection not found." };
  if (row.channel === "whatsapp") {
    return { ok: false, error: WHATSAPP_VIA_SUPPORT };
  }
  const planLocked = await requireChannelPlan(g.orgId, row.channel);
  if (planLocked) return { ok: false, error: planLocked.error };
  if (row.channel === "telegram") {
    return {
      ok: false,
      error:
        "To change the Telegram bot or account, disconnect it and connect it again.",
    };
  }

  const externalId = parsed.data.externalId || row.externalId;
  const vaultName = channelSecretName(g.teamId, row.id);

  // Merge: provided non-empty values override, everything else keeps the
  // saved secret. Vault is the source of truth; the row only has the mask.
  const saved = await getVaultSecretByName(vaultName);
  let existing: Record<string, string> = {};
  if (saved) {
    try {
      const parsed: unknown = JSON.parse(saved);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = cleanCredentials(parsed as Record<string, string>);
      }
    } catch {
      existing = {};
    }
  }
  const credentials = {
    ...existing,
    ...cleanCredentials(parsed.data.credentials),
  };

  // Required fields are checked against the MERGED map, so leaving a secret
  // blank to keep the saved one still passes — but a row that predates a field
  // becoming required (e.g. the Meta appSecret) has to be completed before it
  // can be saved again.
  // Only hand-entered ('manual') rows have per-connection credential fields to
  // validate. Provider-managed rows (nango / dualhook / meta_embedded) derive
  // their tokens, so skip the required-field loop for them.
  const spec =
    row.authProvider === "manual" ? await resolveChannelSpec(row.channel) : null;
  for (const field of spec?.fields ?? []) {
    if (hasTeamVerifyToken(row.channel) && field.key === "verifyToken") continue;
    if (field.required && !credentials[field.key]) {
      return { ok: false, error: `Enter the ${field.label}.` };
    }
  }

  // Only manual rows own their credentials; a provider-managed WhatsApp row
  // keeps the waba_id its provisioning flow wrote.
  const manualWhatsApp = row.channel === "whatsapp" && row.authProvider === "manual";
  if (manualWhatsApp) {
    const wabaError = validateWhatsAppWabaId(row.channel, credentials);
    if (wabaError) return { ok: false, error: wabaError };
  }

  try {
    // vault.create_secret fails on an existing name — replace atomically enough
    // for a per-row secret: delete first, then recreate.
    await deleteVaultSecretByName(vaultName);
    await createVaultSecret(
      vaultName,
      JSON.stringify(credentials),
      `Chat channel credentials for connection ${row.id}`,
    );
    await db
      .update(channelConnections)
      .set({
        externalId,
        displayName: parsed.data.displayName || null,
        ...(manualWhatsApp ? { wabaId: credentials.wabaId || null } : {}),
        credentials: maskCredentials(credentials),
        updatedAt: new Date(),
        metadata: await auditMetadataPatch(
          channelConnections.metadata,
          "updated",
        ),
      })
      .where(
        and(
          eq(channelConnections.id, row.id),
          eq(channelConnections.teamId, g.teamId),
        ),
      );
    revalidatePath(INTEGRATIONS_PATH);
    const warning = manualWhatsApp
      ? await whatsAppDeliveryWarning(row.channel, credentials)
      : undefined;
    return { ok: true, warning };
  } catch (e) {
    return { ok: false, error: friendlyDbError(e) };
  }
}

/* ─────────────────── Nango OAuth connect (Auth only) ───────────────────
 * OAuth-able channels (Meta: Instagram, Facebook Messenger; TikTok) can connect
 * via Nango-hosted OAuth instead of pasting tokens. Nango only acquires +
 * refreshes the token; we derive the provider credentials server-side
 * (lib/channels/oauth-targets.ts) and mirror them into the SAME Vault secret
 * the worker already reads. Provider tokens never touch
 * the browser: the client sends only the Nango connection id and the chosen
 * target, and receives only masked data.
 */

/** Step 1: mint a short-lived Nango Connect session for the browser SDK. */
export async function startNangoChannelConnectAction(
  teamId: string,
  channel: string,
): Promise<Result<{ token: string }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  if (!isNangoConfigured()) {
    return { ok: false, error: "OAuth isn't configured for this workspace." };
  }
  const providerConfigKey = await resolveNangoProviderConfigKey(channel);
  if (!providerConfigKey) {
    return { ok: false, error: "This channel doesn't support OAuth." };
  }
  const spec = await resolveChannelSpec(channel);
  if (!spec) return { ok: false, error: "Unknown channel." };
  const planLocked = await requireChannelPlan(g.orgId, spec.key);
  if (planLocked) return { ok: false, error: planLocked.error };
  try {
    const { token } = await createNangoConnectSession({
      teamId: g.teamId,
      providerConfigKey,
    });
    return { ok: true, token };
  } catch (e) {
    // nangoFetch throws with Nango's status + response body, which is where an
    // unknown providerConfigKey or a rejected NANGO_SECRET_KEY actually shows
    // up — the user-facing string below is deliberately generic, so without
    // this the failure is invisible.
    console.error(
      "[Nango] startNangoChannelConnectAction failed",
      { teamId: g.teamId, channel, providerConfigKey },
      e,
    );
    return { ok: false, error: "Couldn't start the OAuth flow. Try again." };
  }
}

/** Step 2: list the pages / accounts the completed OAuth can connect. */
export async function listNangoTargetsAction(
  teamId: string,
  channel: string,
  nangoConnectionId: string,
): Promise<Result<{ targets: Array<{ externalId: string; name: string }> }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  const providerConfigKey = await resolveNangoProviderConfigKey(channel);
  if (!providerConfigKey) {
    return { ok: false, error: "This channel doesn't support OAuth." };
  }
  const connectionId =
    typeof nangoConnectionId === "string" ? nangoConnectionId.trim() : "";
  if (!connectionId) return { ok: false, error: "Missing OAuth connection." };
  try {
    const token = await getNangoConnectionToken(providerConfigKey, connectionId);
    if (!token) {
      return { ok: false, error: "OAuth connection not found. Try reconnecting." };
    }
    if (token.teamId && token.teamId !== g.teamId) {
      return {
        ok: false,
        error: "This OAuth connection belongs to another workspace.",
      };
    }
    // Targets carry only id + label — provider tokens never reach the browser.
    const targets = await listOAuthTargets(channel, token);
    if (targets.length === 0) {
      return { ok: false, error: noOAuthTargetsMessage(channel) };
    }
    return { ok: true, targets };
  } catch (e) {
    // The user-facing string is generic; the provider's status + body (an
    // unsupported channel, a missing scope, a revoked token) is only here.
    console.error(
      "[Nango] listNangoTargetsAction failed",
      { teamId: g.teamId, channel, providerConfigKey },
      e,
    );
    return { ok: false, error: "Couldn't load your accounts. Try again." };
  }
}

/** Step 3: derive the credentials server-side, mirror to Vault, upsert the row. */
export async function finalizeNangoChannelConnectAction(
  teamId: string,
  input: {
    channel: string;
    nangoConnectionId: string;
    externalId: string;
    displayName?: string;
  },
): Promise<Result<{ id: string }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;

  const parsed = finalizeNangoChannelSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }
  const { channel, nangoConnectionId, externalId, displayName } = parsed.data;

  if (!isNangoConfigured()) {
    return { ok: false, error: "OAuth isn't configured for this workspace." };
  }
  const providerConfigKey = await resolveNangoProviderConfigKey(channel);
  if (!providerConfigKey) {
    return { ok: false, error: "This channel doesn't support OAuth." };
  }
  const spec = await resolveChannelSpec(channel);
  if (!spec) return { ok: false, error: "Unknown channel." };
  const planLocked = await requireChannelPlan(g.orgId, spec.key);
  if (planLocked) return { ok: false, error: planLocked.error };

  let derived;
  try {
    derived = await deriveNangoChannelCredentials(
      channel,
      providerConfigKey,
      nangoConnectionId,
      externalId,
    );
  } catch {
    return { ok: false, error: "Couldn't reach the provider. Try again." };
  }
  if (!derived) {
    return {
      ok: false,
      error: "That account is no longer accessible. Reconnect and try again.",
    };
  }
  if (derived.teamId && derived.teamId !== g.teamId) {
    return {
      ok: false,
      error: "This OAuth connection belongs to another workspace.",
    };
  }

  // Start webhook delivery (Meta: subscribe our app to the Page) BEFORE saving,
  // so a connection that exists is one that actually receives DMs/comments —
  // OAuth alone delivers nothing.
  try {
    const activated = await activateNangoChannelTarget(
      channel,
      providerConfigKey,
      nangoConnectionId,
      derived.externalId,
    );
    if (!activated) {
      return { ok: false, error: "OAuth connection not found. Try reconnecting." };
    }
  } catch (e) {
    console.error(
      "[Nango] webhook activation failed",
      { teamId: g.teamId, channel, externalId: derived.externalId },
      e,
    );
    return {
      ok: false,
      error: `Couldn't turn on message delivery for that ${spec.name} account. Reconnect and allow every permission requested, then try again.`,
    };
  }

  const credentials = cleanCredentials(derived.credentials);
  const db = getDb();

  // The chat worker verifies this row's webhooks with the platform app secret
  // in Vault and rejects them while it's absent, so make sure it's there before
  // the first message can arrive. Best-effort: the 6-hourly cron re-syncs, and a
  // Nango hiccup here must not block the connect itself.
  await syncChannelAppSecret(channel).catch((e) => {
    console.error("[Nango] platform app secret sync failed", { channel }, e);
  });

  // Upgrade an existing (manual or prior) connection for the same account, or
  // create a fresh row. externalId is the derived routing key, not user input.
  const [existing] = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.teamId, g.teamId),
        eq(channelConnections.channel, spec.key),
        eq(channelConnections.externalId, derived.externalId),
      ),
    )
    .limit(1);

  try {
    if (existing) {
      const vaultName = channelSecretName(g.teamId, existing.id);
      await deleteVaultSecretByName(vaultName);
      await createVaultSecret(
        vaultName,
        JSON.stringify(credentials),
        `Chat channel credentials for connection ${existing.id}`,
      );
      await db
        .update(channelConnections)
        .set({
          displayName: displayName || null,
          isActive: true,
          authProvider: "nango",
          nangoConnectionId,
          nangoProviderConfigKey: providerConfigKey,
          credentials: maskCredentials(credentials),
          updatedAt: new Date(),
          metadata: await auditMetadataPatch(
            channelConnections.metadata,
            "updated",
          ),
        })
        .where(
          and(
            eq(channelConnections.id, existing.id),
            eq(channelConnections.teamId, g.teamId),
          ),
        );
      revalidatePath(INTEGRATIONS_PATH);
      return { ok: true, id: existing.id };
    }

    const connectionId = randomUUID();
    const vaultName = channelSecretName(g.teamId, connectionId);
    await createVaultSecret(
      vaultName,
      JSON.stringify(credentials),
      `Chat channel credentials for connection ${connectionId}`,
    );
    try {
      await getDb().insert(channelConnections).values({
        id: connectionId,
        teamId: g.teamId,
        channel: spec.key,
        externalId: derived.externalId,
        displayName: displayName || null,
        authProvider: "nango",
        nangoConnectionId,
        nangoProviderConfigKey: providerConfigKey,
        credentials: maskCredentials(credentials),
        metadata: await auditMetadataForInsert(),
      });
    } catch (e) {
      await deleteVaultSecretByName(vaultName).catch(() => {});
      throw e;
    }
    revalidatePath(INTEGRATIONS_PATH);
    return { ok: true, id: connectionId };
  } catch (e) {
    return { ok: false, error: friendlyDbError(e) };
  }
}

/* ───────────────────────── Toggle ───────────────────────── */

export async function toggleChannelConnectionAction(
  teamId: string,
  connectionId: string,
  active: boolean,
): Promise<Result> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  if (await isWhatsAppConnection(g.teamId, connectionId)) {
    return { ok: false, error: WHATSAPP_VIA_SUPPORT };
  }
  // Plan gate: bringing a channel back ON needs the plan; switching it off is
  // always allowed so a downgraded business can wind down what it has.
  if (active) {
    const [conn] = await getDb()
      .select({ channel: channelConnections.channel })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.id, connectionId),
          eq(channelConnections.teamId, g.teamId),
        ),
      )
      .limit(1);
    if (conn) {
      const planLocked = await requireChannelPlan(g.orgId, conn.channel);
      if (planLocked) return { ok: false, error: planLocked.error };
    }
  }
  try {
    const updated = await getDb()
      .update(channelConnections)
      .set({
        isActive: active,
        updatedAt: new Date(),
        metadata: await auditMetadataPatch(
          channelConnections.metadata,
          "updated",
        ),
      })
      .where(
        and(
          eq(channelConnections.id, connectionId),
          eq(channelConnections.teamId, g.teamId),
        ),
      )
      .returning({ id: channelConnections.id });
    if (updated.length === 0) return { ok: false, error: "Connection not found." };
    revalidatePath(INTEGRATIONS_PATH);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: friendlyDbError(e) };
  }
}

/* ───────────────────────── Delete ───────────────────────── */

export async function deleteChannelConnectionAction(
  teamId: string,
  connectionId: string,
): Promise<Result> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  if (await isWhatsAppConnection(g.teamId, connectionId)) {
    return { ok: false, error: WHATSAPP_VIA_SUPPORT };
  }
  const db = getDb();
  try {
    const [deleted] = await db
      .delete(channelConnections)
      .where(
        and(
          eq(channelConnections.id, connectionId),
          eq(channelConnections.teamId, g.teamId),
        ),
      )
      .returning({
        id: channelConnections.id,
        channel: channelConnections.channel,
        externalId: channelConnections.externalId,
        authProvider: channelConnections.authProvider,
        provisioningRef: channelConnections.provisioningRef,
        nangoConnectionId: channelConnections.nangoConnectionId,
        nangoProviderConfigKey: channelConnections.nangoProviderConfigKey,
      });
    if (!deleted) return { ok: false, error: "Connection not found." };
    // Telegram: remove an own bot's webhook (needs its token, so before the
    // Vault secret goes) or detach a Telegram Business account. Best-effort.
    if (deleted.channel === "telegram") {
      await releaseTelegramConnection({
        teamId: g.teamId,
        connectionId: deleted.id,
        authProvider: deleted.authProvider,
        externalId: deleted.externalId,
      });
    }
    await deleteVaultSecretByName(channelSecretName(g.teamId, deleted.id));

    // Dualhook-onboarded WhatsApp: tell Dualhook to drop the WABA subscription so
    // we stop receiving webhooks for a number that's no longer connected.
    // Best-effort — never fail the disconnect on a provider cleanup error.
    if (deleted.authProvider === "dualhook") {
      const { releaseDualhookConnection } = await import("./dualhook/connection");
      await releaseDualhookConnection(deleted.provisioningRef).catch(() => {});
    }

    // Tear down the Nango connection too — but only once its LAST page/account
    // is gone (one Meta login can back several rows sharing a connection id).
    // Best-effort: never fail the disconnect on a Nango cleanup error.
    if (deleted.nangoConnectionId && deleted.nangoProviderConfigKey) {
      const siblings = await db
        .select({ id: channelConnections.id })
        .from(channelConnections)
        .where(eq(channelConnections.nangoConnectionId, deleted.nangoConnectionId))
        .limit(1);
      if (siblings.length === 0) {
        await deleteNangoConnection(
          deleted.nangoProviderConfigKey,
          deleted.nangoConnectionId,
        ).catch(() => {});
      }
    }

    revalidatePath(INTEGRATIONS_PATH);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: friendlyDbError(e) };
  }
}

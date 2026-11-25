"use server";

import { randomUUID } from "node:crypto";

import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import {
  auditMetadataForInsert,
  auditMetadataPatch,
} from "@/lib/audit/metadata";
import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import { requireChannelPlan } from "@/lib/integrations/catalog";
import {
  channelSecretName,
  createVaultSecret,
  deleteVaultSecretByName,
  getVaultSecretByName,
} from "@/lib/integrations/vault";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  exchangeEmbeddedSignupCode,
  generateTwoStepPin,
  isMetaEmbeddedConfigured,
  listWabaPhoneNumbers,
  MetaEmbeddedError,
  metaAppId,
  metaEmbeddedConfigId,
  PHONE_NUMBER_ID_PATTERN,
  registerPhoneNumber,
  subscribeAppToWaba,
  unsubscribeAppFromWaba,
} from "./meta-embedded";
import { metaGraphVersion } from "./meta-oauth";
import { WABA_ID_PATTERN } from "./whatsapp-subscribe";

/**
 * Customer-driven WhatsApp onboarding through OUR Meta app (auth_mode
 * `meta_embedded`, Embedded Signup). The popup runs in the browser; these
 * actions do everything that needs a secret:
 *
 *   getWhatsAppEmbeddedSignupConfigAction   what the popup needs (app id,
 *      config id) or `configured: false`.
 *   finalizeWhatsAppEmbeddedSignupAction    exchange the code, verify the
 *      number belongs to the WABA, subscribe our app, register the number, then
 *      store the token in Vault and write the row.
 *   disconnectWhatsAppEmbeddedAction        unsubscribe the WABA and remove the
 *      row + secret.
 *
 * The result is an ordinary channel_connections row (auth_provider
 * 'meta_embedded', provider 'meta_cloud', external_id = phone_number_id) whose
 * Vault secret `channel_<team>_<connection>` holds
 * `{ accessToken, phoneNumberId, wabaId, twoStepPin, graphVersion }`. Inbound
 * webhooks reach the worker's shared /channels/whatsapp URL and are verified
 * with META_APP_SECRET — the chat worker needs no per-tenant credentials.
 */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const INTEGRATIONS_PATH = "/dashboard/settings/integrations";
const NOT_CONFIGURED =
  "WhatsApp setup isn't available right now. Please contact support.";
const BLOCKED =
  "This business already has a WhatsApp number connected. Disconnect it before connecting another.";
const MANAGED_BY_SUPPORT =
  "This WhatsApp connection is managed by our team. Please contact support to change or disconnect it.";
const NUMBER_TAKEN = "This WhatsApp number is already connected to another business.";

async function teamGuard(
  teamId: string,
): Promise<Result<{ teamId: string; orgId: string }>> {
  await assertPermissionSlug("settings.manage");
  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };
  const planLocked = await requireChannelPlan(scope.orgId, "whatsapp");
  if (planLocked) return { ok: false, error: planLocked.error };
  return { ok: true, teamId: scope.teamId, orgId: scope.orgId };
}

function last4(value: string): string {
  return `…${value.slice(-4)}`;
}

async function readSecret(
  teamId: string,
  connectionId: string,
): Promise<Record<string, string>> {
  const raw = await getVaultSecretByName(channelSecretName(teamId, connectionId));
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      );
    }
  } catch {
    // fall through
  }
  return {};
}

export type WhatsAppEmbeddedSignupConfig =
  | { configured: false }
  | { configured: true; appId: string; configId: string; graphVersion: string };

/** What the popup needs. Nothing here is secret: both ids are public in the page. */
export async function getWhatsAppEmbeddedSignupConfigAction(
  teamId: string,
): Promise<Result<WhatsAppEmbeddedSignupConfig>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  const appId = metaAppId();
  const configId = metaEmbeddedConfigId();
  if (!isMetaEmbeddedConfigured() || !appId || !configId) {
    return { ok: true, configured: false };
  }
  return {
    ok: true,
    configured: true,
    appId,
    configId,
    graphVersion: metaGraphVersion(),
  };
}

export async function finalizeWhatsAppEmbeddedSignupAction(
  teamId: string,
  input: { code: string; wabaId: string; phoneNumberId: string },
): Promise<Result<{ id: string; displayName: string | null }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  if (!isMetaEmbeddedConfigured()) return { ok: false, error: NOT_CONFIGURED };

  const code = typeof input?.code === "string" ? input.code.trim() : "";
  const wabaId = typeof input?.wabaId === "string" ? input.wabaId.trim() : "";
  const phoneNumberId =
    typeof input?.phoneNumberId === "string" ? input.phoneNumberId.trim() : "";
  if (!code || code.length > 2048) {
    return { ok: false, error: "The Meta signup didn't finish. Please start again." };
  }
  if (!WABA_ID_PATTERN.test(wabaId) || !PHONE_NUMBER_ID_PATTERN.test(phoneNumberId)) {
    return {
      ok: false,
      error: "Meta didn't say which WhatsApp number was added. Please start again.",
    };
  }

  const db = getDb();

  // One WhatsApp number per business. Re-running signup for the SAME number
  // upgrades that row in place; any other active row blocks.
  const teamRows = await db
    .select({
      id: channelConnections.id,
      externalId: channelConnections.externalId,
      authProvider: channelConnections.authProvider,
      isActive: channelConnections.isActive,
    })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.teamId, g.teamId),
        eq(channelConnections.channel, "whatsapp"),
      ),
    );
  if (teamRows.some((r) => r.isActive && r.externalId !== phoneNumberId)) {
    return { ok: false, error: BLOCKED };
  }
  const existing = teamRows.find((r) => r.externalId === phoneNumberId) ?? null;

  // Refuse before any write on Meta's side when another business owns the number.
  const [taken] = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.channel, "whatsapp"),
        eq(channelConnections.externalId, phoneNumberId),
        ne(channelConnections.teamId, g.teamId),
      ),
    )
    .limit(1);
  if (taken) return { ok: false, error: NUMBER_TAKEN };

  let accessToken: string;
  let numberLabel: string | null = null;
  const pin = existing
    ? ((await readSecret(g.teamId, existing.id)).twoStepPin ?? generateTwoStepPin())
    : generateTwoStepPin();
  try {
    accessToken = await exchangeEmbeddedSignupCode(code);

    // The ids came from the browser; trust only what this token can see.
    const numbers = await listWabaPhoneNumbers(wabaId, accessToken);
    const picked = numbers.find((n) => n.id === phoneNumberId);
    if (!picked) {
      return {
        ok: false,
        error: "That number isn't on the WhatsApp account you connected. Please start again.",
      };
    }
    numberLabel = picked.verifiedName
      ? `${picked.verifiedName}${picked.displayPhoneNumber ? ` (${picked.displayPhoneNumber})` : ""}`
      : picked.displayPhoneNumber;

    // Delivery first, then the number: a connection that exists should be one
    // that receives messages.
    await subscribeAppToWaba(wabaId, accessToken);
    await registerPhoneNumber(phoneNumberId, accessToken, pin);
  } catch (e) {
    if (e instanceof MetaEmbeddedError) return { ok: false, error: e.message };
    console.error("[meta-embedded] finalize failed", e);
    return { ok: false, error: "Something went wrong connecting WhatsApp. Please try again." };
  }

  const secret: Record<string, string> = {
    accessToken,
    phoneNumberId,
    wabaId,
    twoStepPin: pin,
    graphVersion: metaGraphVersion(),
  };
  // The PIN is a credential: it stays in Vault and is not mirrored, even masked.
  const masked = {
    accessToken: last4(accessToken),
    phoneNumberId,
    wabaId,
  };

  const connectionId = existing?.id ?? randomUUID();
  const vaultName = channelSecretName(g.teamId, connectionId);
  try {
    await deleteVaultSecretByName(vaultName).catch(() => {});
    await createVaultSecret(
      vaultName,
      JSON.stringify(secret),
      `WhatsApp Embedded Signup credentials for connection ${connectionId}`,
    );

    if (existing) {
      await db
        .update(channelConnections)
        .set({
          displayName: numberLabel,
          isActive: true,
          authProvider: "meta_embedded",
          provider: "meta_cloud",
          wabaId,
          credentials: masked,
          updatedAt: new Date(),
          metadata: await auditMetadataPatch(channelConnections.metadata, "updated"),
        })
        .where(
          and(
            eq(channelConnections.id, existing.id),
            eq(channelConnections.teamId, g.teamId),
          ),
        );
    } else {
      try {
        await db.insert(channelConnections).values({
          id: connectionId,
          teamId: g.teamId,
          channel: "whatsapp",
          externalId: phoneNumberId,
          displayName: numberLabel,
          authProvider: "meta_embedded",
          provider: "meta_cloud",
          wabaId,
          credentials: masked,
          metadata: await auditMetadataForInsert(),
        });
      } catch (e) {
        await deleteVaultSecretByName(vaultName).catch(() => {});
        throw e;
      }
    }
  } catch (e) {
    console.error("[meta-embedded] saving the connection failed", e);
    const message = e instanceof Error ? e.message : "";
    return {
      ok: false,
      error: message.includes("uq_channel_connections_channel_external")
        ? NUMBER_TAKEN
        : "WhatsApp was set up with Meta but we couldn't save it. Please try again.",
    };
  }

  revalidatePath(INTEGRATIONS_PATH);
  return { ok: true, id: connectionId, displayName: numberLabel };
}

/**
 * Remove the team's Embedded Signup connection: stop Meta's delivery for the
 * WABA (unless another row of ours still uses it), then delete the Vault
 * secret and the row.
 */
export async function disconnectWhatsAppEmbeddedAction(
  teamId: string,
): Promise<Result> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  try {
    const db = getDb();
    const rows = await db
      .select({
        id: channelConnections.id,
        authProvider: channelConnections.authProvider,
        wabaId: channelConnections.wabaId,
      })
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.teamId, g.teamId),
          eq(channelConnections.channel, "whatsapp"),
        ),
      );
    const row = rows.find((r) => r.authProvider === "meta_embedded") ?? null;
    if (!row) {
      return {
        ok: false,
        error: rows.length > 0 ? MANAGED_BY_SUPPORT : "There is no WhatsApp connection to disconnect.",
      };
    }

    if (row.wabaId) {
      const [sibling] = await db
        .select({ id: channelConnections.id })
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.wabaId, row.wabaId),
            ne(channelConnections.id, row.id),
          ),
        )
        .limit(1);
      if (!sibling) {
        // Best-effort: never fail the disconnect on Meta's side — the row and
        // token go either way, so nothing of ours can act on the WABA again.
        const { accessToken } = await readSecret(g.teamId, row.id);
        if (accessToken) {
          await unsubscribeAppFromWaba(row.wabaId, accessToken).catch((e) => {
            console.error("[meta-embedded] unsubscribe on disconnect failed", e);
          });
        }
      }
    }

    await deleteVaultSecretByName(channelSecretName(g.teamId, row.id)).catch(() => {});
    await db
      .delete(channelConnections)
      .where(
        and(eq(channelConnections.id, row.id), eq(channelConnections.teamId, g.teamId)),
      );
    revalidatePath(INTEGRATIONS_PATH);
    return { ok: true };
  } catch (e) {
    console.error("[meta-embedded] disconnect failed", e);
    return { ok: false, error: "Couldn't disconnect. Please try again." };
  }
}

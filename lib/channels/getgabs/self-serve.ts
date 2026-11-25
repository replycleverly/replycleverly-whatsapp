"use server";

import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import { auditMetadataForInsert } from "@/lib/audit/metadata";
import { getAuthUser } from "@/lib/auth/user";
import { getDb } from "@/lib/db";
import { channelConnections, teams } from "@/lib/db/schema";
import { requireChannelPlan } from "@/lib/integrations/catalog";
import {
  channelSecretName,
  createVaultSecret,
  deleteVaultSecretByName,
  getVaultSecretByName,
} from "@/lib/integrations/vault";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  createApiKey,
  createUser,
  GetgabsError,
  saveWebhookUrl,
} from "./client";
import { isGetgabsConfigured } from "./config";
import {
  digitsOnly,
  validateBusinessName,
  validateCountryCode,
  validateEmail,
  validateMobile,
} from "./validation";
import { getgabsWebhookUrl } from "./webhook-url";

/**
 * Customer-driven WhatsApp onboarding through GetGabs (auth_mode
 * `getgabs_self_serve`). Three resumable steps:
 *
 *   1. startGetgabsSelfServeAction   create the GetGabs account and an API key,
 *      store both in Vault, leave the connection INACTIVE.
 *   2. /api/integrations/getgabs/onboarding   opens GetGabs' Meta (WABA) signup
 *      in a new tab. The one step with no API; the customer completes it.
 *   3. finishGetgabsSelfServeAction   register the webhook. A 404 means step 2
 *      is not done yet. On success the connection goes live.
 *
 * The result is an ordinary channel_connections row (auth_provider 'manual',
 * provider 'getgabs') whose Vault secret `channel_<team>_<connection>` holds
 * `{ platformToken, apiKey }` — the shape the chat worker and the admin app
 * already use. The platformToken is admin-equivalent: it never leaves the
 * server, is never logged, and the row keeps only a `…last4` mask.
 */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

export type GetgabsSelfServeState =
  | { state: "none" }
  | { state: "awaiting_waba" }
  | { state: "connected" };

type Secrets = { platformToken?: string; apiKey?: string };

const INTEGRATIONS_PATH = "/dashboard/settings/integrations";
const NOT_CONFIGURED = "WhatsApp setup isn't available right now. Please contact support.";
const OTHER_PROVIDER =
  "This business already has a WhatsApp number connected. Disconnect it before connecting another.";

const OTHER_PROVIDER_MANAGED =
  "This WhatsApp connection is managed by our team. Please contact support to change or disconnect it.";
const NOTHING_TO_DISCONNECT = "There is no WhatsApp connection to disconnect.";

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

async function loadRows(teamId: string) {
  return getDb()
    .select({
      id: channelConnections.id,
      provider: channelConnections.provider,
      isActive: channelConnections.isActive,
    })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.teamId, teamId),
        eq(channelConnections.channel, "whatsapp"),
      ),
    );
}

/** The team's GetGabs row (if any), and whether a different WhatsApp row blocks one. */
async function loadGetgabsRow(teamId: string) {
  const rows = await loadRows(teamId);
  const row = rows.find((r) => r.provider === "getgabs") ?? null;
  const blocked = rows.some((r) => r.provider !== "getgabs" && r.isActive);
  return { row, blocked };
}

async function readSecrets(teamId: string, connectionId: string): Promise<Secrets> {
  const raw = await getVaultSecretByName(channelSecretName(teamId, connectionId));
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const { platformToken, apiKey } = parsed as Record<string, unknown>;
      return {
        platformToken: typeof platformToken === "string" ? platformToken : undefined,
        apiKey: typeof apiKey === "string" ? apiKey : undefined,
      };
    }
  } catch {
    // fall through
  }
  return {};
}

/** Write the Vault secret and the connection row together; undo the secret if the row fails. */
async function persist(
  teamId: string,
  existingId: string | null,
  secrets: Secrets,
  state: "awaiting_waba" | "connected",
): Promise<string> {
  const connectionId = existingId ?? randomUUID();
  const vaultName = channelSecretName(teamId, connectionId);
  const masked: Record<string, string> = {};
  if (secrets.apiKey) masked.apiKey = last4(secrets.apiKey);
  const active = state === "connected";

  await deleteVaultSecretByName(vaultName).catch(() => {});
  await createVaultSecret(
    vaultName,
    JSON.stringify(secrets),
    `GetGabs WhatsApp credentials for connection ${connectionId}`,
  );

  try {
    if (existingId) {
      await getDb()
        .update(channelConnections)
        .set({
          isActive: active,
          credentials: masked,
          metadata: sql`coalesce(${channelConnections.metadata}, '{}'::jsonb) || ${JSON.stringify({ getgabs: { state } })}::jsonb`,
          updatedAt: new Date(),
        })
        .where(eq(channelConnections.id, existingId));
    } else {
      await getDb()
        .insert(channelConnections)
        .values({
          id: connectionId,
          teamId,
          channel: "whatsapp",
          externalId: `getgabs_${teamId}`,
          authProvider: "manual",
          provider: "getgabs",
          isActive: active,
          credentials: masked,
          metadata: {
            ...(await auditMetadataForInsert()),
            getgabs: { state },
          },
        });
    }
  } catch (e) {
    if (!existingId) await deleteVaultSecretByName(vaultName).catch(() => {});
    throw e;
  }
  return connectionId;
}

/**
 * What the server log records for a failed GetGabs call. The customer only ever
 * sees the generic text from {@link failMessage}, so this is the sole place the
 * HTTP status and GetGabs' own reply survive. Long opaque strings (the 30-char
 * signup secret, 64/100-char tokens, an API key) are redacted before logging.
 */
function describeFailure(e: unknown): string {
  if (!(e instanceof Error)) return "error";
  if (!(e instanceof GetgabsError)) return e.name;
  const detail = e.message.replace(/[A-Za-z0-9_-]{24,}/g, "[redacted]").slice(0, 400);
  return `GetgabsError status=${e.status ?? "none"} customerFacing=${e.customerFacing}: ${detail}`;
}

function failMessage(e: unknown): string {
  if (e instanceof GetgabsError) {
    // GetGabs' own message is safe for the customer only when it says so;
    // anything else (an HTML page, a status line) stays in the server log.
    if (e.customerFacing) return e.message;
    if (e.status === 429) return "Too many attempts. Wait a minute and try again.";
    return "We couldn't reach WhatsApp setup just now. Please try again.";
  }
  return "Something went wrong. Please try again.";
}

/** Where the team is in the flow. Safe to call from the connect panel on open. */
export async function getGetgabsSelfServeStateAction(
  teamId: string,
): Promise<Result<GetgabsSelfServeState>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  const { row } = await loadGetgabsRow(g.teamId);
  if (!row) return { ok: true, state: "none" };
  return { ok: true, state: row.isActive ? "connected" : "awaiting_waba" };
}

/**
 * Who the GetGabs account will be created for: the signed-in user's email and
 * the business's name. Nothing is typed in, so nothing can be spoofed from the
 * browser — both come from the server's own records.
 */
async function resolveAccountIdentity(
  teamId: string,
): Promise<Result<{ name: string; email: string }>> {
  const user = await getAuthUser();
  if (!user?.email) return { ok: false, error: "You must be signed in." };
  const [team] = await getDb()
    .select({ name: teams.name })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);
  if (!team) return { ok: false, error: "Business not found." };

  const name = team.name.trim().slice(0, 100);
  const email = user.email.trim().toLowerCase();
  const problem = validateBusinessName(name) ?? validateEmail(email);
  if (problem) return { ok: false, error: problem };
  return { ok: true, name, email };
}

/** What step 1 will use, for the panel to show before the customer confirms. */
export async function getGetgabsAccountIdentityAction(
  teamId: string,
): Promise<Result<{ name: string; email: string }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  return resolveAccountIdentity(g.teamId);
}

/**
 * Step 1 — create the GetGabs account and API key. Resumes a half-done run.
 *
 * GetGabs requires the owner's mobile for a new account (HTTP 400 "Phone number
 * is required" / "Country code is required" without it), so the customer types
 * it in the form. `contact` is only read when the account is actually created;
 * a resume that already holds the account token never needs it.
 */
export async function startGetgabsSelfServeAction(
  teamId: string,
  contact: { countryCode: string; phone: string },
): Promise<Result<{ state: GetgabsSelfServeState["state"] }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  if (!isGetgabsConfigured()) return { ok: false, error: NOT_CONFIGURED };

  const identity = await resolveAccountIdentity(g.teamId);
  if (!identity.ok) return identity;
  const { name, email } = identity;

  try {
    const { row, blocked } = await loadGetgabsRow(g.teamId);
    if (blocked) return { ok: false, error: OTHER_PROVIDER };
    if (row?.isActive) {
      return { ok: false, error: "WhatsApp is already connected for this business." };
    }

    let secrets: Secrets = row ? await readSecrets(g.teamId, row.id) : {};
    let connectionId = row?.id ?? null;

    // 1a. The account. Skipped on a resume — creating it again would hit
    // "already registered" and look like an email-verification case.
    if (!secrets.platformToken) {
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 16) || "team";
      const username = `${slug}${randomUUID().replace(/-/g, "").slice(0, 6)}`;
      // The same rules the browser form shows, re-checked here: this is the
      // authoritative gate, and GetGabs rejects a malformed number with a 400.
      const contactError =
        validateCountryCode(contact?.countryCode ?? "") ??
        validateMobile(contact?.phone ?? "", contact?.countryCode ?? "");
      if (contactError) return { ok: false, error: contactError };
      const created = await createUser({
        name,
        username,
        email,
        countrycode: digitsOnly(contact.countryCode),
        phone: digitsOnly(contact.phone),
      });
      if (created.emailVerificationNeeded) {
        // The email already belongs to a native GetGabs account, so we were
        // handed THAT account's token. It is not ours to use — save nothing.
        return {
          ok: false,
          error:
            "That email already has a WhatsApp Business account. Use a different email for this business.",
        };
      }
      secrets = { platformToken: created.platformToken };
      // Persist before the next call so a failure there resumes, not recreates.
      connectionId = await persist(g.teamId, connectionId, secrets, "awaiting_waba");
    }

    // 1b. The API key — shown once by GetGabs, so it is stored immediately.
    if (!secrets.apiKey) {
      const apiKey = await createApiKey(
        secrets.platformToken as string,
        `ReplyCleverly ${g.teamId.slice(0, 8)}`,
      );
      secrets = { ...secrets, apiKey };
      await persist(g.teamId, connectionId, secrets, "awaiting_waba");
    }

    revalidatePath(INTEGRATIONS_PATH);
    return { ok: true, state: "awaiting_waba" };
  } catch (e) {
    console.error("[getgabs] self-serve start failed", describeFailure(e));
    return { ok: false, error: failMessage(e) };
  }
}

/** Step 3 — register the webhook and go live. */
export async function finishGetgabsSelfServeAction(
  teamId: string,
): Promise<Result<{ state: GetgabsSelfServeState["state"] }>> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  const webhookUrl = getgabsWebhookUrl(g.teamId);
  if (!webhookUrl) return { ok: false, error: NOT_CONFIGURED };

  try {
    const { row } = await loadGetgabsRow(g.teamId);
    const secrets = row ? await readSecrets(g.teamId, row.id) : {};
    if (!row || !secrets.apiKey) {
      return { ok: false, error: "Create your WhatsApp account first." };
    }

    try {
      await saveWebhookUrl(secrets.apiKey, webhookUrl);
    } catch (e) {
      if (e instanceof GetgabsError && e.status === 404) {
        return {
          ok: false,
          error:
            "The WhatsApp signup with Meta isn't finished yet. Complete it in the other tab, then try again.",
        };
      }
      throw e;
    }

    await persist(g.teamId, row.id, secrets, "connected");
    revalidatePath(INTEGRATIONS_PATH);
    return { ok: true, state: "connected" };
  } catch (e) {
    console.error("[getgabs] self-serve finish failed", describeFailure(e));
    return { ok: false, error: failMessage(e) };
  }
}

/**
 * Remove the team's GetGabs connection and its Vault secret so it can start
 * over. The GetGabs account itself stays: it is the customer's own.
 */
export async function disconnectGetgabsSelfServeAction(
  teamId: string,
): Promise<Result> {
  const g = await teamGuard(teamId);
  if (!g.ok) return g;
  try {
    const { row, blocked } = await loadGetgabsRow(g.teamId);
    // Never report a disconnect that removed nothing: a team connected another
    // way has no GetGabs row, and its connection is still live.
    if (!row) return { ok: false, error: blocked ? OTHER_PROVIDER_MANAGED : NOTHING_TO_DISCONNECT };
    await deleteVaultSecretByName(channelSecretName(g.teamId, row.id)).catch(() => {});
    const removed = await getDb()
      .delete(channelConnections)
      .where(eq(channelConnections.id, row.id))
      .returning({ id: channelConnections.id });
    if (removed.length === 0) return { ok: false, error: NOTHING_TO_DISCONNECT };
    revalidatePath(INTEGRATIONS_PATH);
    return { ok: true };
  } catch (e) {
    console.error("[getgabs] self-serve disconnect failed", describeFailure(e));
    return { ok: false, error: "Couldn't disconnect. Please try again." };
  }
}

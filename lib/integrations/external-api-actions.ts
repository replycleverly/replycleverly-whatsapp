"use server";

import crypto from "node:crypto";

import { and, eq, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import {
  auditMetadataForInsert,
  auditMetadataPatch,
} from "@/lib/audit/metadata";
import { logAudit } from "@/lib/audit/log";
import { getDb } from "@/lib/db";
import {
  externalApiConnections,
  externalApiOperations,
} from "@/lib/db/integrations-schema";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { getConnectionLimit } from "@/lib/integrations/limits";
import { requirePlanFeature } from "@/lib/plans/features";

import {
  MAX_OPERATIONS_PER_CONNECTION,
  validateBaseUrl,
  validateHeaders,
  validateOperation,
  type HeaderInput,
  type OperationInput,
} from "./external-api-validation";
import {
  runExternalApiTest,
  type ExternalApiTestResult,
} from "./external-api-worker";
import {
  createVaultSecret,
  deleteVaultSecretByName,
  externalApiSecretName,
} from "./vault";

/**
 * External API connections and their operations (Settings → API & Webhooks).
 *
 * Every action re-checks `settings.manage` and scopes every read and write by
 * the ACTIVE team in SQL — an id from another team is simply "not found".
 * Credentials go to Supabase Vault; rows only keep the last four characters.
 * Live execution is the chat worker's (workers/rc-widget-websocket/utils/
 * external-api.ts); the test buttons call it too, so nothing here makes an
 * outbound request to a tenant-chosen URL.
 */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

type AuthType = "NONE" | "BEARER" | "HEADER" | "BASIC";
const AUTH_TYPES: readonly AuthType[] = ["NONE", "BEARER", "HEADER", "BASIC"];
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
const PATH = "/dashboard/settings/api";

async function guard(): Promise<{
  orgId: string;
  agentId: string | null;
  teamId: string;
} | null> {
  await assertPermissionSlug("settings.manage");
  const ctx = await resolveActiveContext();
  if (!ctx?.orgId) return null;
  return { orgId: ctx.orgId, agentId: ctx.agentId ?? null, teamId: ctx.teamId };
}

const failed = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error ? e.message : "Something went wrong.",
});

function validateAuth(input: {
  authType: string;
  authValue?: string;
  authHeader?: string;
}):
  | {
      ok: true;
      authType: AuthType;
      authValue: string | null;
      authHeader: string | null;
    }
  | { ok: false; error: string } {
  if (!AUTH_TYPES.includes(input.authType as AuthType)) {
    return { ok: false, error: "Choose an authentication type." };
  }
  const authType = input.authType as AuthType;
  const authValue = input.authValue?.trim() || null;
  const authHeader =
    authType === "HEADER" ? input.authHeader?.trim() || null : null;
  if (authType !== "NONE" && !authValue) {
    return { ok: false, error: "Enter the credential for this auth type." };
  }
  if (authValue && /[\r\n]/.test(authValue)) {
    return { ok: false, error: "The credential must not contain line breaks." };
  }
  if (authType === "BASIC" && authValue && !authValue.includes(":")) {
    return {
      ok: false,
      error: "Basic auth credentials look like user:password.",
    };
  }
  if (authType === "HEADER") {
    if (!authHeader)
      return {
        ok: false,
        error: "Enter the header name for custom-header auth.",
      };
    if (!HEADER_NAME_RE.test(authHeader))
      return { ok: false, error: "That header name is not valid." };
    if (
      ["authorization", "cookie", "host"].includes(authHeader.toLowerCase())
    ) {
      return {
        ok: false,
        error:
          authHeader.toLowerCase() === "authorization"
            ? "For an Authorization header, choose Bearer token or Basic auth."
            : "That header can't carry a credential.",
      };
    }
  }
  return { ok: true, authType, authValue, authHeader };
}

/* ───────────────────────── Connections ───────────────────────── */

export async function createConnectionAction(input: {
  name: string;
  baseUrl: string;
  authType: AuthType;
  authValue?: string;
  authHeader?: string;
  description?: string;
}): Promise<Result<{ id: string }>> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
  if (planLocked) return { ok: false, error: planLocked.error };
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Enter a name." };
  if (name.length > 80)
    return { ok: false, error: "Keep the name under 80 characters." };
  const url = validateBaseUrl(input.baseUrl);
  if (!url.ok) return url;
  const auth = validateAuth(input);
  if (!auth.ok) return auth;

  // Enforce the org's data-driven per-team connection cap.
  const limit = await getConnectionLimit(g.orgId, "external_api");
  const [{ current }] = await getDb()
    .select({ current: sql<number>`count(*)::int` })
    .from(externalApiConnections)
    .where(eq(externalApiConnections.teamId, g.teamId));
  if (current >= limit) {
    return {
      ok: false,
      error:
        limit === 1
          ? "You can connect only one external API. Delete the existing one to add another."
          : `You've reached the limit of ${limit} external API connections. Delete one to add another.`,
    };
  }

  // The credential goes to Supabase Vault under
  // `external_api_<team_id>_<connection_id>`; the row only keeps the last
  // four chars for display. The row id is generated here so the vault name
  // is known before insert.
  const connectionId = crypto.randomUUID();
  const vaultName = externalApiSecretName(g.teamId, connectionId);
  try {
    if (auth.authValue) {
      await createVaultSecret(
        vaultName,
        auth.authValue,
        `External API credential for connection ${connectionId}`,
      );
    }
    await getDb()
      .insert(externalApiConnections)
      .values({
        id: connectionId,
        orgId: g.orgId,
        teamId: g.teamId,
        name,
        baseUrl: url.url,
        authType: auth.authType,
        authValue: auth.authValue ? auth.authValue.slice(-4) : null,
        authHeader: auth.authHeader,
        description: input.description?.trim() || null,
        createdBy: g.agentId,
        metadata: await auditMetadataForInsert(),
      });
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.created",
      label: "External API connection created",
      category: "Integrations",
      detail: `${name} (${url.url})`,
    });
    revalidatePath(PATH);
    return { ok: true, id: connectionId };
  } catch (e) {
    // Don't leave an orphaned vault secret behind if the insert failed.
    await deleteVaultSecretByName(vaultName).catch(() => {});
    return failed(e);
  }
}

/**
 * Edit a connection's non-secret settings. Changing the host is allowed (an
 * API moving to a new domain) but logged, since every operation and the
 * stored credential will then be sent there.
 */
export async function updateConnectionAction(
  id: string,
  input: {
    name: string;
    baseUrl: string;
    description?: string;
    defaultHeaders: HeaderInput[];
  },
): Promise<Result> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
  if (planLocked) return { ok: false, error: planLocked.error };
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Enter a name." };
  if (name.length > 80)
    return { ok: false, error: "Keep the name under 80 characters." };
  const url = validateBaseUrl(input.baseUrl);
  if (!url.ok) return url;
  try {
    const db = getDb();
    const [existing] = await db
      .select({
        baseUrl: externalApiConnections.baseUrl,
        authHeader: externalApiConnections.authHeader,
      })
      .from(externalApiConnections)
      .where(
        and(
          eq(externalApiConnections.id, id),
          eq(externalApiConnections.teamId, g.teamId),
        ),
      )
      .limit(1);
    if (!existing) return { ok: false, error: "Connection not found." };
    const headers = validateHeaders(
      input.defaultHeaders ?? [],
      existing.authHeader,
    );
    if (!headers.ok) return headers;
    await db
      .update(externalApiConnections)
      .set({
        name,
        baseUrl: url.url,
        description: input.description?.trim() || null,
        defaultHeaders: headers.headers,
        updatedAt: new Date(),
        metadata: await auditMetadataPatch(
          externalApiConnections.metadata,
          "updated",
        ),
      })
      .where(
        and(
          eq(externalApiConnections.id, id),
          eq(externalApiConnections.teamId, g.teamId),
        ),
      );
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.updated",
      label: "External API connection updated",
      category: "Integrations",
      detail:
        existing.baseUrl !== url.url
          ? `${name} (base URL ${existing.baseUrl} → ${url.url})`
          : name,
    });
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

/** Replace the authentication (type + credential). The old secret is removed. */
export async function replaceConnectionCredentialAction(
  id: string,
  input: { authType: AuthType; authValue?: string; authHeader?: string },
): Promise<Result> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
  if (planLocked) return { ok: false, error: planLocked.error };
  const auth = validateAuth(input);
  if (!auth.ok) return auth;
  try {
    const db = getDb();
    const [existing] = await db
      .select({
        name: externalApiConnections.name,
        defaultHeaders: externalApiConnections.defaultHeaders,
      })
      .from(externalApiConnections)
      .where(
        and(
          eq(externalApiConnections.id, id),
          eq(externalApiConnections.teamId, g.teamId),
        ),
      )
      .limit(1);
    if (!existing) return { ok: false, error: "Connection not found." };
    if (
      auth.authHeader &&
      (existing.defaultHeaders ?? []).some(
        (h) => h.name.toLowerCase() === auth.authHeader!.toLowerCase(),
      )
    ) {
      return {
        ok: false,
        error: `Remove the "${auth.authHeader}" default header first — it would clash with the credential.`,
      };
    }
    const vaultName = externalApiSecretName(g.teamId, id);
    // Vault has no update — replace under the same name so the worker keeps
    // resolving `external_api_<team>_<id>`.
    await deleteVaultSecretByName(vaultName).catch(() => {});
    if (auth.authValue) {
      await createVaultSecret(
        vaultName,
        auth.authValue,
        `External API credential for connection ${id}`,
      );
    }
    await db
      .update(externalApiConnections)
      .set({
        authType: auth.authType,
        authValue: auth.authValue ? auth.authValue.slice(-4) : null,
        authHeader: auth.authHeader,
        updatedAt: new Date(),
        metadata: await auditMetadataPatch(
          externalApiConnections.metadata,
          "updated",
        ),
      })
      .where(
        and(
          eq(externalApiConnections.id, id),
          eq(externalApiConnections.teamId, g.teamId),
        ),
      );
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.credential_replaced",
      label: "External API credential replaced",
      category: "Integrations",
      detail: `${existing.name} (${auth.authType.toLowerCase()})`,
    });
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

export async function setConnectionActiveAction(
  id: string,
  active: boolean,
): Promise<Result> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  if (active) {
    const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
    if (planLocked) return { ok: false, error: planLocked.error };
  }
  try {
    const [row] = await getDb()
      .update(externalApiConnections)
      .set({
        isActive: active,
        updatedAt: new Date(),
        metadata: await auditMetadataPatch(
          externalApiConnections.metadata,
          "updated",
        ),
      })
      .where(
        and(
          eq(externalApiConnections.id, id),
          eq(externalApiConnections.teamId, g.teamId),
        ),
      )
      .returning({ name: externalApiConnections.name });
    if (!row) return { ok: false, error: "Connection not found." };
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.toggled",
      label: active
        ? "External API connection enabled"
        : "External API connection disabled",
      category: "Integrations",
      detail: row.name,
    });
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

export async function deleteConnectionAction(id: string): Promise<Result> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  try {
    // Operations go with it (ON DELETE CASCADE).
    const [deleted] = await getDb()
      .delete(externalApiConnections)
      .where(
        and(
          eq(externalApiConnections.id, id),
          eq(externalApiConnections.teamId, g.teamId),
        ),
      )
      .returning({
        id: externalApiConnections.id,
        name: externalApiConnections.name,
      });
    if (deleted) {
      await deleteVaultSecretByName(
        externalApiSecretName(g.teamId, deleted.id),
      );
    }
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.deleted",
      label: "External API connection deleted",
      category: "Integrations",
      detail: deleted?.name ?? id,
    });
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

/* ───────────────────────── Operations ───────────────────────── */

async function loadConnection(teamId: string, connectionId: string) {
  const [row] = await getDb()
    .select({
      id: externalApiConnections.id,
      name: externalApiConnections.name,
      authHeader: externalApiConnections.authHeader,
    })
    .from(externalApiConnections)
    .where(
      and(
        eq(externalApiConnections.id, connectionId),
        eq(externalApiConnections.teamId, teamId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function nameTaken(
  connectionId: string,
  name: string,
  exceptId?: string,
): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: externalApiOperations.id })
    .from(externalApiOperations)
    .where(
      and(
        eq(externalApiOperations.connectionId, connectionId),
        sql`lower(${externalApiOperations.name}) = lower(${name})`,
        exceptId ? ne(externalApiOperations.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function createOperationAction(
  connectionId: string,
  input: OperationInput,
): Promise<Result<{ id: string }>> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
  if (planLocked) return { ok: false, error: planLocked.error };
  const connection = await loadConnection(g.teamId, connectionId);
  if (!connection) return { ok: false, error: "Connection not found." };
  const valid = validateOperation(input, {
    authHeaderName: connection.authHeader,
  });
  if (!valid.ok) return valid;
  const op = valid.operation;
  try {
    const db = getDb();
    const [{ current }] = await db
      .select({ current: sql<number>`count(*)::int` })
      .from(externalApiOperations)
      .where(eq(externalApiOperations.connectionId, connectionId));
    if (current >= MAX_OPERATIONS_PER_CONNECTION) {
      return {
        ok: false,
        error: `A connection can have at most ${MAX_OPERATIONS_PER_CONNECTION} operations.`,
      };
    }
    if (await nameTaken(connectionId, op.name)) {
      return {
        ok: false,
        error: `This connection already has an operation named "${op.name}".`,
      };
    }
    const [row] = await db
      .insert(externalApiOperations)
      .values({
        connectionId,
        teamId: g.teamId,
        ...op,
        createdBy: g.agentId,
        metadata: await auditMetadataForInsert(),
      })
      .returning({ id: externalApiOperations.id });
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.operation_created",
      label: "External API operation created",
      category: "Integrations",
      detail: `${connection.name}: ${op.method} ${op.path} (${op.name}, ${op.interactionType})`,
    });
    revalidatePath(PATH);
    return { ok: true, id: row.id };
  } catch (e) {
    return failed(e);
  }
}

export async function updateOperationAction(
  id: string,
  input: OperationInput,
): Promise<Result> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
  if (planLocked) return { ok: false, error: planLocked.error };
  try {
    const db = getDb();
    const [existing] = await db
      .select({ connectionId: externalApiOperations.connectionId })
      .from(externalApiOperations)
      .where(
        and(
          eq(externalApiOperations.id, id),
          eq(externalApiOperations.teamId, g.teamId),
        ),
      )
      .limit(1);
    if (!existing) return { ok: false, error: "Operation not found." };
    const connection = await loadConnection(g.teamId, existing.connectionId);
    if (!connection) return { ok: false, error: "Connection not found." };
    const valid = validateOperation(input, {
      authHeaderName: connection.authHeader,
    });
    if (!valid.ok) return valid;
    const op = valid.operation;
    if (await nameTaken(existing.connectionId, op.name, id)) {
      return {
        ok: false,
        error: `This connection already has an operation named "${op.name}".`,
      };
    }
    await db
      .update(externalApiOperations)
      .set({
        ...op,
        updatedAt: new Date(),
        metadata: await auditMetadataPatch(
          externalApiOperations.metadata,
          "updated",
        ),
      })
      .where(
        and(
          eq(externalApiOperations.id, id),
          eq(externalApiOperations.teamId, g.teamId),
        ),
      );
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.operation_updated",
      label: "External API operation updated",
      category: "Integrations",
      detail: `${connection.name}: ${op.method} ${op.path} (${op.name}, ${op.interactionType})`,
    });
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

export async function setOperationActiveAction(
  id: string,
  active: boolean,
): Promise<Result> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  if (active) {
    const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
    if (planLocked) return { ok: false, error: planLocked.error };
  }
  try {
    const [row] = await getDb()
      .update(externalApiOperations)
      .set({
        isActive: active,
        updatedAt: new Date(),
        metadata: await auditMetadataPatch(
          externalApiOperations.metadata,
          "updated",
        ),
      })
      .where(
        and(
          eq(externalApiOperations.id, id),
          eq(externalApiOperations.teamId, g.teamId),
        ),
      )
      .returning({ name: externalApiOperations.name });
    if (!row) return { ok: false, error: "Operation not found." };
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.operation_toggled",
      label: active
        ? "External API operation enabled"
        : "External API operation disabled",
      category: "Integrations",
      detail: row.name,
    });
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

export async function deleteOperationAction(id: string): Promise<Result> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  try {
    const [row] = await getDb()
      .delete(externalApiOperations)
      .where(
        and(
          eq(externalApiOperations.id, id),
          eq(externalApiOperations.teamId, g.teamId),
        ),
      )
      .returning({ name: externalApiOperations.name });
    await logAudit({
      teamId: g.teamId,
      orgId: g.orgId,
      actorId: g.agentId,
      action: "connection.operation_deleted",
      label: "External API operation deleted",
      category: "Integrations",
      detail: row?.name ?? id,
    });
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

/* ───────────────────────── Tests ───────────────────────── */

/**
 * Run one operation with sample inputs, on the worker. For an ACTION this is
 * a real request to the business's system — the UI makes the user confirm
 * that first.
 */
export async function testOperationAction(
  id: string,
  inputs: Record<string, string>,
): Promise<Result<{ result: ExternalApiTestResult }>> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
  if (planLocked) return { ok: false, error: planLocked.error };
  const [row] = await getDb()
    .select({ id: externalApiOperations.id })
    .from(externalApiOperations)
    .where(
      and(
        eq(externalApiOperations.id, id),
        eq(externalApiOperations.teamId, g.teamId),
      ),
    )
    .limit(1);
  if (!row) return { ok: false, error: "Operation not found." };
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(inputs ?? {})) {
    if (typeof value === "string" && value.trim() !== "")
      clean[key] = value.slice(0, 500);
  }
  const res = await runExternalApiTest({
    teamId: g.teamId,
    operationId: id,
    inputs: clean,
  });
  revalidatePath(PATH);
  return res.ok ? { ok: true, result: res.result } : res;
}

/** Reachability + credential check: one GET of the base URL. */
export async function testConnectionAction(
  id: string,
): Promise<Result<{ result: ExternalApiTestResult }>> {
  const g = await guard();
  if (!g) return { ok: false, error: "No active business." };
  const planLocked = await requirePlanFeature(g.orgId, "apiIntegrations");
  if (planLocked) return { ok: false, error: planLocked.error };
  const connection = await loadConnection(g.teamId, id);
  if (!connection) return { ok: false, error: "Connection not found." };
  const res = await runExternalApiTest({ teamId: g.teamId, connectionId: id });
  revalidatePath(PATH);
  return res.ok ? { ok: true, result: res.result } : res;
}

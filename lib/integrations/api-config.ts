import "server-only";

import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  apiKeys,
  externalApiConnections,
  externalApiOperations,
  webhookDeliveries,
  webhooks,
  type ExternalApiHeader,
  type ExternalApiParameter,
} from "@/lib/db/integrations-schema";
import { teams } from "@/lib/db/schema";
import { resolveActiveContext } from "@/lib/dashboard/active-team";

export interface ApiKeyView {
  id: string;
  name: string;
  masked: string;
  scope: string;
  lastUsedAt: string | null;
  createdAt: string;
}
/** One row of the delivery log — never carries the payload. */
export interface WebhookDeliveryView {
  id: string;
  event: string;
  status: "retrying" | "delivered" | "failed";
  attempts: number;
  lastHttpStatus: number | null;
  /** A sentence for the person reading the dashboard, never a response body. */
  lastError: string | null;
  updatedAt: string;
}
export interface WebhookView {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  /** Masked signing secret, e.g. "whsec_…abcd". Full value lives in Vault. */
  secretMasked: string;
  lastStatus: number | null;
  lastDeliveryAt: string | null;
  /** Deliveries that exhausted their retries and still need a person. */
  failedCount: number;
  /** Newest first: every unresolved delivery plus the latest few that went through. */
  deliveries: WebhookDeliveryView[];
}
export interface OperationView {
  id: string;
  connectionId: string;
  name: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  interactionType: "read" | "action";
  parameters: ExternalApiParameter[];
  headers: ExternalApiHeader[];
  bodyType: "none" | "json" | "form";
  bodyTemplate: string | null;
  responseFields: string[];
  responseInstructions: string | null;
  requiresConfirmation: boolean;
  sendIdempotencyKey: boolean;
  timeoutMs: number;
  isActive: boolean;
  lastCalledAt: string | null;
  lastStatus: number | null;
  lastOutcome: string | null;
}

export interface ConnectionView {
  id: string;
  name: string;
  baseUrl: string;
  authType: string;
  authHeader: string | null;
  /** Masked credential, e.g. "…abcd". Full value lives in Vault. */
  authValueMasked: string | null;
  description: string | null;
  isActive: boolean;
  defaultHeaders: ExternalApiHeader[];
  lastTestAt: string | null;
  lastTestStatus: number | null;
  lastTestMessage: string | null;
  operations: OperationView[];
}

export interface ApiSettings {
  orgId: string | null;
  /** The business the keys, webhooks and connections below belong to. */
  teamName: string | null;
  apiKeys: ApiKeyView[];
  webhooks: WebhookView[];
  connections: ConnectionView[];
}

const DELIVERIES_SHOWN_PER_WEBHOOK = 8;

/**
 * Delivery-log rows per webhook for this team. Two reads so an old failure is
 * never pushed off the list by a burst of successes: every unresolved delivery
 * (capped), plus the newest rows of any status. The payload column is not
 * selected — the log shows what happened, not what was said.
 */
async function loadDeliveries(
  teamId: string,
  webhookIds: string[],
): Promise<
  Map<string, { failedCount: number; rows: WebhookDeliveryView[] }>
> {
  const out = new Map<
    string,
    { failedCount: number; rows: WebhookDeliveryView[] }
  >();
  if (webhookIds.length === 0) return out;
  const db = getDb();
  const columns = {
    id: webhookDeliveries.id,
    webhookId: webhookDeliveries.webhookId,
    event: webhookDeliveries.event,
    status: webhookDeliveries.status,
    attempts: webhookDeliveries.attempts,
    lastHttpStatus: webhookDeliveries.lastHttpStatus,
    lastError: webhookDeliveries.lastError,
    updatedAt: webhookDeliveries.updatedAt,
  };
  const scope = and(
    eq(webhookDeliveries.teamId, teamId),
    inArray(webhookDeliveries.webhookId, webhookIds),
  );
  const [unresolved, recent] = await Promise.all([
    db
      .select(columns)
      .from(webhookDeliveries)
      .where(and(scope, inArray(webhookDeliveries.status, ["failed", "retrying"])))
      .orderBy(desc(webhookDeliveries.updatedAt))
      .limit(200),
    db
      .select(columns)
      .from(webhookDeliveries)
      .where(scope)
      .orderBy(desc(webhookDeliveries.updatedAt))
      .limit(200),
  ]);

  const seen = new Set<string>();
  const merged = [...unresolved, ...recent]
    .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  for (const r of merged) {
    const entry = out.get(r.webhookId) ?? { failedCount: 0, rows: [] };
    if (r.status === "failed") entry.failedCount += 1;
    if (entry.rows.length < DELIVERIES_SHOWN_PER_WEBHOOK) {
      entry.rows.push({
        id: r.id,
        event: r.event,
        status: r.status,
        attempts: r.attempts,
        lastHttpStatus: r.lastHttpStatus,
        lastError: r.lastError,
        updatedAt: r.updatedAt.toISOString(),
      });
    }
    out.set(r.webhookId, entry);
  }
  return out;
}

/** All integration config (keys, webhooks, connections) for the active org. */
export async function getApiSettings(): Promise<ApiSettings> {
  const empty: ApiSettings = {
    orgId: null,
    teamName: null,
    apiKeys: [],
    webhooks: [],
    connections: [],
  };
  if (!isDbConfigured()) return empty;
  const ctx = await resolveActiveContext();
  const orgId = ctx?.orgId ?? null;
  const teamId = ctx?.teamId ?? null;
  // API keys, webhooks and connections are all team-scoped — without an active
  // team there is nothing team-owned to list.
  if (!orgId || !teamId) return { ...empty, orgId };
  const db = getDb();

  const [team, keys, hooks, conns, ops] = await Promise.all([
    db
      .select({ name: teams.name })
      .from(teams)
      .where(eq(teams.id, teamId))
      .limit(1)
      .then((rows) => rows[0] ?? null),
    // Revoked keys stay in the table for audit but are not shown in the UI.
    db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.teamId, teamId), isNull(apiKeys.revokedAt)))
      .orderBy(desc(apiKeys.createdAt)),
    db.select().from(webhooks).where(eq(webhooks.teamId, teamId)).orderBy(
      desc(webhooks.createdAt),
    ),
    db
      .select()
      .from(externalApiConnections)
      .where(eq(externalApiConnections.teamId, teamId))
      .orderBy(desc(externalApiConnections.createdAt)),
    db
      .select()
      .from(externalApiOperations)
      .where(eq(externalApiOperations.teamId, teamId))
      .orderBy(asc(externalApiOperations.createdAt)),
  ]);

  const deliveriesByHook = await loadDeliveries(
    teamId,
    hooks.map((h) => h.id),
  );

  return {
    orgId,
    teamName: team?.name ?? null,
    apiKeys: keys.map((k) => ({
      id: k.id,
      name: k.name,
      masked: `${k.prefix}…${k.lastFour}`,
      scope: k.scope,
      lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
      createdAt: k.createdAt.toISOString(),
    })),
    webhooks: hooks.map((w) => ({
      id: w.id,
      url: w.url,
      events: w.events ? w.events.split(",").filter(Boolean) : [],
      isActive: w.isActive,
      secretMasked: `whsec_…${w.secret.slice(-4)}`,
      lastStatus: w.lastStatus,
      lastDeliveryAt: w.lastDeliveryAt ? w.lastDeliveryAt.toISOString() : null,
      failedCount: deliveriesByHook.get(w.id)?.failedCount ?? 0,
      deliveries: deliveriesByHook.get(w.id)?.rows ?? [],
    })),
    connections: conns.map((c) => ({
      id: c.id,
      name: c.name,
      baseUrl: c.baseUrl,
      authType: c.authType,
      authHeader: c.authHeader,
      authValueMasked: c.authValue ? `…${c.authValue.slice(-4)}` : null,
      description: c.description,
      isActive: c.isActive,
      defaultHeaders: c.defaultHeaders ?? [],
      lastTestAt: c.lastTestAt ? c.lastTestAt.toISOString() : null,
      lastTestStatus: c.lastTestStatus,
      lastTestMessage: c.lastTestMessage,
      operations: ops
        .filter((o) => o.connectionId === c.id)
        .map((o) => ({
          id: o.id,
          connectionId: o.connectionId,
          name: o.name,
          description: o.description,
          method: o.method as OperationView["method"],
          path: o.path,
          interactionType: o.interactionType === "action" ? "action" : "read",
          parameters: o.parameters ?? [],
          headers: o.headers ?? [],
          bodyType: o.bodyType as OperationView["bodyType"],
          bodyTemplate: o.bodyTemplate,
          responseFields: o.responseFields ?? [],
          responseInstructions: o.responseInstructions,
          requiresConfirmation: o.requiresConfirmation,
          sendIdempotencyKey: o.sendIdempotencyKey,
          timeoutMs: o.timeoutMs,
          isActive: o.isActive,
          lastCalledAt: o.lastCalledAt ? o.lastCalledAt.toISOString() : null,
          lastStatus: o.lastStatus,
          lastOutcome: o.lastOutcome,
        })),
    })),
  };
}

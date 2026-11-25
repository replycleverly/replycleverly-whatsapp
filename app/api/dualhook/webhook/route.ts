import { NextResponse } from "next/server";

import { eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import { verifyLifecycleSignature } from "@/lib/channels/dualhook/client";
import { isDualhookConfigured } from "@/lib/channels/dualhook/config";
import {
  finalizeDualhookOnboarding,
  refreshDualhookToken,
} from "@/lib/channels/dualhook/connection";
import { dualhookTenantWebhook } from "@/lib/channels/dualhook/tenant-webhook";

/**
 * Dualhook lifecycle webhook receiver — the "provider calls us" surface for the
 * WhatsApp onboarding backend (mirrors app/api/nango/webhook). Dualhook signs
 * each event with X-Dualhook-Signature = HMAC-SHA256(DUALHOOK_LIFECYCLE_SECRET,
 * rawBody); we verify over the RAW bytes and fail closed (401) on mismatch.
 *
 * Events handled:
 *   onboarding.completed      -> reveal the Cloud API token + upsert the row.
 *   connection.mode_resolved  -> refresh the token / record the resolved mode.
 *   coexistence heartbeat     -> visibility only (ack).
 *   disconnect                -> flag the row so the UI prompts a reconnect.
 *
 * Needs Node (crypto + Drizzle + Vault), so opt out of the edge runtime. Field
 * names are read defensively — VERIFY the exact payload shapes against
 * dualhook.com/docs before go-live.
 */
export const runtime = "nodejs";

type DualhookEvent = {
  type?: string;
  event?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
};

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Read a field from either the event root or its `data` envelope. */
function field(evt: DualhookEvent, ...keys: string[]): string | null {
  const data = (evt.data ?? {}) as Record<string, unknown>;
  for (const k of keys) {
    const v = str(evt[k]) ?? str(data[k]);
    if (v) return v;
  }
  return null;
}

export async function POST(req: Request): Promise<Response> {
  if (!isDualhookConfigured() || !isDbConfigured()) {
    return NextResponse.json({ received: true });
  }

  const raw = await req.text();
  const signature = req.headers.get("X-Dualhook-Signature");
  if (!verifyLifecycleSignature(raw, signature)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  let evt: DualhookEvent;
  try {
    evt = JSON.parse(raw) as DualhookEvent;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const type = (evt.type ?? evt.event ?? "").toString();

  try {
    if (type === "onboarding.completed" || type === "onboarding") {
      const teamId = field(evt, "tenantId", "teamId");
      const wabaId = field(evt, "wabaId");
      const phoneNumberId = field(evt, "phoneNumberId");
      const provisioningRef = field(evt, "connectionId", "id");
      if (!teamId || !wabaId || !provisioningRef) {
        console.warn("[Dualhook] onboarding.completed missing ids", { teamId, wabaId, provisioningRef });
        return NextResponse.json({ received: true, acted: false });
      }
      // Prefer the round-tripped tokens; re-derive if absent (same server secret).
      const meta = (evt.data?.metadata ?? evt.metadata ?? {}) as Record<string, unknown>;
      const verifyToken = str(meta.verifyToken) ?? dualhookTenantWebhook(teamId).verifyToken;
      const urlToken = str(meta.urlToken) ?? dualhookTenantWebhook(teamId).urlToken;

      const id = await finalizeDualhookOnboarding({
        teamId,
        provisioningRef,
        wabaId,
        phoneNumberId: phoneNumberId ?? "",
        verifyToken,
        urlToken,
        connectionMode: field(evt, "connectionMode"),
      });
      return NextResponse.json({ received: true, acted: true, connectionId: id });
    }

    if (type === "connection.mode_resolved") {
      const provisioningRef = field(evt, "connectionId", "id");
      if (provisioningRef) await refreshRowByRef(provisioningRef);
      return NextResponse.json({ received: true, acted: true });
    }

    if (type === "disconnect" || type === "connection.disconnected") {
      const provisioningRef = field(evt, "connectionId", "id");
      if (provisioningRef) await flagRowByRef(provisioningRef, field(evt, "reason"));
      return NextResponse.json({ received: true, acted: true });
    }

    // Heartbeat / anything else: visibility only.
    return NextResponse.json({ received: true, acted: false });
  } catch (e) {
    // Let Dualhook redeliver — upsert/refresh are idempotent (overwrite the same
    // Vault secret + row), so a retry can only complete the work.
    console.error(`[Dualhook] lifecycle ${type} failed`, e);
    return NextResponse.json({ error: "Processing failed." }, { status: 500 });
  }
}

async function refreshRowByRef(provisioningRef: string): Promise<void> {
  const [row] = await getDb()
    .select({
      id: channelConnections.id,
      teamId: channelConnections.teamId,
      provisioningRef: channelConnections.provisioningRef,
      externalId: channelConnections.externalId,
      wabaId: channelConnections.wabaId,
    })
    .from(channelConnections)
    .where(eq(channelConnections.provisioningRef, provisioningRef))
    .limit(1);
  if (row) await refreshDualhookToken(row);
}

async function flagRowByRef(provisioningRef: string, reason: string | null): Promise<void> {
  const db = getDb();
  const [row] = await db
    .select({ id: channelConnections.id, metadata: channelConnections.metadata })
    .from(channelConnections)
    .where(eq(channelConnections.provisioningRef, provisioningRef))
    .limit(1);
  if (!row) return;
  const existing =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};
  await db
    .update(channelConnections)
    .set({
      metadata: {
        ...existing,
        channelAuthError: {
          source: "dualhook",
          reason: reason ?? "disconnected",
          at: new Date().toISOString(),
        },
      },
      updatedAt: new Date(),
    })
    .where(eq(channelConnections.id, row.id));
}

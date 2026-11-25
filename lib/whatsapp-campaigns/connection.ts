import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import { channelSecretName, getVaultSecretByName } from "@/lib/integrations/vault";

import { resolveGraphVersion, type MetaAuth } from "./meta-client";

/**
 * Resolve a team's WhatsApp connection for Cloud API calls.
 *
 * Each business connects its OWN WhatsApp Business Account (through Embedded
 * Signup on the ReplyCleverly Meta app, or hand-entered credentials), so every
 * call uses THAT account's waba_id, phone-number id and token - Meta bills the
 * marketing messages to it. The token lives in Supabase Vault (written when the
 * connection was made) and is read here, server-side, per call: it is never put
 * in a row, a log line or a response.
 *
 * Rows onboarded through GetGabs hold no Meta token (GetGabs owns the account),
 * so the Cloud API cannot be used for them and they are reported as unusable.
 */

export type WaConnectionSummary = {
  id: string;
  displayName: string | null;
  phoneNumberId: string;
  wabaId: string | null;
  authProvider: string;
  usable: boolean;
  /** Why it can't be used, in plain English. */
  problem: string | null;
};

export type WaConnection = WaConnectionSummary & {
  wabaId: string;
  auth: MetaAuth;
};

function unusableReason(row: {
  provider: string | null;
  wabaId: string | null;
}): string | null {
  if (row.provider === "getgabs") {
    return "This number is connected through GetGabs, which doesn't allow template or campaign sending from ReplyCleverly.";
  }
  if (!row.wabaId) {
    return "The WhatsApp Business Account ID is missing for this number. Open Integrations > WhatsApp and save it.";
  }
  return null;
}

export async function listWhatsAppConnections(
  teamId: string,
): Promise<WaConnectionSummary[]> {
  const rows = await getDb()
    .select({
      id: channelConnections.id,
      displayName: channelConnections.displayName,
      externalId: channelConnections.externalId,
      wabaId: channelConnections.wabaId,
      authProvider: channelConnections.authProvider,
      provider: channelConnections.provider,
    })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.teamId, teamId),
        eq(channelConnections.channel, "whatsapp"),
        eq(channelConnections.isActive, true),
      ),
    );
  return rows.map((r) => {
    const problem = unusableReason(r);
    return {
      id: r.id,
      displayName: r.displayName,
      phoneNumberId: r.externalId,
      wabaId: r.wabaId,
      authProvider: r.authProvider,
      usable: problem === null,
      problem,
    };
  });
}

export type ResolveResult =
  | { ok: true; connection: WaConnection }
  | { ok: false; error: string };

/**
 * The connection to use for `teamId`. With no `connectionId` it picks the team's
 * only usable WhatsApp number; with several it asks the caller to choose.
 */
export async function resolveWhatsAppConnection(
  teamId: string,
  connectionId?: string | null,
): Promise<ResolveResult> {
  const all = await listWhatsAppConnections(teamId);
  if (all.length === 0) {
    return {
      ok: false,
      error: "WhatsApp isn't connected for this business yet. Connect it under Integrations first.",
    };
  }
  let chosen: WaConnectionSummary | undefined;
  if (connectionId) {
    chosen = all.find((c) => c.id === connectionId);
    if (!chosen) return { ok: false, error: "That WhatsApp number doesn't belong to this business." };
  } else {
    const usable = all.filter((c) => c.usable);
    if (usable.length === 1) chosen = usable[0];
    else if (usable.length > 1) {
      return { ok: false, error: "This business has several WhatsApp numbers. Choose which one to use." };
    } else chosen = all[0];
  }
  if (!chosen.usable || !chosen.wabaId) {
    return { ok: false, error: chosen.problem ?? "This WhatsApp number can't be used." };
  }

  const raw = await getVaultSecretByName(channelSecretName(teamId, chosen.id));
  let creds: Record<string, unknown> = {};
  try {
    creds = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    creds = {};
  }
  const token = typeof creds.accessToken === "string" ? creds.accessToken : "";
  if (!token) {
    return {
      ok: false,
      error: "No access token is saved for this WhatsApp number. Reconnect WhatsApp in Integrations.",
    };
  }
  return {
    ok: true,
    connection: {
      ...chosen,
      wabaId: chosen.wabaId,
      auth: {
        token,
        version: resolveGraphVersion(
          typeof creds.graphVersion === "string" ? creds.graphVersion : null,
        ),
      },
    },
  };
}

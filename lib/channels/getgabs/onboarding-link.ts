import "server-only";

import { and, eq } from "drizzle-orm";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import { getDb } from "@/lib/db";
import { channelConnections } from "@/lib/db/schema";
import { requireChannelPlan } from "@/lib/integrations/catalog";
import {
  channelSecretName,
  getVaultSecretByName,
} from "@/lib/integrations/vault";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { partnerLogin } from "./client";
import { getgabsApiBase } from "./config";

export type OnboardingLinkResult =
  | { ok: true; url: string }
  | { ok: false; status: number; error: string };

/**
 * Mint a one-off URL that opens GetGabs' Meta (WABA) signup for the team's
 * account. The URL carries a live GetGabs session, so it is only ever used as a
 * redirect target for the signed-in customer — never stored, logged or put in a
 * server-action result.
 *
 * `/partners/login` is limited to 10 requests/minute per IP, shared by every
 * tenant, so this runs on an explicit click and nowhere else.
 */
export async function buildMetaSignupUrl(
  teamId: string,
): Promise<OnboardingLinkResult> {
  try {
    await assertPermissionSlug("settings.manage");
  } catch {
    return { ok: false, status: 403, error: "Not allowed." };
  }
  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) return { ok: false, status: 403, error: "Not allowed." };
  const planLocked = await requireChannelPlan(scope.orgId, "whatsapp");
  if (planLocked) return { ok: false, status: 403, error: planLocked.error };

  const [row] = await getDb()
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.teamId, scope.teamId),
        eq(channelConnections.channel, "whatsapp"),
        eq(channelConnections.provider, "getgabs"),
      ),
    )
    .limit(1);
  if (!row) {
    return { ok: false, status: 409, error: "Create your WhatsApp account first." };
  }

  let platformToken: string | undefined;
  try {
    const raw = await getVaultSecretByName(channelSecretName(scope.teamId, row.id));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") {
      const token = (parsed as Record<string, unknown>).platformToken;
      if (typeof token === "string" && token) platformToken = token;
    }
  } catch {
    platformToken = undefined;
  }
  if (!platformToken) {
    return { ok: false, status: 409, error: "Create your WhatsApp account first." };
  }

  try {
    const session = await partnerLogin(platformToken);
    const url = `${getgabsApiBase()}/partners/accountSetup/onboarding?token=${encodeURIComponent(session.sessionToken)}`;
    return { ok: true, url };
  } catch (e) {
    console.error("[getgabs] meta signup link failed", e instanceof Error ? e.name : "error");
    return {
      ok: false,
      status: 502,
      error: "We couldn't open the WhatsApp signup just now. Please try again in a minute.",
    };
  }
}

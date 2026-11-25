"use server";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { createOnboardingSession } from "./client";
import { isDualhookConfigured } from "./config";
import { dualhookTenantWebhook } from "./tenant-webhook";

/**
 * Start the Dualhook WhatsApp Embedded Signup flow for a team. Returns the
 * co-branded onboarding URL the browser redirects to; the connection row is
 * created later, server-to-server, by the onboarding.completed lifecycle webhook
 * (app/api/dualhook/webhook). Provider tokens never touch the browser.
 */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const INTEGRATIONS_PATH = "/dashboard/settings/integrations";

function appBaseUrl(): string | null {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "";
  return base ? base.replace(/\/$/, "") : null;
}

export async function startWhatsAppDualhookOnboardingAction(
  teamId: string,
): Promise<Result<{ onboardingUrl: string }>> {
  await assertPermissionSlug("settings.manage");
  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };

  if (!isDualhookConfigured()) {
    return { ok: false, error: "WhatsApp onboarding isn't configured for this workspace." };
  }

  const base = appBaseUrl();
  if (!base) {
    return { ok: false, error: "App URL is not configured (NEXT_PUBLIC_SITE_URL)." };
  }

  let webhook;
  try {
    webhook = dualhookTenantWebhook(scope.teamId);
  } catch {
    return { ok: false, error: "WhatsApp onboarding isn't configured for this workspace." };
  }

  try {
    const { onboardingUrl } = await createOnboardingSession({
      tenantId: scope.teamId,
      webhookOverrideUrl: webhook.overrideUrl,
      webhookVerifyToken: webhook.verifyToken,
      successRedirectUrl: `${base}${INTEGRATIONS_PATH}?whatsapp=connected`,
      failureRedirectUrl: `${base}${INTEGRATIONS_PATH}?whatsapp=failed`,
      cancelRedirectUrl: `${base}${INTEGRATIONS_PATH}?whatsapp=cancelled`,
      // Round-tripped verbatim on onboarding.completed so the webhook can attribute
      // the connection to this team and store the same per-team webhook tokens
      // without re-deriving. teamId is authoritative; the tokens are convenience.
      metadata: {
        teamId: scope.teamId,
        verifyToken: webhook.verifyToken,
        urlToken: webhook.urlToken,
      },
    });
    return { ok: true, onboardingUrl };
  } catch (e) {
    console.error("[Dualhook] startWhatsAppDualhookOnboardingAction failed", e);
    return { ok: false, error: "Couldn't start WhatsApp onboarding. Try again." };
  }
}

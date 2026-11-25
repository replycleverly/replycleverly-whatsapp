"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import { getAuthUser } from "@/lib/auth/user";
import { getDb } from "@/lib/db";
import {
  channelConnections,
  teams,
  whatsappOnboardingRequests,
} from "@/lib/db/schema";
import {
  escapeHtml,
  parseEmailList,
  sendCloudflareEmail,
} from "@/lib/email/cloudflare-email";
import { recordEmailDelivery } from "@/lib/email/deliveries";
import { APP_CONFIG_KEYS, getAppConfigStringList } from "@/lib/app-config";
import { validateRequestedTeamId } from "@/lib/team/validation";

/**
 * A customer asking our team to set up WhatsApp. They cannot connect it
 * themselves: staff onboard the business with our provider and save the
 * credentials from the admin app (see the WhatsApp page there), which closes
 * this request. All the customer-facing copy stays provider-neutral.
 *
 * Recipients: app_config `whatsapp.onboarding_notify_emails` (managed in the
 * admin app), falling back to ONBOARDING_NOTIFY_EMAILS (comma-separated). Optional
 * ADMIN_PANEL_URL adds a deep link to the business's page in the admin app.
 */

type Result =
  | { ok: true; alreadyRequested: boolean }
  | { ok: false; error: string };

const INTEGRATIONS_PATH = "/dashboard/settings/integrations";
const SEND_FAILED =
  "We couldn't send your request just now. Please try again in a moment.";

export async function requestWhatsAppOnboardingAction(
  teamId: string,
): Promise<Result> {
  // Same gate as every other channel action: the permission, then team scope.
  await assertPermissionSlug("settings.manage");
  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };

  const db = getDb();

  const [connected] = await db
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.teamId, scope.teamId),
        eq(channelConnections.channel, "whatsapp"),
        eq(channelConnections.isActive, true),
      ),
    )
    .limit(1);
  if (connected) {
    return { ok: false, error: "WhatsApp is already connected for this business." };
  }

  // app_config first (edited from the admin panel); the env var is a fallback.
  let recipients = parseEmailList(
    (
      await getAppConfigStringList(
        APP_CONFIG_KEYS.WHATSAPP_ONBOARDING_NOTIFY_EMAILS,
      )
    ).join(","),
  );
  if (recipients.length === 0) {
    recipients = parseEmailList(process.env.ONBOARDING_NOTIFY_EMAILS);
  }
  if (recipients.length === 0) {
    console.error(
      "[whatsapp-onboarding] no recipients: set whatsapp.onboarding_notify_emails in app_config",
    );
    return { ok: false, error: SEND_FAILED };
  }

  // One open request per business (partial unique index): a repeat click lands
  // on the conflict and sends nothing.
  const [created] = await db
    .insert(whatsappOnboardingRequests)
    .values({ teamId: scope.teamId, requestedBy: scope.profileUserId })
    .onConflictDoNothing()
    .returning({ id: whatsappOnboardingRequests.id });
  if (!created) return { ok: true, alreadyRequested: true };

  const [team] = await db
    .select({ name: teams.name })
    .from(teams)
    .where(eq(teams.id, scope.teamId))
    .limit(1);
  const user = await getAuthUser();
  const teamName = team?.name ?? "(unknown)";
  const requester = user?.email ?? scope.profileUserId;
  const adminBase = process.env.ADMIN_PANEL_URL?.replace(/\/$/, "");
  const adminLink = adminBase
    ? `${adminBase}/accounts/teams/${scope.teamId}/whatsapp`
    : null;

  const text = [
    "A customer has asked for WhatsApp to be set up.",
    "",
    `Business: ${teamName}`,
    `Team ID: ${scope.teamId}`,
    `Requested by: ${requester}`,
    ...(adminLink ? ["", `Open in admin panel: ${adminLink}`] : []),
  ].join("\n");
  const html = `<p>A customer has asked for WhatsApp to be set up.</p>
<table cellpadding="4" style="border-collapse:collapse">
<tr><td><b>Business</b></td><td>${escapeHtml(teamName)}</td></tr>
<tr><td><b>Team ID</b></td><td><code>${escapeHtml(scope.teamId)}</code></td></tr>
<tr><td><b>Requested by</b></td><td>${escapeHtml(requester)}</td></tr>
</table>${adminLink ? `<p><a href="${escapeHtml(adminLink)}">Open in the admin panel</a></p>` : ""}`;

  const subject = `WhatsApp setup requested — ${teamName}`;
  const sent = await sendCloudflareEmail({
    to: recipients,
    subject,
    html,
    text,
    ...(user?.email ? { replyTo: user.email } : {}),
  });

  // One log row per recipient, whatever the outcome (best-effort, never throws).
  await Promise.all(
    recipients.map((recipient) =>
      recordEmailDelivery({
        teamId: scope.teamId,
        provider: "cloudflare_email",
        status: sent.ok ? "sent" : "failed",
        recipient,
        subject,
        error: sent.ok ? null : sent.error,
        context: { kind: "whatsapp_onboarding_request" },
      }),
    ),
  );

  if (!sent.ok) {
    // No email means no one knows — drop the request so the customer can retry
    // instead of waiting on a request nobody was told about.
    console.error("[whatsapp-onboarding] notification failed:", sent.error);
    await db
      .delete(whatsappOnboardingRequests)
      .where(eq(whatsappOnboardingRequests.id, created.id));
    return { ok: false, error: SEND_FAILED };
  }

  await db
    .update(whatsappOnboardingRequests)
    .set({ emailSentAt: new Date() })
    .where(eq(whatsappOnboardingRequests.id, created.id));
  revalidatePath(INTEGRATIONS_PATH);
  return { ok: true, alreadyRequested: false };
}

/** Whether this business already has an open request (drives the panel's state). */
export async function getWhatsAppOnboardingRequestStatusAction(
  teamId: string,
): Promise<{ ok: true; pending: boolean } | { ok: false; error: string }> {
  await assertPermissionSlug("settings.manage");
  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };
  const [pending] = await getDb()
    .select({ id: whatsappOnboardingRequests.id })
    .from(whatsappOnboardingRequests)
    .where(
      and(
        eq(whatsappOnboardingRequests.teamId, scope.teamId),
        eq(whatsappOnboardingRequests.status, "pending"),
      ),
    )
    .limit(1);
  return { ok: true, pending: Boolean(pending) };
}

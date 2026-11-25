"use server";

import {
  assertPermissionSlug,
  requireActionPermission,
} from "@/lib/access/route-guard";
import { isDbConfigured } from "@/lib/db";
import { getAuthUser } from "@/lib/auth/user";

import {
  hasSmtpPassword,
  loadSmtpVerification,
  loadTeamSmtpSettings,
  recordSmtpVerification,
  saveSmtpConfig,
} from "./config";
import { sendTeamEmail } from "./send";
// Type-only: a "use server" module may not re-export it (the transform emits a
// runtime export, which throws) — clients import it from ./types directly.
import type { SmtpVerification } from "./types";

/** SMTP settings shape sent to the client. Never includes the raw password. */
export type SmtpConfigForClient = {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  /** Always empty — the stored password is never sent to the browser. */
  password: "";
  /** Whether a password is already stored, so the UI can show "saved". */
  hasPassword: boolean;
  fromName: string;
  fromEmail: string;
};

export type LoadSmtpConfigResult =
  | {
      ok: true;
      smtp: SmtpConfigForClient;
      /** Address a test email would go to — the signed-in user's own account. */
      testRecipient: string;
      /** Outcome of the last test send, or null if it was never run. */
      verification: SmtpVerification | null;
    }
  | { ok: false; error: string };

/** Load the team's SMTP settings for the settings form (password redacted). */
export async function loadSmtpConfigAction(
  teamId: string,
): Promise<LoadSmtpConfigResult> {
  await assertPermissionSlug("ai_setup.view");
  if (!isDbConfigured()) {
    return { ok: false, error: "Database is not configured." };
  }

  const [smtp, passwordStored, verification, user] = await Promise.all([
    loadTeamSmtpSettings(teamId),
    hasSmtpPassword(teamId),
    loadSmtpVerification(teamId),
    getAuthUser(),
  ]);
  return {
    ok: true,
    testRecipient: user?.email ?? "",
    verification,
    smtp: {
      enabled: smtp.enabled,
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      username: smtp.username,
      password: "",
      hasPassword: passwordStored,
      fromName: smtp.fromName,
      fromEmail: smtp.fromEmail,
    },
  };
}

/** Persist the team's SMTP settings (team-scoped; password kept if blank). */
export async function saveSmtpConfigAction(teamId: string, input: unknown) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveSmtpConfig(teamId, input);
}

export type SendTestEmailResult =
  | { ok: true; to: string; verification: SmtpVerification }
  | { ok: false; error: string; verification: SmtpVerification | null };

/**
 * Send a real test email to the logged-in user's address using the team's
 * configured SMTP. Reports the actual send outcome and records it as the
 * team's verification state, so the integrations card can say whether these
 * credentials have ever actually delivered a message.
 *
 * Note it tests the SAVED settings, not whatever is currently typed in the
 * form — the caller saves first when the form is dirty.
 */
export async function sendTestEmailAction(
  teamId: string,
): Promise<SendTestEmailResult> {
  await assertPermissionSlug("ai_setup.manage");
  if (!isDbConfigured()) {
    return {
      ok: false,
      error: "Database is not configured.",
      verification: null,
    };
  }

  const user = await getAuthUser();
  if (!user?.email) {
    return {
      ok: false,
      error: "Could not resolve your email address.",
      verification: null,
    };
  }

  const to = user.email;
  const result = await sendTeamEmail(teamId, {
    to,
    subject: "ReplyCleverly SMTP test email",
    text: "This is a test email confirming your SMTP settings work correctly.",
    html: "<p>This is a test email confirming your <strong>SMTP settings</strong> work correctly.</p>",
  }, { kind: "smtp_test" });

  const verification: SmtpVerification = {
    at: new Date().toISOString(),
    ok: result.sent,
    to,
    ...(result.sent ? {} : { error: result.error ?? "Failed to send." }),
  };
  // Best-effort: never let a bookkeeping write turn a good send into an error.
  await recordSmtpVerification(teamId, verification).catch(() => {});

  if (!result.sent) {
    return {
      ok: false,
      error: result.error ?? "Failed to send test email.",
      verification,
    };
  }

  return { ok: true, to, verification };
}

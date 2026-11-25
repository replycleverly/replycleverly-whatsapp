import "server-only";

import nodemailer from "nodemailer";

import { isDbConfigured } from "@/lib/db";
import { isDev } from "@/lib/env";

import { resolveTeamSmtp, type ResolvedSmtp } from "./config";
import { recordEmailDelivery, type EmailDeliveryContext, type EmailDeliveryStatus } from "./deliveries";

/** Dev-only tracing for the SMTP path. Never pass the password in `detail`. */
function devLog(message: string, detail?: unknown) {
  if (!isDev) {
    return;
  }

  if (detail !== undefined) {
    console.log(`[email] ${message}`, detail);
  } else {
    console.log(`[email] ${message}`);
  }
}

export type TeamEmailMessage = {
  to: string;
  subject: string;
  html?: string;
  text?: string;
};

export type SendTeamEmailResult = {
  sent: boolean;
  /** sent = accepted by SMTP; failed = attempted and errored; not_sent = never attempted. */
  status: EmailDeliveryStatus;
  error?: string;
};

/**
 * Send a customer-facing email using the team's OWN configured SMTP.
 *
 * SMTP settings come from `teams.email_config.smtp` and the password from
 * Supabase Vault (`smtp_<teamId>`), resolved by `resolveTeamSmtp`. All callers
 * have a `teamId` (settings test, ticket close, AI escalation, no-response
 * cron), so this single entry point serves both session and session-less
 * contexts.
 *
 * Product rule: per-business SMTP only. If the team has not enabled SMTP (or is
 * missing host / fromEmail) NO email is sent and `{ sent: false }` is returned.
 * This function NEVER throws — all failures are returned as `{ sent: false,
 * error }` so callers (e.g. ticket close) can proceed regardless.
 *
 * Every call is recorded in the email delivery log (email_deliveries) with its
 * outcome — pass `context` so the log can say what the email was about.
 */
export async function sendTeamEmail(
  teamId: string,
  msg: TeamEmailMessage,
  context?: EmailDeliveryContext,
): Promise<SendTeamEmailResult> {
  const result = await sendTeamEmailUnrecorded(teamId, msg);
  await recordEmailDelivery({
    teamId,
    provider: "team_smtp",
    status: result.status,
    recipient: msg.to,
    subject: msg.subject,
    error: result.error ?? null,
    context,
  });
  return result;
}

async function sendTeamEmailUnrecorded(
  teamId: string,
  msg: TeamEmailMessage,
): Promise<SendTeamEmailResult> {
  if (!isDbConfigured()) {
    devLog("Skipped: database is not configured", { teamId });
    return { sent: false, status: "not_sent", error: "Database is not configured." };
  }

  const recipient = msg.to.trim();
  if (!recipient) {
    devLog("Skipped: no recipient address", { teamId });
    return { sent: false, status: "not_sent", error: "No recipient address." };
  }

  devLog("Sending team email", {
    teamId,
    to: recipient,
    subject: msg.subject,
    hasHtml: Boolean(msg.html),
    hasText: Boolean(msg.text),
  });

  const smtp = await resolveTeamSmtp(teamId);
  devLog("Resolved team SMTP", {
    teamId,
    enabled: smtp.enabled,
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    fromEmail: smtp.fromEmail,
    hasUsername: Boolean(smtp.username),
    hasPassword: Boolean(smtp.password),
  });

  return await deliverViaSmtp(smtp, { ...msg, to: recipient });
}

/** Shared transport: validate SMTP, send. Never throws; never logs the password. */
async function deliverViaSmtp(
  smtp: ResolvedSmtp,
  msg: TeamEmailMessage,
): Promise<SendTeamEmailResult> {
  if (!smtp.enabled || !smtp.host || !smtp.fromEmail) {
    devLog("SMTP not configured — nothing sent", {
      enabled: smtp.enabled,
      hasHost: Boolean(smtp.host),
      hasFromEmail: Boolean(smtp.fromEmail),
    });
    return { sent: false, status: "not_sent", error: "SMTP not configured" };
  }

  try {
    const transport = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth:
        smtp.username || smtp.password
          ? { user: smtp.username, pass: smtp.password }
          : undefined,
    });

    const fromName = smtp.fromName.trim();
    const from = fromName
      ? `"${fromName.replace(/"/g, "")}" <${smtp.fromEmail}>`
      : smtp.fromEmail;

    const info = await transport.sendMail({
      from,
      to: msg.to,
      subject: msg.subject,
      ...(msg.html ? { html: msg.html } : {}),
      ...(msg.text ? { text: msg.text } : {}),
    });

    devLog("Sent", {
      to: msg.to,
      from,
      messageId: info.messageId,
      accepted: info.accepted,
      rejected: info.rejected,
      response: info.response,
    });

    return { sent: true, status: "sent" };
  } catch (error) {
    // Do NOT log the password; only surface a safe message.
    const message =
      error instanceof Error ? error.message : "Failed to send email.";
    devLog("Send failed", { to: msg.to, host: smtp.host, error: message });
    return { sent: false, status: "failed", error: message };
  }
}

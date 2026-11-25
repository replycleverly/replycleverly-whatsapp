import "server-only";

import {
  recordEmailDelivery,
  type EmailDeliveryStatus,
  type EmailKind,
  type EmailProvider,
} from "@/lib/email/deliveries";

/** Where platform mail is recorded in the delivery log (email_deliveries). */
export type AccountEmailLog = {
  kind: EmailKind;
  /** The business it concerns, when there is one. */
  teamId?: string | null;
  /** The org it concerns (billing, welcome), when there is one. */
  organizationId?: string | null;
  ticketId?: string | null;
};

type PlatformSendOutcome = {
  sent: boolean;
  status: EmailDeliveryStatus;
  /** null when no transport was configured, so nothing was attempted. */
  provider: EmailProvider | null;
  error?: string;
};

async function recordPlatformEmail(
  outcome: PlatformSendOutcome,
  msg: { to: string; subject: string },
  log: AccountEmailLog,
): Promise<{ sent: boolean; error?: string }> {
  await recordEmailDelivery({
    teamId: log.teamId ?? null,
    organizationId: log.organizationId ?? null,
    // Unconfigured: log it against the preferred transport so the miss shows.
    provider: outcome.provider ?? "resend",
    status: outcome.status,
    recipient: msg.to,
    subject: msg.subject,
    error: outcome.error ?? null,
    context: { kind: log.kind, ticketId: log.ticketId ?? null },
  });
  return outcome.error === undefined
    ? { sent: outcome.sent }
    : { sent: outcome.sent, error: outcome.error };
}

/**
 * Sends a support notification to the ReplyCleverly support inbox
 * (support@replycleverly.com) via Web3Forms — the same transactional channel
 * the marketing site uses. Delivery address is the inbox tied to the Web3Forms
 * access key, so create a key for support@replycleverly.com and set it as
 * WEB3FORMS_SUPPORT_ACCESS_KEY (falls back to WEB3FORMS_ACCESS_KEY).
 *
 * Never throws — ticket creation must succeed even if the email can't be sent.
 * Every call is recorded in the email delivery log (kind `support_ticket`).
 */
export async function sendSupportNotification(
  input: {
    subject: string;
    message: string;
    fromName?: string | null;
    fromEmail?: string | null;
  },
  log?: { teamId?: string | null; ticketId?: string | null },
): Promise<{ sent: boolean; error?: string }> {
  const outcome = await sendSupportNotificationUnrecorded(input);
  return recordPlatformEmail(
    outcome,
    {
      to: "support@replycleverly.com",
      subject: `[Support Ticket] ${input.subject}`.slice(0, 200),
    },
    { kind: "support_ticket", teamId: log?.teamId, ticketId: log?.ticketId },
  );
}

async function sendSupportNotificationUnrecorded(input: {
  subject: string;
  message: string;
  fromName?: string | null;
  fromEmail?: string | null;
}): Promise<PlatformSendOutcome> {
  const accessKey =
    process.env.WEB3FORMS_SUPPORT_ACCESS_KEY?.trim() ||
    process.env.WEB3FORMS_ACCESS_KEY?.trim() ||
    "";
  if (!accessKey) {
    return {
      sent: false,
      status: "not_sent",
      provider: "web3forms",
      error: "No Web3Forms access key configured.",
    };
  }

  try {
    const res = await fetch("https://api.web3forms.com/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        access_key: accessKey,
        subject: `[Support Ticket] ${input.subject}`.slice(0, 200),
        from_name: input.fromName || "ReplyCleverly Dashboard",
        // Where the team should reply, when the submitter's email is known.
        replyto: input.fromEmail || undefined,
        // Web3Forms delivers to the inbox attached to the access key; we want
        // that key to be support@replycleverly.com.
        to: "support@replycleverly.com",
        message: input.message,
      }),
    });
    if (!res.ok) {
      return {
        sent: false,
        status: "failed",
        provider: "web3forms",
        error: `web3forms_http_${res.status}`,
      };
    }
    return { sent: true, status: "sent", provider: "web3forms" };
  } catch (error) {
    return {
      sent: false,
      status: "failed",
      provider: "web3forms",
      error: error instanceof Error ? error.message : "send failed",
    };
  }
}


/** Escape user/text for safe inclusion in the HTML email body. */
function escapeEmailHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Wrap a plain-text message in the branded ReplyCleverly email shell. */
function brandedEmailHtml(subject: string, message: string): string {
  const body = escapeEmailHtml(message).replace(/\n/g, "<br>");
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;margin:0;padding:32px 12px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">` +
    `<tr><td align="center"><table role="presentation" width="480" cellpadding="0" cellspacing="0" style="width:480px;max-width:100%;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px;overflow:hidden;">` +
    `<tr><td align="center" style="padding:30px 28px 6px;"><img src="https://www.replycleverly.com/rc-logo-long-email-blue.png" alt="ReplyCleverly" width="190" style="display:block;height:auto;border:0;" /></td></tr>` +
    `<tr><td style="padding:18px 34px 8px;"><h1 style="margin:0 0 12px;font-size:21px;font-weight:800;color:#0f172a;">${escapeEmailHtml(subject)}</h1>` +
    `<div style="font-size:15px;line-height:1.65;color:#475569;">${body}</div></td></tr>` +
    `<tr><td style="padding:24px 34px 30px;"><hr style="border:none;border-top:1px solid #eef2f7;margin:0 0 16px;" /><p style="margin:0;font-size:12px;color:#94a3b8;">&copy; ReplyCleverly &middot; The AI brain for your business conversations</p></td></tr>` +
    `</table></td></tr></table>`
  );
}

/**
 * Sends a branded, account-level transactional email to a specific recipient
 * (e.g. an org owner) via RESEND (recommended). Configure:
 *   RESEND_API_KEY  — your Resend API key (re_…)
 *   RESEND_FROM     — verified sender, e.g. "ReplyCleverly <billing@replycleverly.com>"
 * Falls back to Web3Forms (best-effort) only if RESEND_API_KEY is unset, so
 * nothing breaks before Resend is configured. Never throws.
 *
 * Every call is recorded in the email delivery log (email_deliveries) with its
 * outcome — `log` says what the email was and who it concerns.
 */
export async function sendAccountEmail(
  input: AccountEmailInput,
  log: AccountEmailLog,
): Promise<{ sent: boolean; error?: string }> {
  const outcome = await sendAccountEmailUnrecorded(input);
  return recordPlatformEmail(
    outcome,
    { to: input.to.trim(), subject: input.subject.slice(0, 200) },
    log,
  );
}

type AccountEmailInput = {
  to: string;
  subject: string;
  message: string;
  /** Address the recipient's reply should go to (e.g. a form submitter). */
  replyTo?: string;
  /** Files to attach (Resend only; the Web3Forms fallback cannot carry them). */
  attachments?: Array<{ filename: string; content: Uint8Array; contentType?: string }>;
};

async function sendAccountEmailUnrecorded(
  input: AccountEmailInput,
): Promise<PlatformSendOutcome> {
  const recipient = input.to.trim();
  if (!recipient) {
    return {
      sent: false,
      status: "not_sent",
      provider: null,
      error: "No recipient address.",
    };
  }

  // 1) Preferred: Resend.
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    const from =
      process.env.RESEND_FROM?.trim() ||
      "ReplyCleverly <noreply@replycleverly.com>";
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [recipient],
          reply_to: input.replyTo?.trim() || undefined,
          subject: input.subject.slice(0, 200),
          html: brandedEmailHtml(input.subject, input.message),
          text: input.message,
          ...(input.attachments?.length
            ? {
                attachments: input.attachments.map((a) => ({
                  filename: a.filename,
                  content: Buffer.from(a.content).toString("base64"),
                  ...(a.contentType ? { content_type: a.contentType } : {}),
                })),
              }
            : {}),
        }),
      });
      if (!res.ok) {
        return {
          sent: false,
          status: "failed",
          provider: "resend",
          error: `resend_http_${res.status}`,
        };
      }
      return { sent: true, status: "sent", provider: "resend" };
    } catch (error) {
      return {
        sent: false,
        status: "failed",
        provider: "resend",
        error: error instanceof Error ? error.message : "resend send failed",
      };
    }
  }

  // 2) Fallback: Web3Forms (delivers to the key's inbox; best-effort).
  const accessKey =
    process.env.WEB3FORMS_ACCOUNT_ACCESS_KEY?.trim() ||
    process.env.WEB3FORMS_SUPPORT_ACCESS_KEY?.trim() ||
    process.env.WEB3FORMS_ACCESS_KEY?.trim() ||
    "";
  if (!accessKey) {
    return {
      sent: false,
      status: "not_sent",
      provider: null,
      error: "No RESEND_API_KEY or Web3Forms key set.",
    };
  }
  try {
    const res = await fetch("https://api.web3forms.com/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        access_key: accessKey,
        subject: input.subject.slice(0, 200),
        from_name: "ReplyCleverly",
        to: recipient,
        replyto: input.replyTo?.trim() || "support@replycleverly.com",
        message: `Intended recipient: ${recipient}\n\n${input.message}`,
      }),
    });
    if (!res.ok) {
      return {
        sent: false,
        status: "failed",
        provider: "web3forms",
        error: `web3forms_http_${res.status}`,
      };
    }
    return { sent: true, status: "sent", provider: "web3forms" };
  } catch (error) {
    return {
      sent: false,
      status: "failed",
      provider: "web3forms",
      error: error instanceof Error ? error.message : "send failed",
    };
  }
}

import PostalMime from "postal-mime";
import { createLogger } from "./logger";

const log = createLogger("airbnb_email_ingest");

/**
 * Airbnb review email ingest.
 *
 * Cloudflare Email Routing delivers mail for reviews+<teamId>@<ingest domain>
 * to this Worker (catch-all routing rule → Worker). Hosts auto-forward their
 * Airbnb notification emails to their team's address; the Worker parses the
 * review notification and POSTs it to the ReplyCleverly inbound reviews API,
 * which stores it and (optionally) drafts a reply for the host to paste into
 * Airbnb — there is no Airbnb API, so posting stays manual by design.
 *
 * Auth model: this Worker is a trusted first-party component. It sends the
 * platform-level INGEST_EMAIL_SECRET (wrangler secret, mirrored in the app's
 * env) plus the teamId parsed from the recipient address; the app validates
 * the secret and the team.
 *
 * Cost: Email Workers run on the standard Workers plan — effectively free at
 * review-notification volume, and there are zero Airbnb API calls.
 */

/* Regenerate with `npm run cf-typegen` after changing wrangler.jsonc. */
interface Env {
  APP_INGEST_URL: string;
  APP_FORWARDING_OTP_URL: string;
  INGEST_EMAIL_SECRET: string;
}

/** reviews+<teamId>@… → teamId (UUID), else null. */
function parseTeamId(rcptTo: string): string | null {
  const match = rcptTo
    .toLowerCase()
    .match(/^reviews\+([0-9a-f-]{36})@/i);
  return match ? match[1] : null;
}

/** "Jane left you a review" / "New review from Jane" → "Jane". */
function guestNameFromSubject(subject: string): string | null {
  const left = subject.match(/^(.{1,80}?)\s+left you a (?:\d-star\s+)?review/i);
  if (left) return left[1].trim();
  const from = subject.match(/review from\s+(.{1,80})$/i);
  return from ? from[1].trim() : null;
}

/** "5-star review" / "★★★★☆" style hints → 1..5, else null. Best effort. */
function ratingFromContent(subject: string, text: string): number | null {
  const explicit = (subject + " " + text).match(/\b([1-5])[\s-]*star/i);
  if (explicit) return Number(explicit[1]);
  const stars = text.match(/★{1,5}/);
  if (stars) return stars[0].length;
  return null;
}

/**
 * Mailbox providers verify a new forwarding destination by emailing it a
 * confirmation code (Gmail) or link (Outlook). Detect those, extract the
 * code/link, and surface them in the dashboard so the host can finish setup.
 */
const VERIFICATION_SENDERS = [
  "forwarding-noreply@google.com",
  "@accountprotection.microsoft.com",
  "@account.microsoft.com",
];

function isForwardingVerification(fromAddress: string, subject: string): boolean {
  const sender = VERIFICATION_SENDERS.some((s) => fromAddress.endsWith(s));
  return sender || /forwarding (confirmation|verification)/i.test(subject);
}

function extractOtp(subject: string, text: string): string | null {
  // Gmail: "(#123456789) Gmail Forwarding Confirmation" + code in the body.
  const labelled = (subject + "\n" + text).match(
    /(?:confirmation code|verification code|code)[:\s#(]*([0-9]{4,12})/i,
  );
  if (labelled) return labelled[1];
  const bare = (subject + "\n" + text).match(/\b([0-9]{6,12})\b/);
  return bare ? bare[1] : null;
}

function extractVerificationLink(text: string): string | null {
  const match = text.match(/https:\/\/[^\s<>"')]+/g);
  if (!match) return null;
  return match.find((u) => /verif|forwarding|vf-/i.test(u)) ?? null;
}

/** Collapse the notification's plain text into a storable review body. */
function cleanBody(text: string): string {
  return text
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 10_000);
}

export default {
  async email(message, env, ctx): Promise<void> {
    const teamId = parseTeamId(message.to);
    if (!teamId) {
      log.info("email_dropped", { reason: "unroutable_rcpt", to: message.to });
      return; // Not one of our ingest addresses — drop.
    }

    // message.raw is single-use: buffer once, then parse.
    const raw = await new Response(message.raw).arrayBuffer();
    const parsed = await PostalMime.parse(raw);

    const fromAddress = parsed.from?.address?.toLowerCase() ?? "";
    const subjectLine = parsed.subject ?? "";

    // Forwarding-setup verification (Gmail/Outlook OTP) — capture the code
    // and surface it in the dashboard instead of treating it as a review.
    if (isForwardingVerification(fromAddress, subjectLine)) {
      const otp = extractOtp(subjectLine, parsed.text ?? "");
      const link = extractVerificationLink(parsed.text ?? "");
      if (!otp && !link) {
        log.info("email_dropped", { reason: "verification_without_code", teamId });
        return;
      }
      const otpRes = await fetch(env.APP_FORWARDING_OTP_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ingest-secret": env.INGEST_EMAIL_SECRET,
        },
        body: JSON.stringify({
          teamId,
          otp: otp ?? "see-link",
          from: fromAddress,
          link: link ?? undefined,
        }),
      });
      log.info("forwarding_otp_relayed", {
        teamId,
        httpStatus: otpRes.status,
        status: otpRes.ok ? "success" : "error",
      });
      if (otpRes.status >= 500) throw new Error(`OTP API returned ${otpRes.status}`);
      return;
    }

    // Auto-forwarded mail keeps Airbnb in the From header (the envelope
    // sender becomes the host's mailbox). Header-From is spoofable, but the
    // per-team address + shared secret bound the blast radius to noise.
    if (!fromAddress.endsWith("airbnb.com")) {
      log.info("email_dropped", { reason: "not_airbnb", from: fromAddress, teamId });
      return;
    }

    const subject = subjectLine;
    const text = parsed.text ?? "";
    const body = cleanBody(text);
    const rating = ratingFromContent(subject, text);
    if (!body && rating === null) {
      log.info("email_dropped", { reason: "no_content", subject, teamId });
      return;
    }

    const messageId = message.headers.get("message-id");
    const payload = {
      teamId,
      source: "AIRBNB",
      // Message-ID makes redelivery/duplicate forwards idempotent.
      externalId: messageId ? `email:${messageId}` : undefined,
      authorName: guestNameFromSubject(subject) ?? undefined,
      rating: rating ?? undefined,
      title: subject || undefined,
      body: body || undefined,
      reviewedAt: parsed.date ?? undefined,
      metadata: { emailSubject: subject, emailFrom: fromAddress },
      generateReply: true,
    };

    const res = await fetch(env.APP_INGEST_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-ingest-secret": env.INGEST_EMAIL_SECRET,
      },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      log.info("review_ingested", { teamId, httpStatus: res.status, status: "success" });
      return;
    }

    const errBody = await res.text().catch(() => "");
    log.error("review_ingest_failed", {
      teamId,
      httpStatus: res.status,
      status: "error",
      body: errBody.slice(0, 300),
    });
    // 5xx = app hiccup: throw so Email Routing retries delivery later.
    // 4xx = our payload/team is wrong: retrying can't help, swallow.
    if (res.status >= 500) {
      throw new Error(`Ingest API returned ${res.status}`);
    }
  },
} satisfies ExportedHandler<Env>;

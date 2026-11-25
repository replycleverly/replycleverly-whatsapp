/**
 * Turning a Meta Cloud API error into (a) a retry decision and (b) a sentence a
 * business owner can act on. PURE (no imports).
 *
 * Retry rule - the one that keeps a customer from getting the same promotion
 * twice: a send is retried ONLY when Meta definitely did not accept it. That is a
 * response carrying one of the documented transient codes (or HTTP 429/5xx). A
 * timeout or dropped connection is "unknown" - the message may be on its way - and
 * is never retried automatically.
 *
 * Codes and meanings are from Meta's Cloud API error-codes page (read 2026-11-24),
 * plus 131030 (recipient not in the test allow-list) and 100/190 from Graph's
 * general error conventions.
 */

export type SendErrorInfo = {
  /** Safe to try again later: Meta rejected it without sending. */
  retry: boolean;
  /** Seconds to wait before the retry (a floor; the queue adds backoff). */
  retryAfterSec: number;
  /** Plain-English reason shown in the campaign report. */
  message: string;
  /** The customer asked not to get marketing messages - mark them opted out. */
  optOut?: boolean;
  /** Stop the whole campaign: every further send would fail the same way. */
  haltCampaign?: boolean;
};

const TRANSIENT: Record<number, string> = {
  1: "Meta had a temporary problem.",
  2: "Meta's service was temporarily overloaded.",
  4: "Too many requests were sent to Meta at once.",
  80007: "Your WhatsApp account reached its rate limit.",
  130429: "WhatsApp's sending speed limit was reached.",
  131000: "WhatsApp reported an unknown error.",
  131016: "WhatsApp's service was temporarily unavailable.",
  131056: "Too many messages were sent to this number in a short time.",
  131057: "Your WhatsApp account was in maintenance for a moment.",
  133004: "WhatsApp's server was temporarily unavailable.",
};

/** Meta codes where trying again later can help (the same set classifySendError retries). */
export const RETRYABLE_ERROR_CODES: number[] = Object.keys(TRANSIENT).map(Number);

export function classifySendError(
  code: number | null | undefined,
  httpStatus: number | null | undefined,
  rawMessage?: string | null,
): SendErrorInfo {
  const raw = (rawMessage ?? "").trim();
  const withRaw = (s: string) => (raw ? `${s} (Meta says: ${raw})` : s);

  if (code != null && TRANSIENT[code]) {
    return {
      retry: true,
      retryAfterSec: code === 131056 ? 6 : 30,
      message: `${TRANSIENT[code]} We'll retry automatically.`,
    };
  }
  if (httpStatus === 429 || (httpStatus != null && httpStatus >= 500)) {
    return {
      retry: true,
      retryAfterSec: 30,
      message: "Meta was temporarily unavailable. We'll retry automatically.",
    };
  }

  switch (code) {
    case 131026:
      return { retry: false, retryAfterSec: 0, message: "This number can't receive the message: it may not be on WhatsApp, or hasn't accepted WhatsApp's terms." };
    case 131050:
      return { retry: false, retryAfterSec: 0, optOut: true, message: "This customer chose to stop receiving marketing messages from you on WhatsApp." };
    case 130403:
      return { retry: false, retryAfterSec: 0, message: "You have blocked this customer on WhatsApp." };
    case 131049:
      return { retry: false, retryAfterSec: 0, message: "WhatsApp did not deliver this message to protect the customer's experience (they have received a lot of marketing recently). Try again no sooner than 24 hours later." };
    case 131048:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "WhatsApp is restricting how many messages your number can send because of spam reports. Check your number's quality in WhatsApp Manager." };
    case 131047:
      return { retry: false, retryAfterSec: 0, message: "The 24-hour reply window is closed. Only an approved template can start this conversation." };
    case 131030:
      return { retry: false, retryAfterSec: 0, message: "This number is not on your test allow-list. While your WhatsApp number is in test mode you can message only numbers you added in Meta's API setup." };
    case 131042:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "There is a problem with the payment method on your WhatsApp Business account. Fix it in WhatsApp Manager > Payment settings, then resume the campaign." };
    case 131031:
    case 368:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "Your WhatsApp Business account is restricted or disabled by Meta." };
    case 131063:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "Marketing templates are currently disabled for this WhatsApp number's Cloud API." };
    case 130497:
      return { retry: false, retryAfterSec: 0, message: "Your account is restricted from messaging numbers in this country." };
    case 132000:
    case 132012:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: withRaw("The template variables don't match what the template expects.") };
    case 132001:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "The template doesn't exist in this language, or it isn't approved yet." };
    case 132005:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "The translated template text is too long." };
    case 132007:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "Meta says this template's content violates a WhatsApp policy." };
    case 132015:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "This template is paused by Meta for low quality. Edit it or create a new one." };
    case 132016:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "This template was paused too many times and is permanently disabled. Create a new template." };
    case 133010:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "This WhatsApp number isn't registered on the WhatsApp Business Platform." };
    case 190:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "Your WhatsApp connection has expired. Reconnect WhatsApp in Integrations, then resume." };
    case 131005:
    case 10:
    case 200:
      return { retry: false, retryAfterSec: 0, haltCampaign: true, message: "ReplyCleverly doesn't have permission to send from this WhatsApp account. Reconnect WhatsApp in Integrations." };
    default:
      return {
        retry: false,
        retryAfterSec: 0,
        message: withRaw(
          code != null ? `WhatsApp could not send this message (error ${code}).` : "WhatsApp could not send this message.",
        ),
      };
  }
}

/** Retry delay for the Nth failed attempt (1-based): 30s, 2m, 8m ... capped at 30 min. */
export function backoffSeconds(attempt: number, floorSec = 30): number {
  return Math.min(Math.max(floorSec, 30 * 4 ** (attempt - 1)), 1800);
}

export const MAX_SEND_ATTEMPTS = 4;

/** Plain-English reasons for template creation / edit / delete failures. */
export function describeTemplateError(
  code: number | null | undefined,
  subcode: number | null | undefined,
  rawMessage?: string | null,
  userMessage?: string | null,
): string {
  const detail = (userMessage || rawMessage || "").trim();
  const tail = detail ? ` Meta says: ${detail}` : "";
  if (subcode === 2388024 || /already exists/i.test(detail)) {
    return `You already have a template with this name and language on this WhatsApp account. Choose a different name.${tail ? "" : ""}`;
  }
  if (subcode === 2388023 || /deleted/i.test(detail) && /30 days|wait/i.test(detail)) {
    return `Meta won't let you reuse this name yet: a template with this name was deleted recently. Pick another name, or wait up to 30 days.`;
  }
  switch (code) {
    case 190:
      return "Your WhatsApp connection has expired. Reconnect WhatsApp in Integrations and try again.";
    case 200:
    case 10:
      return `ReplyCleverly doesn't have permission to manage templates on this WhatsApp account. Reconnect WhatsApp in Integrations.${tail}`;
    case 4:
    case 80007:
    case 613:
      return "Meta is limiting how fast templates can be created (100 per hour). Wait a few minutes and try again.";
    case 100:
      return `Meta rejected the template details.${tail}`;
    default:
      return `Meta didn't accept the request.${tail || (code != null ? ` (error ${code})` : "")}`;
  }
}

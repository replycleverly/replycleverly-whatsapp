/**
 * The "you've been unsubscribed" confirmation sent after a customer replies STOP.
 * PURE (no imports).
 *
 * It is sent as an ordinary text message: the customer has just written to the business,
 * so WhatsApp's 24-hour customer-service window is open and no template is needed.
 * The wording is in the customer's language (guessed from the script of what they
 * wrote), unless the business has set its own text. The confirmation must NOT contain
 * an offer - it only confirms, and says how to come back.
 */

export const UNSUBSCRIBE_REPLIES = {
  en: "You've been unsubscribed and won't receive marketing messages from us. Reply START anytime to subscribe again.",
  ar: "تم إلغاء اشتراكك ولن تصلك رسائلنا التسويقية بعد الآن. أرسل START في أي وقت لإعادة الاشتراك.",
  hi: "आपकी सदस्यता रद्द कर दी गई है, अब आपको हमारे प्रचार संदेश नहीं मिलेंगे। दोबारा जुड़ने के लिए कभी भी START लिखें।",
} as const;

export type UnsubscribeLanguage = keyof typeof UNSUBSCRIBE_REPLIES;

/** Arabic-script -> Arabic, Devanagari -> Hindi, anything else -> English. */
export function guessReplyLanguage(text: string | null | undefined): UnsubscribeLanguage {
  const s = text ?? "";
  if (/[؀-ۿ]/.test(s)) return "ar";
  if (/[ऀ-ॿ]/.test(s)) return "hi";
  return "en";
}

export const MAX_CUSTOM_REPLY = 400;

export function pickUnsubscribeReply(customerText: string | null | undefined, customText?: string | null): string {
  const custom = (customText ?? "").trim();
  if (custom) return custom.slice(0, MAX_CUSTOM_REPLY);
  return UNSUBSCRIBE_REPLIES[guessReplyLanguage(customerText)];
}

/** Tapping the template's "Stop promotions" quick reply carries no free text of its own. */
export function replyContextText(msg: { text?: string; buttonText?: string; payload?: string }): string {
  return msg.text ?? msg.buttonText ?? msg.payload ?? "";
}

/**
 * Detecting a WhatsApp "stop sending me messages" reply, English and Arabic.
 * PURE (no imports).
 *
 * The match is deliberately EXACT, on the whole message after normalisation: a
 * customer writing "please don't stop the delivery" must not be unsubscribed.
 * A false opt-out silently loses a customer from every future campaign; a missed
 * one is caught by the next, more explicit STOP. When in doubt, do not opt out.
 */

/** Strip Arabic diacritics/tatweel, unify alef/yaa/taa-marbuta, drop punctuation. */
export function normalizeReply(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[آأإ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const OPT_OUT_PHRASES = [
  // English
  "stop",
  "stop all",
  "stop messages",
  "stop messaging",
  "stop promotions",
  "stop sending",
  "unsubscribe",
  "unsubscribe me",
  "opt out",
  "optout",
  "cancel",
  "cancel subscription",
  "end",
  "quit",
  "remove me",
  // Arabic
  "توقف",
  "قف",
  "وقف",
  "ايقاف",
  "ايقاف الرسايل",
  "ايقاف الرسائل",
  "توقف عن الارسال",
  "توقفوا",
  "الغاء",
  "الغاء الاشتراك",
  "الغي الاشتراك",
  "الغاء الاشتراك في الرسائل",
  "لا تراسلوني",
  "لا ارغب في الرسائل",
].map(normalizeReply);

const OPT_OUT_SET = new Set(OPT_OUT_PHRASES);

/**
 * Words that mean "unsubscribe" in a marketing context but are ALSO ordinary words in a
 * normal chat ("cancel my booking", "end of month", "wait / stop there"). They only count as an
 * unsubscribe when the customer is answering a campaign message (or has just received one),
 * never out of the blue.
 */
const AMBIGUOUS_PHRASES = ["cancel", "end", "quit", "الغاء", "قف", "وقف"].map(normalizeReply);
const AMBIGUOUS_SET = new Set(AMBIGUOUS_PHRASES);

export type OptOutStrength = "clear" | "ambiguous";

/** null = not an opt-out phrase at all. */
export function classifyOptOut(text: string | null | undefined): OptOutStrength | null {
  if (!isOptOutMessage(text)) return null;
  return AMBIGUOUS_SET.has(normalizeReply(text ?? "")) ? "ambiguous" : "clear";
}

export function isOptOutMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  const n = normalizeReply(text);
  return n.length > 0 && OPT_OUT_SET.has(n);
}

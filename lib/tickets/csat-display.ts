import type { CsatRatingStyle, TicketCsatRatingStyle } from "@/lib/ai-setup/types";
import { CSAT_EMOJI_FACES } from "@/lib/ai/csat-rating";

/**
 * Presentation of the 1–5 CSAT scale. Pure (shared by the email composer and
 * the public capture page). The stored value is always the number 1–5; these
 * helpers only decide what glyph the customer sees for each score.
 */

// The faces live with the parser that maps a face reply back to its score
// (lib/ai/csat-rating.ts) so the scale shown and the scale accepted cannot
// drift apart. Re-exported here for existing callers.
export { CSAT_EMOJI_FACES };
const EMOJI_FACES = CSAT_EMOJI_FACES;

/** Human label for each style (used in the config dropdown). */
export const RATING_STYLE_LABELS: Record<TicketCsatRatingStyle, string> = {
  emoji: "Emoji faces",
  numbers: "Numbers (1–5)",
  stars: "Stars",
  emoji_number: "Emoji + number",
};

/**
 * The 1–5 scale written out as one line, for channels that can only send text
 * (the post-chat CSAT request in a conversation). Matches the preview the owner
 * sees in the config card, so the message never surprises them.
 */
export function csatScaleLine(style: CsatRatingStyle): string {
  return [1, 2, 3, 4, 5].map((score) => ratingDisplay(style, score)).join("  ");
}

/** The glyph shown for a given score under the chosen style. */
export function ratingDisplay(
  style: TicketCsatRatingStyle,
  score: number,
): string {
  const n = Math.min(5, Math.max(1, Math.round(score)));
  switch (style) {
    case "numbers":
      return String(n);
    case "stars":
      return "★".repeat(n) + "☆".repeat(5 - n);
    case "emoji_number":
      return `${EMOJI_FACES[n - 1]} ${n}`;
    case "emoji":
    default:
      return EMOJI_FACES[n - 1] ?? String(n);
  }
}

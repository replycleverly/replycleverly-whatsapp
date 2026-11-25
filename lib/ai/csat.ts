import "server-only";

import type { CustomerServiceConfig } from "@/lib/ai-setup/types";
import { mergeCustomerServiceConfig } from "@/lib/customer-service/queries";
import { csatScaleLine } from "@/lib/tickets/csat-display";

/**
 * Conversation CSAT for the dashboard: the per-team config and the prompt the
 * customer receives, on top of the rating contract in ./csat-rating (pending
 * window + rating parser), which is re-exported here so callers keep importing
 * one CSAT module.
 *
 * Mirrored by workers/rc-widget-websocket/utils/csat.ts, which is where the
 * chat worker enforces the same rules.
 */

export const CSAT_THANK_YOU_MESSAGE = "Thank you for your feedback!";

export {
  CSAT_EMOJI_FACES,
  CSAT_REPLY_WINDOW_MS,
  hasCsatBeenHandled,
  hasCsatRating,
  isCsatPending,
  parseCsatRating,
} from "./csat-rating";
export type { CsatState } from "./csat-rating";

/** Resolve the per-team CSAT config (enabled + prompt + scale) from the teams row. */
export function resolveCsatConfig(
  customerServiceConfig: unknown,
): CustomerServiceConfig["csat"] {
  const merged = mergeCustomerServiceConfig(customerServiceConfig);
  return merged.csat;
}

/**
 * The chat message the customer receives: the owner's request followed by the
 * 1–5 scale in their chosen style, so a text-only channel still shows the
 * options. Replies in either form (a number or a glyph) parse back to 1–5.
 */
export function buildCsatPromptMessage(
  csat: CustomerServiceConfig["csat"],
): string {
  return `${csat.promptMessage.trim()}\n\n${csatScaleLine(csat.ratingStyle)}`;
}

import {
  type TicketConfig,
  TICKET_CSAT_RATING_STYLES,
  defaultTicketConfig,
} from "@/lib/ai-setup/types";

/**
 * Normalize a stored `teams.ticket_config` blob over the canonical defaults so
 * callers always receive a complete TicketConfig. Pure (no DB / not
 * server-only) so client previews and the wizard can reuse it.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function mergeTicketConfig(raw: unknown): TicketConfig {
  const defaults = defaultTicketConfig();
  if (!isRecord(raw)) return defaults;

  const csat = isRecord(raw.csat) ? raw.csat : {};
  return {
    csat: {
      enabled:
        typeof csat.enabled === "boolean"
          ? csat.enabled
          : defaults.csat.enabled,
      emailSubject:
        typeof csat.emailSubject === "string" &&
        csat.emailSubject.trim().length > 0
          ? csat.emailSubject
          : defaults.csat.emailSubject,
      emailBody:
        typeof csat.emailBody === "string" && csat.emailBody.trim().length > 0
          ? csat.emailBody
          : defaults.csat.emailBody,
      ratingStyle: TICKET_CSAT_RATING_STYLES.includes(
        csat.ratingStyle as never,
      )
        ? (csat.ratingStyle as TicketConfig["csat"]["ratingStyle"])
        : defaults.csat.ratingStyle,
    },
  };
}

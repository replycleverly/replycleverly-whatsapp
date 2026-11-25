import "server-only";

import { and, eq } from "drizzle-orm";

import {
  type CustomerServiceConfig,
  type SlaTarget,
  type TicketPriorityKey,
  defaultCustomerServiceConfig,
  FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE,
  FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE,
  TICKET_CSAT_RATING_STYLES,
} from "@/lib/ai-setup/types";
import { getDb, isDbConfigured } from "@/lib/db";
import { teams } from "@/lib/db/schema";
import { mergeEmailConfig } from "@/lib/email/config";

import { mergeEmailTemplates } from "./email-templates";
import { mergeTicketFields } from "./ticket-fields";
import { MAX_TRIGGER_WORDS } from "./types";
import { mergeTicketConfig } from "@/lib/tickets/config";
import { validateRequestedTeamId } from "@/lib/team/validation";

import type {
  CustomerServiceConfigData,
  CustomerServiceConfigError,
  TicketFallbackReadiness,
} from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Coerce a stored delay into whole seconds inside its allowed range. Anything
 * unparseable falls back to the default; an out-of-range number is clamped
 * rather than rejected, so a config edited by hand still saves and runs.
 */
function clampSeconds(
  value: unknown,
  range: { min: number; max: number },
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(range.max, Math.max(range.min, Math.round(value)));
}

/**
 * Merge a stored (possibly partial / legacy) config over the canonical
 * defaults so the UI always receives a fully-populated config object.
 *
 * @param stored - raw `teams.customer_service_config`.
 * @param storedEmailTemplates - raw `teams.email_templates`. Templates live in
 *   their own column now; omit it and the legacy `stored.emailTemplates` key is
 *   used instead (see mergeEmailTemplates).
 * @param storedTicketFields - raw `teams.ticket_fields`. Same arrangement:
 *   omit it and the legacy `stored.ticketFields` key is used.
 */
export function mergeCustomerServiceConfig(
  stored: unknown,
  storedEmailTemplates?: unknown,
  storedTicketFields?: unknown,
  storedTicketConfig?: unknown,
): CustomerServiceConfig {
  const defaults = defaultCustomerServiceConfig();
  if (!isRecord(stored)) {
    return {
      ...defaults,
      emailTemplates: mergeEmailTemplates(storedEmailTemplates, stored),
      ticketFields: mergeTicketFields(storedTicketFields, stored),
      ticketConfig: mergeTicketConfig(storedTicketConfig),
    };
  }

  const triggersAlerts = isRecord(stored.triggersAlerts)
    ? stored.triggersAlerts
    : {};
  const general = isRecord(stored.general) ? stored.general : {};
  const slaTargets =
    isRecord(general) && isRecord(general.slaTargets) ? general.slaTargets : {};
  const csat = isRecord(stored.csat) ? stored.csat : {};
  const followUp = isRecord(stored.followUp) ? stored.followUp : {};

  // Normalize a stored SLA value into the numeric {firstResponseMinutes,
  // resolutionMinutes} shape. Legacy rows stored free-text strings
  // ("15 min", "2 hours") per leg; those can't be parsed reliably, so they
  // fall back to the canonical default minutes rather than crash.
  function toMinutes(value: unknown, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.round(value)
      : fallback;
  }
  function mergeSlaTarget(raw: unknown, fallback: SlaTarget): SlaTarget {
    if (!isRecord(raw)) return { ...fallback };
    return {
      firstResponseMinutes: toMinutes(
        raw.firstResponseMinutes,
        fallback.firstResponseMinutes,
      ),
      resolutionMinutes: toMinutes(
        raw.resolutionMinutes,
        fallback.resolutionMinutes,
      ),
    };
  }

  return {
    triggersAlerts: {
      frustrationEscalation:
        typeof triggersAlerts.frustrationEscalation === "boolean"
          ? triggersAlerts.frustrationEscalation
          : defaults.triggersAlerts.frustrationEscalation,
      // Clamped to MAX_TRIGGER_WORDS: configs written before the cap existed
      // could hold more, and the save schema would then reject every edit until
      // the extras were removed by hand.
      triggerWords: Array.isArray(triggersAlerts.triggerWords)
        ? triggersAlerts.triggerWords
            .filter((word): word is string => typeof word === "string")
            .slice(0, MAX_TRIGGER_WORDS)
        : defaults.triggersAlerts.triggerWords,
      alertRecipients: Array.isArray(triggersAlerts.alertRecipients)
        ? triggersAlerts.alertRecipients.filter(
            (email): email is string => typeof email === "string",
          )
        : defaults.triggersAlerts.alertRecipients,
      alertOnAllSentiments:
        typeof triggersAlerts.alertOnAllSentiments === "boolean"
          ? triggersAlerts.alertOnAllSentiments
          : defaults.triggersAlerts.alertOnAllSentiments,
      emailAlertsEnabled:
        typeof triggersAlerts.emailAlertsEnabled === "boolean"
          ? triggersAlerts.emailAlertsEnabled
          : defaults.triggersAlerts.emailAlertsEnabled,
      dashboardAlertsEnabled:
        typeof triggersAlerts.dashboardAlertsEnabled === "boolean"
          ? triggersAlerts.dashboardAlertsEnabled
          : defaults.triggersAlerts.dashboardAlertsEnabled,
    },
    general: {
      ticketPrefix:
        typeof general.ticketPrefix === "string"
          ? general.ticketPrefix
          : defaults.general.ticketPrefix,
      ticketStart:
        typeof general.ticketStart === "number"
          ? general.ticketStart
          : defaults.general.ticketStart,
      slaTargets: (
        ["LOW", "MEDIUM", "HIGH", "URGENT"] as TicketPriorityKey[]
      ).reduce(
        (acc, key) => {
          acc[key] = mergeSlaTarget(
            slaTargets[key],
            defaults.general.slaTargets[key],
          );
          return acc;
        },
        {} as Record<TicketPriorityKey, SlaTarget>,
      ),
      aiCanCloseTickets:
        typeof general.aiCanCloseTickets === "boolean"
          ? general.aiCanCloseTickets
          : defaults.general.aiCanCloseTickets,
    },
    // Own column since drizzle/teams_ticket_fields_column.sql; `stored` is the
    // legacy fallback for teams not yet stripped.
    ticketFields: mergeTicketFields(storedTicketFields, stored),
    // Own column `teams.ticket_config` (drizzle/tickets_csat.sql).
    ticketConfig: mergeTicketConfig(storedTicketConfig),
    // Own column since drizzle/teams_email_templates_column.sql; `stored` is
    // passed as the legacy fallback for teams not yet stripped.
    emailTemplates: mergeEmailTemplates(storedEmailTemplates, stored),
    csat: {
      enabled:
        typeof csat.enabled === "boolean"
          ? csat.enabled
          : defaults.csat.enabled,
      promptMessage:
        typeof csat.promptMessage === "string" &&
        csat.promptMessage.trim().length > 0
          ? csat.promptMessage
          : defaults.csat.promptMessage,
      // Rows saved before the chat scale was configurable have no style.
      ratingStyle: TICKET_CSAT_RATING_STYLES.includes(
        csat.ratingStyle as (typeof TICKET_CSAT_RATING_STYLES)[number],
      )
        ? (csat.ratingStyle as CustomerServiceConfig["csat"]["ratingStyle"])
        : defaults.csat.ratingStyle,
    },
    // Rows written before the follow-up ladder existed have no block at all —
    // they get the defaults, which is the behaviour the feature ships with.
    followUp: {
      enabled:
        typeof followUp.enabled === "boolean"
          ? followUp.enabled
          : defaults.followUp.enabled,
      nudgeAfterSeconds: clampSeconds(
        followUp.nudgeAfterSeconds,
        FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE,
        defaults.followUp.nudgeAfterSeconds,
      ),
      nudgeMessage:
        typeof followUp.nudgeMessage === "string" &&
        followUp.nudgeMessage.trim().length > 0
          ? followUp.nudgeMessage
          : defaults.followUp.nudgeMessage,
      endAfterNudgeSeconds: clampSeconds(
        followUp.endAfterNudgeSeconds,
        FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE,
        defaults.followUp.endAfterNudgeSeconds,
      ),
    },
  };
}

/**
 * Derive the "Create a ticket" fallback readiness from a team's raw config
 * columns, so a caller that already holds the row (the AI Agent wizard's
 * config query) pays no extra round trip.
 *
 * @param input.customerServiceConfig - raw `teams.customer_service_config`.
 * @param input.emailConfig - raw `teams.email_config` (legacy rows keep SMTP
 *   inside the Customer Service config; mergeEmailConfig handles both).
 */
export function evaluateTicketFallbackReadiness(input: {
  customerServiceConfig: unknown;
  emailConfig: unknown;
}): TicketFallbackReadiness {
  const { triggersAlerts } = mergeCustomerServiceConfig(
    input.customerServiceConfig,
  );
  const smtp = mergeEmailConfig(
    input.emailConfig,
    input.customerServiceConfig,
  ).smtp;
  const smtpConfigured = Boolean(smtp.enabled && smtp.host && smtp.fromEmail);
  const hasAlertRecipients = triggersAlerts.alertRecipients.some(
    (email) => email.trim().length > 0,
  );

  return {
    dashboardAlertsEnabled: triggersAlerts.dashboardAlertsEnabled,
    emailAlertsEnabled: triggersAlerts.emailAlertsEnabled,
    hasAlertRecipients,
    smtpConfigured,
    // The email leg only counts when it can actually be delivered — an enabled
    // toggle with no recipients (or no SMTP) notifies nobody.
    teamNotified:
      triggersAlerts.dashboardAlertsEnabled ||
      (triggersAlerts.emailAlertsEnabled &&
        hasAlertRecipients &&
        smtpConfigured),
  };
}

/** Load the Customer Service config for the active business (team). */
export async function getCustomerServiceConfig(
  teamId: string,
): Promise<CustomerServiceConfigData | CustomerServiceConfigError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  const db = getDb();
  const [team] = await db
    .select({
      id: teams.id,
      name: teams.name,
      customerServiceConfig: teams.customerServiceConfig,
      emailConfig: teams.emailConfig,
      emailTemplates: teams.emailTemplates,
      ticketFields: teams.ticketFields,
      ticketConfig: teams.ticketConfig,
    })
    .from(teams)
    .where(
      and(
        eq(teams.id, teamId),
        eq(teams.orgId, teamScope.orgId),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);

  if (!team) {
    return { message: "Business not found." };
  }

  // Same "is SMTP usable" test as lib/email/send.ts → deliverViaSmtp, derived
  // from the row already loaded here (no extra query, and no Vault read: the
  // password is a send-time concern).
  const smtp = mergeEmailConfig(
    team.emailConfig,
    team.customerServiceConfig,
  ).smtp;

  return {
    teamId: team.id,
    teamName: team.name,
    config: mergeCustomerServiceConfig(
      team.customerServiceConfig,
      team.emailTemplates,
      team.ticketFields,
      team.ticketConfig,
    ),
    smtpConfigured: Boolean(smtp.enabled && smtp.host && smtp.fromEmail),
  };
}

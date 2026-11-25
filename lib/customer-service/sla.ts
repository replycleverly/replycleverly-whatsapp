import type { SlaTarget } from "@/lib/ai-setup/types";

/**
 * SLA measurement for Customer Service tickets.
 *
 * Targets are configured per priority as whole minutes (Customer Service →
 * General → Priority & SLA Targets) and stored in
 * `teams.customer_service_config.general.slaTargets`. At ticket-creation time a
 * DB trigger (see drizzle/tickets_sla_tracking.sql) snapshots those targets
 * into `tickets.first_response_due_at` / `tickets.resolution_due_at`, so the
 * deadlines stay stable even if the business later edits its SLA config.
 *
 * "First response" = the first PUBLIC reply from a HUMAN agent, captured in
 * `tickets.first_response_at` (a ticket comment with author_type='agent' &
 * is_internal=false, or an agent chat message with sender_type='agent').
 * "Resolution" is measured against the existing `tickets.resolved_at`.
 */

/** Render a minutes target for humans: "15 min", "2 hours", "3 days". */
export function formatSlaMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "No target";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) {
    const hours = minutes / 60;
    const rounded = Number.isInteger(hours) ? hours : Math.round(hours * 10) / 10;
    return `${rounded} ${rounded === 1 ? "hour" : "hours"}`;
  }
  const days = minutes / 1440;
  const rounded = Number.isInteger(days) ? days : Math.round(days * 10) / 10;
  return `${rounded} ${rounded === 1 ? "day" : "days"}`;
}

export type SlaLegStatus =
  /** No target configured for this leg — nothing to measure against. */
  | "none"
  /** Target met (responded/resolved on or before the deadline). */
  | "met"
  /** Deadline passed and the event still hasn't happened. */
  | "breached"
  /** Not yet due; the clock is still running. */
  | "pending";

export type SlaLeg = {
  status: SlaLegStatus;
  /** The deadline snapshot, if one was set at creation. */
  dueAt: Date | null;
  /** When the event actually happened (first response / resolution). */
  metAt: Date | null;
};

export type TicketSla = {
  firstResponse: SlaLeg;
  resolution: SlaLeg;
};

function toDate(value: Date | string | null | undefined): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Evaluate one SLA leg given its deadline and (optional) fulfilment time. */
function evaluateLeg(
  dueAt: Date | null,
  metAt: Date | null,
  now: Date,
): SlaLeg {
  if (!dueAt) return { status: "none", dueAt: null, metAt };
  if (metAt) {
    return { status: metAt <= dueAt ? "met" : "breached", dueAt, metAt };
  }
  return { status: now > dueAt ? "breached" : "pending", dueAt, metAt: null };
}

type TicketSlaInput = {
  firstResponseAt?: Date | string | null;
  firstResponseDueAt?: Date | string | null;
  resolutionDueAt?: Date | string | null;
  resolvedAt?: Date | string | null;
};

/**
 * Compute both SLA legs for a ticket from its persisted timestamps. Pure and
 * safe on the client — pass `now` for deterministic rendering when needed.
 */
export function computeTicketSla(
  ticket: TicketSlaInput,
  now: Date = new Date(),
): TicketSla {
  return {
    firstResponse: evaluateLeg(
      toDate(ticket.firstResponseDueAt),
      toDate(ticket.firstResponseAt),
      now,
    ),
    resolution: evaluateLeg(
      toDate(ticket.resolutionDueAt),
      toDate(ticket.resolvedAt),
      now,
    ),
  };
}

/**
 * The deadline for one priority, in minutes, from a team's SLA config. Used by
 * app code that needs the target without going through the DB trigger (e.g.
 * display). The trigger is the source of truth for what actually gets stored.
 */
export function slaTargetToDeadlines(
  target: SlaTarget,
  createdAt: Date,
): { firstResponseDueAt: Date | null; resolutionDueAt: Date | null } {
  const addMinutes = (m: number): Date | null =>
    m > 0 ? new Date(createdAt.getTime() + m * 60_000) : null;
  return {
    firstResponseDueAt: addMinutes(target.firstResponseMinutes),
    resolutionDueAt: addMinutes(target.resolutionMinutes),
  };
}

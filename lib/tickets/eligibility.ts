import "server-only";

import { eq } from "drizzle-orm";

import { APP_CONFIG_KEYS, getAppConfigFlag } from "@/lib/app-config";
import { getDb, isDbConfigured } from "@/lib/db";
import { teams } from "@/lib/db/schema";

import {
  TICKETS_PLATFORM_DISABLED_REASON,
  TICKETS_TEAM_DISABLED_REASON,
} from "./eligibility-copy";

/**
 * THE rule for whether a NEW ticket may be opened. Two switches, both must be on:
 *
 *   • `teams.is_tickets_enabled`   — this business specifically.
 *   • app_config `tickets.enabled` — the platform, every business at once.
 *
 * It gates CREATING only. Viewing, replying, resolving, closing and commenting
 * on existing tickets all stay available while the gate is shut — a business
 * that stops taking tickets must still be able to finish the ones it has.
 *
 * The AI/queue paths in `workers/rc-widget-websocket` (createSupportTicket)
 * apply the same two switches; keep them in step.
 *
 * Unlike booking this FAILS OPEN on a read error. Ticketing is an existing
 * capability and a ticket is a durable record of a customer's request, so a
 * database hiccup must not turn into silently dropping one — same rule as every
 * other app_config switch (lib/app-config).
 *
 * @param teamId a team id ALREADY validated for the caller's scope
 *   (validateRequestedTeamId). This answers "may this business open a ticket",
 *   never "may this user act on this business".
 */

export type TicketBlockCode = "team_disabled" | "platform_disabled";

export type TicketEligibility =
  | { allowed: true }
  | { allowed: false; reason: string; code: TicketBlockCode };

export type TicketCreationState = {
  /** The combined verdict, with the reason when blocked. */
  gate: TicketEligibility;
  /** This business's own switch (`teams.is_tickets_enabled`). */
  isTicketsEnabled: boolean;
  /** The platform switch. False means this business's own toggle cannot help. */
  platformEnabled: boolean;
};

export async function getTicketCreationState(
  teamId: string,
): Promise<TicketCreationState> {
  let isTicketsEnabled = true;
  let platformEnabled = true;

  if (isDbConfigured()) {
    try {
      const [team] = await getDb()
        .select({ enabled: teams.isTicketsEnabled })
        .from(teams)
        .where(eq(teams.id, teamId))
        .limit(1);
      isTicketsEnabled = team?.enabled ?? true;
    } catch (error) {
      console.error("[tickets] team switch read failed, failing open", error);
    }

    // getAppConfigFlag already fails open to the key's default.
    platformEnabled = await getAppConfigFlag(APP_CONFIG_KEYS.TICKETS_ENABLED);
  }

  // The business's own switch is reported FIRST because its message stays true
  // after any maintenance ends.
  const gate: TicketEligibility = !isTicketsEnabled
    ? {
        allowed: false,
        reason: TICKETS_TEAM_DISABLED_REASON,
        code: "team_disabled",
      }
    : !platformEnabled
      ? {
          allowed: false,
          reason: TICKETS_PLATFORM_DISABLED_REASON,
          code: "platform_disabled",
        }
      : { allowed: true };

  return { gate, isTicketsEnabled, platformEnabled };
}

export async function checkTicketCreationGate(
  teamId: string,
): Promise<TicketEligibility> {
  return (await getTicketCreationState(teamId)).gate;
}

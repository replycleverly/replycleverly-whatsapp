/**
 * The sentences shown when ticket creation is switched off. Kept apart from
 * lib/tickets/eligibility.ts (server-only) so the Tickets page can show the
 * exact text the server actions refuse with.
 */

/** The business's own switch is off — the more actionable message of the two. */
export const TICKETS_TEAM_DISABLED_REASON =
  "Ticket creation is turned off for this business. Turn it on from the Tickets page to raise new tickets.";

/** The platform switch is off. Temporary by design, so the copy says so. */
export const TICKETS_PLATFORM_DISABLED_REASON =
  "Ticket creation is temporarily paused while we carry out maintenance. Your existing tickets are unaffected.";

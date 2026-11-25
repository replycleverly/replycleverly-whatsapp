"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { teams } from "@/lib/db/schema";
import {
  hasPermissionSlug,
  requireActionPermission,
} from "@/lib/access/route-guard";
import { validateRequestedTeamId } from "@/lib/team/validation";
import { mergeCustomerServiceConfig } from "@/lib/customer-service/queries";
import type { CustomerServiceConfig } from "@/lib/ai-setup/types";
import { getTicketCounterState } from "@/lib/tickets/reference";
import type {
  TicketNumberingData,
  TicketNumberingError,
  TicketNumberingInput,
  TicketNumberingSaveResult,
} from "./numbering-types";

/** Numbering settings + counter state for the customer-service page. */
export async function fetchTicketNumberingData(
  teamId: string,
): Promise<TicketNumberingData | TicketNumberingError> {
  if (!isDbConfigured()) {
    return { message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { message: teamScope.error, denied: true };
  }

  if (!(await hasPermissionSlug("ai_setup.view"))) {
    return {
      message: "You do not have permission to view ticket numbering.",
      denied: true,
    };
  }

  const db = getDb();
  const [team] = await db
    .select({ config: teams.customerServiceConfig })
    .from(teams)
    .where(eq(teams.id, teamScope.teamId))
    .limit(1);

  if (!team) {
    return { message: "Business not found." };
  }

  const general = mergeCustomerServiceConfig(team.config).general;
  return {
    teamId: teamScope.teamId,
    prefix: general.ticketPrefix,
    start: general.ticketStart,
    counter: await getTicketCounterState(teamScope.teamId),
    canManage: await hasPermissionSlug("ai_setup.manage"),
  };
}

/**
 * Save the ticket numbering settings. The prefix is editable at any time; the
 * start number is locked as soon as the first ticket number has been issued
 * (team_ticket_counters row exists). Same permission gate as the closing
 * reasons on this page.
 */
export async function saveTicketNumbering(
  teamId: string,
  input: TicketNumberingInput,
): Promise<TicketNumberingSaveResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const prefix = (input.prefix ?? "").trim().replace(/-+$/, "");
  if (!prefix) return { error: "A prefix is required." };
  if (prefix.length > 20) {
    return { error: "Prefix must be 20 characters or fewer." };
  }
  const start = input.start;
  if (!Number.isInteger(start) || start < 0 || start > 1_000_000_000) {
    return { error: "Start number must be between 0 and 1,000,000,000." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error };
  }

  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;

  const db = getDb();
  const [team] = await db
    .select({ config: teams.customerServiceConfig })
    .from(teams)
    .where(eq(teams.id, teamScope.teamId))
    .limit(1);
  if (!team) {
    return { error: "Business not found." };
  }

  const base = mergeCustomerServiceConfig(team.config);
  const counter = await getTicketCounterState(teamScope.teamId);
  if (counter.initiated && start !== base.general.ticketStart) {
    return {
      error:
        "Ticket numbering has already started — the start number can no longer be changed.",
    };
  }

  const nextConfig: CustomerServiceConfig = {
    ...base,
    general: { ...base.general, ticketPrefix: prefix, ticketStart: start },
  };

  // emailTemplates and ticketFields live in their own columns, but
  // mergeCustomerServiceConfig always returns a complete config — and the
  // select above does not load those columns, so `base` carries DEFAULTS for
  // them. Writing nextConfig as-is would re-inject both legacy blob keys with
  // default content and silently undo those migrations for this team.
  const { emailTemplates, ticketFields, ...configWithoutOwnColumns } =
    nextConfig;
  void emailTemplates;
  void ticketFields;

  await db
    .update(teams)
    .set({ customerServiceConfig: configWithoutOwnColumns, updatedAt: new Date() })
    .where(eq(teams.id, teamScope.teamId));

  revalidatePath("/dashboard/customer-service");

  return { success: "Ticket numbering saved." };
}

"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { ticketClosingReasons } from "@/lib/db/schema";
import {
  loadRouteAccess,
  requireActionPermission,
} from "@/lib/access/route-guard";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  getTicketClosingReasonsPageData,
  TICKET_CLOSING_REASONS_SOFT_LIMIT,
} from "./queries";
import type {
  TicketClosingReason,
  TicketClosingReasonInput,
  TicketClosingReasonMutationResult,
} from "./types";

const TICKET_CLOSING_REASONS_PATH = "/dashboard/customer-service";

export async function fetchTicketClosingReasonsPageData(teamId: string) {
  return getTicketClosingReasonsPageData(teamId);
}

type ManageContext = { teamId: string; selfId: string };

async function resolveManageContext(
  teamId: string,
): Promise<ManageContext | TicketClosingReasonMutationResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error };
  }

  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;

  const access = await loadRouteAccess();
  if (!access) {
    return { error: "You do not have permission to perform this action." };
  }

  return { teamId: teamScope.teamId, selfId: access.userId };
}

function isManageError(
  value: ManageContext | TicketClosingReasonMutationResult,
): value is TicketClosingReasonMutationResult {
  return "error" in value;
}

function normalizeLabel(
  input: TicketClosingReasonInput,
): { label: string } | { error: string } {
  const label = input.label?.trim();
  if (!label) return { error: "A reason is required." };
  if (label.length > 80) {
    return { error: "Reason must be 80 characters or fewer." };
  }
  return { label };
}

function toReason(
  row: typeof ticketClosingReasons.$inferSelect,
): TicketClosingReason {
  return {
    id: row.id,
    label: row.label,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createTicketClosingReason(
  teamId: string,
  input: TicketClosingReasonInput,
): Promise<TicketClosingReasonMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const normalized = normalizeLabel(input);
  if ("error" in normalized) return normalized;

  const db = getDb();

  const [duplicate] = await db
    .select({ id: ticketClosingReasons.id })
    .from(ticketClosingReasons)
    .where(
      and(
        eq(ticketClosingReasons.teamId, ctx.teamId),
        eq(ticketClosingReasons.isDeleted, false),
        sql`lower(${ticketClosingReasons.label}) = lower(${normalized.label})`,
      ),
    )
    .limit(1);

  if (duplicate) {
    return { error: "This reason already exists." };
  }

  const [row] = await db
    .insert(ticketClosingReasons)
    .values({ teamId: ctx.teamId, label: normalized.label, createdBy: ctx.selfId })
    .returning();

  const [{ count: activeCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(ticketClosingReasons)
    .where(
      and(
        eq(ticketClosingReasons.teamId, ctx.teamId),
        eq(ticketClosingReasons.isDeleted, false),
      ),
    );

  revalidatePath(TICKET_CLOSING_REASONS_PATH);

  const willExceedSoftLimit = activeCount > TICKET_CLOSING_REASONS_SOFT_LIMIT;

  return {
    success: "Closing reason added.",
    reason: row ? toReason(row) : undefined,
    ...(willExceedSoftLimit
      ? {
          warning: `You now have more than ${TICKET_CLOSING_REASONS_SOFT_LIMIT} closing reasons — consider removing ones you no longer use.`,
        }
      : {}),
  };
}

export async function deleteTicketClosingReason(
  teamId: string,
  reasonId: string,
): Promise<TicketClosingReasonMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const db = getDb();
  const [row] = await db
    .update(ticketClosingReasons)
    .set({ isDeleted: true, isActive: false, updatedAt: new Date() })
    .where(
      and(
        eq(ticketClosingReasons.id, reasonId),
        eq(ticketClosingReasons.teamId, ctx.teamId),
        eq(ticketClosingReasons.isDeleted, false),
      ),
    )
    .returning({ id: ticketClosingReasons.id });

  if (!row) {
    return { error: "Closing reason not found." };
  }

  revalidatePath(TICKET_CLOSING_REASONS_PATH);
  return { success: "Closing reason deleted." };
}

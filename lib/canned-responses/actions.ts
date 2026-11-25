"use server";

import { revalidatePath } from "next/cache";
import { and, eq, ne, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { cannedResponses } from "@/lib/db/schema";
import { canEditOverviewTab } from "@/lib/business/team-detail/permissions";
import { getTeamDetailAccessContext } from "@/lib/business/team-detail/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { getCannedResponsesPageData } from "./queries";
import type {
  CannedResponse,
  CannedResponseInput,
  CannedResponseMutationResult,
} from "./types";

const CANNED_RESPONSES_PATH = "/dashboard/settings/canned-responses";

export async function fetchCannedResponsesPageData(teamId: string) {
  return getCannedResponsesPageData(teamId);
}

type ManageContext = {
  teamId: string;
  selfId: string;
};

async function resolveManageContext(
  teamId: string,
): Promise<ManageContext | CannedResponseMutationResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error };
  }

  const accessResult = await getTeamDetailAccessContext(teamScope.teamId);
  if (!accessResult.ok) {
    return { error: accessResult.error };
  }

  if (!canEditOverviewTab(accessResult.access)) {
    return { error: "You do not have permission to manage canned responses." };
  }

  return { teamId: teamScope.teamId, selfId: accessResult.access.userId };
}

function isManageError(
  value: ManageContext | CannedResponseMutationResult,
): value is CannedResponseMutationResult {
  return "error" in value;
}

function normalizeInput(
  input: CannedResponseInput,
):
  | { shortcut: string; title: string; content: string }
  | { error: string } {
  let shortcut = input.shortcut?.trim();
  if (!shortcut) {
    return { error: "Shortcut is required." };
  }
  if (!shortcut.startsWith("/")) {
    shortcut = `/${shortcut}`;
  }
  if (shortcut.length > 60) {
    return { error: "Shortcut must be 60 characters or fewer." };
  }
  if (/\s/.test(shortcut)) {
    return { error: "Shortcut cannot contain spaces." };
  }

  const title = input.title?.trim();
  if (!title) {
    return { error: "Title is required." };
  }
  if (title.length > 120) {
    return { error: "Title must be 120 characters or fewer." };
  }

  const content = input.content?.trim();
  if (!content) {
    return { error: "Content is required." };
  }
  if (content.length > 5000) {
    return { error: "Content must be 5000 characters or fewer." };
  }

  return { shortcut, title, content };
}

function toResponse(
  row: typeof cannedResponses.$inferSelect,
): CannedResponse {
  return {
    id: row.id,
    shortcut: row.shortcut,
    title: row.title,
    content: row.content,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createCannedResponse(
  teamId: string,
  input: CannedResponseInput,
): Promise<CannedResponseMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const normalized = normalizeInput(input);
  if ("error" in normalized) return normalized;

  const db = getDb();

  // Enforce per-team unique shortcut among non-deleted responses.
  const [existing] = await db
    .select({ id: cannedResponses.id })
    .from(cannedResponses)
    .where(
      and(
        eq(cannedResponses.teamId, ctx.teamId),
        eq(cannedResponses.isDeleted, false),
        sql`lower(${cannedResponses.shortcut}) = lower(${normalized.shortcut})`,
      ),
    )
    .limit(1);

  if (existing) {
    return { error: "A canned response with this shortcut already exists." };
  }

  const [row] = await db
    .insert(cannedResponses)
    .values({
      teamId: ctx.teamId,
      shortcut: normalized.shortcut,
      title: normalized.title,
      content: normalized.content,
      isActive: input.isActive ?? true,
      createdBy: ctx.selfId,
    })
    .returning();

  revalidatePath(CANNED_RESPONSES_PATH);
  return {
    success: "Canned response created.",
    response: row ? toResponse(row) : undefined,
  };
}

export async function updateCannedResponse(
  teamId: string,
  responseId: string,
  input: CannedResponseInput,
): Promise<CannedResponseMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const normalized = normalizeInput(input);
  if ("error" in normalized) return normalized;

  const db = getDb();

  const [duplicate] = await db
    .select({ id: cannedResponses.id })
    .from(cannedResponses)
    .where(
      and(
        eq(cannedResponses.teamId, ctx.teamId),
        eq(cannedResponses.isDeleted, false),
        ne(cannedResponses.id, responseId),
        sql`lower(${cannedResponses.shortcut}) = lower(${normalized.shortcut})`,
      ),
    )
    .limit(1);

  if (duplicate) {
    return { error: "A canned response with this shortcut already exists." };
  }

  const [row] = await db
    .update(cannedResponses)
    .set({
      shortcut: normalized.shortcut,
      title: normalized.title,
      content: normalized.content,
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(cannedResponses.id, responseId),
        eq(cannedResponses.teamId, ctx.teamId),
        eq(cannedResponses.isDeleted, false),
      ),
    )
    .returning();

  if (!row) {
    return { error: "Canned response not found." };
  }

  revalidatePath(CANNED_RESPONSES_PATH);
  return { success: "Canned response updated.", response: toResponse(row) };
}

export async function deleteCannedResponse(
  teamId: string,
  responseId: string,
): Promise<CannedResponseMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const db = getDb();
  const [row] = await db
    .update(cannedResponses)
    .set({ isDeleted: true, isActive: false, updatedAt: new Date() })
    .where(
      and(
        eq(cannedResponses.id, responseId),
        eq(cannedResponses.teamId, ctx.teamId),
        eq(cannedResponses.isDeleted, false),
      ),
    )
    .returning({ id: cannedResponses.id });

  if (!row) {
    return { error: "Canned response not found." };
  }

  revalidatePath(CANNED_RESPONSES_PATH);
  return { success: "Canned response deleted." };
}

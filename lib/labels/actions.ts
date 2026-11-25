"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  conversationLabelAssignments,
  conversationLabels,
  conversations,
  teams,
} from "@/lib/db/schema";
import {
  auditMetadataForInsert,
  auditMetadataPatch,
} from "@/lib/audit/metadata";
import { canEditOverviewTab } from "@/lib/business/team-detail/permissions";
import { getTeamDetailAccessContext } from "@/lib/business/team-detail/queries";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { getLabelsPageData } from "./queries";
import type { ConversationLabel, LabelInput, LabelMutationResult } from "./types";

const LABELS_PATH = "/dashboard/settings/labels";
const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const DEFAULT_COLOR = "#1A35D8";

export async function fetchLabelsPageData(teamId: string) {
  return getLabelsPageData(teamId);
}

type ManageContext = {
  teamId: string;
  selfId: string;
};

async function resolveManageContext(
  teamId: string,
  requireManage = true,
): Promise<ManageContext | LabelMutationResult> {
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

  if (requireManage && !canEditOverviewTab(accessResult.access)) {
    return { error: "You do not have permission to manage labels." };
  }

  return { teamId: teamScope.teamId, selfId: accessResult.access.userId };
}

function isManageError(
  value: ManageContext | LabelMutationResult,
): value is LabelMutationResult {
  return "error" in value;
}

function normalizeInput(
  input: LabelInput,
): { name: string; color: string; aiHint: string | null } | { error: string } {
  const name = input.name?.trim();
  if (!name) {
    return { error: "Label name is required." };
  }
  if (name.length > 60) {
    return { error: "Label name must be 60 characters or fewer." };
  }

  const color = input.color?.trim() || DEFAULT_COLOR;
  if (!HEX_COLOR.test(color)) {
    return { error: "Color must be a valid hex value (e.g. #1A35D8)." };
  }

  const aiHint = input.aiHint?.trim() ? input.aiHint.trim() : null;
  if (aiHint && aiHint.length > 280) {
    return { error: "AI hint must be 280 characters or fewer." };
  }

  return { name, color, aiHint };
}

function toLabel(row: typeof conversationLabels.$inferSelect): ConversationLabel {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    aiHint: row.aiHint,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    createdByAi: row.createdByAi,
    needsReview: row.createdByAi && row.reviewedAt === null,
  };
}

export async function createLabel(
  teamId: string,
  input: LabelInput,
): Promise<LabelMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const normalized = normalizeInput(input);
  if ("error" in normalized) return normalized;

  const db = getDb();

  // Enforce per-team unique name among non-deleted labels.
  const [existing] = await db
    .select({ id: conversationLabels.id })
    .from(conversationLabels)
    .where(
      and(
        eq(conversationLabels.teamId, ctx.teamId),
        eq(conversationLabels.isDeleted, false),
        sql`lower(${conversationLabels.name}) = lower(${normalized.name})`,
      ),
    )
    .limit(1);

  if (existing) {
    return { error: "A label with this name already exists." };
  }

  const [row] = await db
    .insert(conversationLabels)
    .values({
      teamId: ctx.teamId,
      name: normalized.name,
      color: normalized.color,
      aiHint: normalized.aiHint,
      isActive: input.isActive ?? true,
      createdBy: ctx.selfId,
      metadata: await auditMetadataForInsert(),
    })
    .returning();

  revalidatePath(LABELS_PATH);
  return { success: "Label created.", label: row ? toLabel(row) : undefined };
}

export async function updateLabel(
  teamId: string,
  labelId: string,
  input: LabelInput,
): Promise<LabelMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const normalized = normalizeInput(input);
  if ("error" in normalized) return normalized;

  const db = getDb();

  const [duplicate] = await db
    .select({ id: conversationLabels.id })
    .from(conversationLabels)
    .where(
      and(
        eq(conversationLabels.teamId, ctx.teamId),
        eq(conversationLabels.isDeleted, false),
        ne(conversationLabels.id, labelId),
        sql`lower(${conversationLabels.name}) = lower(${normalized.name})`,
      ),
    )
    .limit(1);

  if (duplicate) {
    return { error: "A label with this name already exists." };
  }

  const [row] = await db
    .update(conversationLabels)
    .set({
      name: normalized.name,
      color: normalized.color,
      aiHint: normalized.aiHint,
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedAt: new Date(),
      updatedBy: ctx.selfId,
      // A person editing an AI-created label has reviewed it. Labels made by a
      // person are left untouched (they are not subject to review).
      reviewedAt: sql`case when ${conversationLabels.createdByAi} then coalesce(${conversationLabels.reviewedAt}, now()) else ${conversationLabels.reviewedAt} end`,
      reviewedBy: sql`case when ${conversationLabels.createdByAi} then coalesce(${conversationLabels.reviewedBy}, ${ctx.selfId}::uuid) else ${conversationLabels.reviewedBy} end`,
      metadata: await auditMetadataPatch(conversationLabels.metadata, "updated"),
    })
    .where(
      and(
        eq(conversationLabels.id, labelId),
        eq(conversationLabels.teamId, ctx.teamId),
        eq(conversationLabels.isDeleted, false),
      ),
    )
    .returning();

  if (!row) {
    return { error: "Label not found." };
  }

  revalidatePath(LABELS_PATH);
  return { success: "Label updated.", label: toLabel(row) };
}

/**
 * Mark an AI-created label as reviewed. Purely a marker: the label was usable
 * the moment the AI created it and stays usable either way.
 */
export async function approveAiLabel(
  teamId: string,
  labelId: string,
): Promise<LabelMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const [row] = await getDb()
    .update(conversationLabels)
    .set({
      reviewedAt: sql`coalesce(${conversationLabels.reviewedAt}, now())`,
      reviewedBy: sql`coalesce(${conversationLabels.reviewedBy}, ${ctx.selfId}::uuid)`,
    })
    .where(
      and(
        eq(conversationLabels.id, labelId),
        eq(conversationLabels.teamId, ctx.teamId),
        eq(conversationLabels.isDeleted, false),
        eq(conversationLabels.createdByAi, true),
      ),
    )
    .returning();

  if (!row) {
    return { error: "Label not found." };
  }

  revalidatePath(LABELS_PATH);
  return { success: "Label approved.", label: toLabel(row) };
}

/**
 * Turn AI label creation on or off for a business. Off = the AI only applies
 * the labels that already exist. Server-enforced like every other label
 * mutation: the control in the UI is only an affordance.
 */
export async function setAiLabelCreationEnabled(
  teamId: string,
  enabled: boolean,
): Promise<LabelMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  if (typeof enabled !== "boolean") {
    return { error: "Invalid setting." };
  }

  const [row] = await getDb()
    .update(teams)
    .set({ isAiLabelCreationEnabled: enabled })
    .where(eq(teams.id, ctx.teamId))
    .returning({ id: teams.id });

  if (!row) {
    return { error: "Business not found." };
  }

  revalidatePath(LABELS_PATH);
  return {
    success: enabled
      ? "The AI can now create new labels."
      : "The AI will only use your existing labels.",
  };
}

export async function deleteLabel(
  teamId: string,
  labelId: string,
): Promise<LabelMutationResult> {
  const ctx = await resolveManageContext(teamId);
  if (isManageError(ctx)) return ctx;

  const db = getDb();

  const [row] = await db
    .update(conversationLabels)
    .set({
      isDeleted: true,
      isActive: false,
      updatedAt: new Date(),
      deletedAt: new Date(),
      deletedBy: ctx.selfId,
      metadata: await auditMetadataPatch(conversationLabels.metadata, "deleted"),
    })
    .where(
      and(
        eq(conversationLabels.id, labelId),
        eq(conversationLabels.teamId, ctx.teamId),
        eq(conversationLabels.isDeleted, false),
      ),
    )
    .returning({ id: conversationLabels.id });

  if (!row) {
    return { error: "Label not found." };
  }

  revalidatePath(LABELS_PATH);
  return { success: "Label deleted." };
}

/* ── Applying labels to a conversation (conversation_label_assignments) ───── */

/**
 * The junction table is the source of truth; `conversations.metadata.labels`
 * is a database-trigger mirror of it and is never written here. Removing a
 * label is a soft delete (`removed_at`), so the AI can see it was taken off. Applying or
 * removing a label still counts as touching the conversation (`updatedAt`), as
 * it did when the array was written directly.
 */
async function conversationBelongsToTeam(
  teamId: string,
  conversationId: string,
): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function applyLabelToConversation(
  teamId: string,
  conversationId: string,
  labelId: string,
): Promise<LabelMutationResult> {
  const ctx = await resolveManageContext(teamId, false);
  if (isManageError(ctx)) return ctx;

  const db = getDb();

  // Ensure the label belongs to this team and is usable.
  const [label] = await db
    .select({ id: conversationLabels.id })
    .from(conversationLabels)
    .where(
      and(
        eq(conversationLabels.id, labelId),
        eq(conversationLabels.teamId, ctx.teamId),
        eq(conversationLabels.isDeleted, false),
      ),
    )
    .limit(1);

  if (!label) {
    return { error: "Label not found." };
  }

  if (!(await conversationBelongsToTeam(ctx.teamId, conversationId))) {
    return { error: "Conversation not found." };
  }

  // New row, or a tombstone being revived (a person re-applying a label that
  // was removed). `setWhere` leaves an already-applied row untouched, so
  // `rows` is empty exactly when there was nothing to do.
  const changed = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(conversationLabelAssignments)
      .values({
        conversationId,
        labelId,
        teamId: ctx.teamId,
        appliedByAi: false,
        appliedBy: ctx.selfId,
      })
      .onConflictDoUpdate({
        target: [
          conversationLabelAssignments.conversationId,
          conversationLabelAssignments.labelId,
        ],
        set: {
          removedAt: null,
          removedBy: null,
          appliedByAi: false,
          appliedBy: ctx.selfId,
        },
        setWhere: isNotNull(conversationLabelAssignments.removedAt),
      })
      .returning({ id: conversationLabelAssignments.id });

    if (rows.length > 0) {
      await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.teamId, ctx.teamId),
          ),
        );
    }
    return rows.length > 0;
  });

  return changed
    ? { success: "Labels updated." }
    : { success: "Label already applied." };
}

export async function removeLabelFromConversation(
  teamId: string,
  conversationId: string,
  labelId: string,
): Promise<LabelMutationResult> {
  const ctx = await resolveManageContext(teamId, false);
  if (isManageError(ctx)) return ctx;

  if (!(await conversationBelongsToTeam(ctx.teamId, conversationId))) {
    return { error: "Conversation not found." };
  }

  // Soft remove: the row stays as a tombstone so the AI does not put the label
  // straight back (see conversation_label_assignments.removed_at).
  await getDb().transaction(async (tx) => {
    const rows = await tx
      .update(conversationLabelAssignments)
      .set({ removedAt: new Date(), removedBy: ctx.selfId })
      .where(
        and(
          eq(conversationLabelAssignments.conversationId, conversationId),
          eq(conversationLabelAssignments.labelId, labelId),
          eq(conversationLabelAssignments.teamId, ctx.teamId),
          isNull(conversationLabelAssignments.removedAt),
        ),
      )
      .returning({ id: conversationLabelAssignments.id });

    if (rows.length > 0) {
      await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.teamId, ctx.teamId),
          ),
        );
    }
  });

  return { success: "Labels updated." };
}

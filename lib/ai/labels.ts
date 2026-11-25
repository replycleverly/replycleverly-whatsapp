import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  conversationLabelAssignments,
  conversationLabels,
  conversations,
} from "@/lib/db/schema";

/**
 * AI runtime label helper.
 *
 * The autonomous AI runtime can auto-apply labels to an incoming conversation
 * based on each label's `aiHint`. Unlike the user-facing server actions in
 * `lib/labels/actions.ts`, this path is NOT tied to a logged-in user session —
 * it is team-scoped only so the runtime can call it while processing a chat.
 *
 * Applied labels are rows in `conversation_label_assignments` (flagged
 * `applied_by_ai`), the same table the manual UI writes, so AI- and
 * human-applied labels render identically in the conversation UI.
 * `conversations.metadata.labels` is a trigger-maintained mirror of that table
 * and is never written here.
 *
 * The live AI labelling path is the chat worker (utils/ai-labelling-runner.ts);
 * this helper is its dashboard-side counterpart.
 */

export type AiLabelCandidate = {
  id: string;
  name: string;
  aiHint: string | null;
};

/**
 * The active labels (with their AI hints) the runtime can choose from for a
 * team. The runtime decides which to apply using `aiHint` — this helper only
 * supplies the candidates and the persistence path.
 */
export async function getAiLabelCandidates(
  teamId: string,
): Promise<AiLabelCandidate[]> {
  if (!isDbConfigured()) return [];
  const db = getDb();

  const rows = await db
    .select({
      id: conversationLabels.id,
      name: conversationLabels.name,
      aiHint: conversationLabels.aiHint,
    })
    .from(conversationLabels)
    .where(
      and(
        eq(conversationLabels.teamId, teamId),
        eq(conversationLabels.isDeleted, false),
        eq(conversationLabels.isActive, true),
      ),
    );

  return rows;
}

export type AiSetLabelsResult =
  | { ok: true; labelIds: string[] }
  | { ok: false; error: string };

/**
 * Auto-apply labels to a conversation from the AI runtime. Only ids that belong
 * to the team and are active/non-deleted are kept. Labels already applied are
 * left as they are, and a label a person REMOVED stays removed (the conflict
 * does nothing, so the tombstone wins). Returns every label now applied.
 */
export async function aiApplyLabelsToConversation(
  teamId: string,
  conversationId: string,
  labelIds: string[],
): Promise<AiSetLabelsResult> {
  if (!isDbConfigured()) {
    return { ok: false, error: "Database is not configured." };
  }

  const requested = [
    ...new Set(labelIds.filter((id): id is string => typeof id === "string")),
  ];
  if (requested.length === 0) {
    return { ok: false, error: "No labels provided." };
  }

  const db = getDb();

  // Only keep label ids that belong to this team and are usable.
  const validRows = await db
    .select({ id: conversationLabels.id })
    .from(conversationLabels)
    .where(
      and(
        eq(conversationLabels.teamId, teamId),
        eq(conversationLabels.isDeleted, false),
        eq(conversationLabels.isActive, true),
        inArray(conversationLabels.id, requested),
      ),
    );

  const validIds = new Set(validRows.map((row) => row.id));
  const toApply = requested.filter((id) => validIds.has(id));
  if (toApply.length === 0) {
    return { ok: false, error: "No matching labels for this team." };
  }

  const [conversationRow] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamId),
      ),
    )
    .limit(1);

  if (!conversationRow) {
    return { ok: false, error: "Conversation not found." };
  }

  await db
    .insert(conversationLabelAssignments)
    .values(
      toApply.map((labelId) => ({
        conversationId,
        labelId,
        teamId,
        appliedByAi: true,
      })),
    )
    .onConflictDoNothing({
      target: [
        conversationLabelAssignments.conversationId,
        conversationLabelAssignments.labelId,
      ],
    });

  const current = await db
    .select({ labelId: conversationLabelAssignments.labelId })
    .from(conversationLabelAssignments)
    .where(
      and(
        eq(conversationLabelAssignments.conversationId, conversationId),
        isNull(conversationLabelAssignments.removedAt),
      ),
    );

  return { ok: true, labelIds: current.map((row) => row.labelId) };
}

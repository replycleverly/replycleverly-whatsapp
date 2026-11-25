import "server-only";

import { getDb, isDbConfigured } from "@/lib/db";
import { auditEvents } from "@/lib/db/schema";

/**
 * Append a single audit event. Best-effort: any failure is swallowed so audit
 * logging can never break the action it is recording. Call this AFTER the action
 * it describes has succeeded.
 */
export async function logAudit(input: {
  teamId: string;
  orgId?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  /** Machine key, e.g. "kb.link.added". */
  action: string;
  /** Human label shown in the feed, e.g. "Knowledge link added". */
  label: string;
  /** Category column, e.g. "Knowledge", "AI Agent", "Members". */
  category: string;
  detail?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!isDbConfigured() || !input.teamId) return;
  try {
    const db = getDb();
    await db.insert(auditEvents).values({
      teamId: input.teamId,
      orgId: input.orgId ?? null,
      actorId: input.actorId ?? null,
      actorName: input.actorName ?? null,
      action: input.action,
      label: input.label,
      category: input.category,
      detail: input.detail ?? null,
      metadata: input.metadata ?? {},
    });
  } catch {
    /* never throw from audit logging */
  }
}

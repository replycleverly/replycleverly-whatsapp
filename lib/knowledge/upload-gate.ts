import "server-only";

import { eq } from "drizzle-orm";

import { getAppConfigFlag, APP_CONFIG_KEYS } from "@/lib/app-config";
import { getDb, isDbConfigured } from "@/lib/db";
import { teams } from "@/lib/db/schema";

import type { KnowledgeUploadGate } from "./types";

export type { KnowledgeUploadGate };

/**
 * THE rule for whether a business may add knowledge base material. Two switches,
 * both of which must be on:
 *
 *   • `teams.is_kb_upload_enabled` — this business specifically.
 *   • app_config `knowledge.upload_enabled` — the platform, all businesses.
 *
 * It gates ADDING and RE-INGESTING only. Editing an item's text, activating or
 * deactivating one, and deleting one all stay available while the gate is shut,
 * and retrieval is completely untouched — a business with uploads switched off
 * keeps answering customers from everything it has already indexed. That is the
 * whole point of having this instead of suspending the account.
 *
 * ENFORCEMENT LIVES HERE, NOT IN THE UI. Every server action that writes a new
 * knowledge_document_chunks row calls this after its team-scope check (see
 * resolveScope in lib/knowledge/mutations.ts, which threads it through the
 * `ingest` option); the disabled controls and the banner in the KB panel are the
 * affordance that explains the refusal, never the refusal itself.
 */

/**
 * Shown when the business's own switch is off. Deliberately names no
 * infrastructure and no vendor: from the customer's side this is simply a
 * setting on their account, and the person who can change it is their
 * administrator.
 */
const TEAM_DISABLED_REASON =
  "Adding new knowledge is turned off for this business. Ask your account administrator to turn it back on.";

/**
 * Shown when the platform-wide switch is off. Says "temporarily" because that is
 * what this switch is for — it is flipped during an incident and flipped back —
 * and reassures the customer that their AI is still answering, which is the
 * question they would otherwise open a ticket to ask.
 */
const PLATFORM_DISABLED_REASON =
  "Adding new knowledge is temporarily unavailable while we carry out maintenance. Your existing knowledge is still answering customers.";

/**
 * @param teamId a team id ALREADY validated for the caller's scope
 *   (validateRequestedTeamId). This function answers "may this business add
 *   knowledge", never "may this user act on this business".
 */
export async function checkKnowledgeUploadGate(
  teamId: string,
): Promise<KnowledgeUploadGate> {
  // The business's own switch is checked FIRST because its message is the more
  // actionable one. If both are off, "your administrator turned this off" tells
  // the customer something that stays true after the maintenance ends, whereas
  // "back shortly" would be a promise this business's settings won't keep.
  if (isDbConfigured()) {
    try {
      const db = getDb();
      const [team] = await db
        .select({ enabled: teams.isKbUploadEnabled })
        .from(teams)
        .where(eq(teams.id, teamId))
        .limit(1);

      if (team && !team.enabled) {
        return { allowed: false, reason: TEAM_DISABLED_REASON };
      }
      // No row: the caller already validated this team id, so this means the
      // read raced a deletion. Fall through — the scope check is the authority
      // on whether the team exists, not this gate.
    } catch (error) {
      // Fail OPEN, like every other advisory check on this path (see
      // checkStorageQuotaForTeam): a database hiccup must not become a refusal
      // for a business whose uploads were working a second earlier.
      console.error(
        `[knowledge-upload-gate] team flag read failed for teamId=${teamId}`,
        error,
      );
    }
  }

  // getAppConfigFlag has its own fail-open + missing-row-means-default handling,
  // so this needs no try/catch of its own.
  const platformEnabled = await getAppConfigFlag(
    APP_CONFIG_KEYS.KNOWLEDGE_UPLOAD_ENABLED,
  );
  if (!platformEnabled) {
    return { allowed: false, reason: PLATFORM_DISABLED_REASON };
  }

  return { allowed: true };
}

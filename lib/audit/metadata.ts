import "server-only";

import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { getClientInfo, type ClientInfo } from "@/lib/request/client-info";

/**
 * Per-operation request audit info stored on a row's `metadata` jsonb column
 * ({ created/updated/deleted: { ipAddress, userAgent, location } }). Works for
 * any table involved in a customer action; this data will later feed the
 * Cloudflare R2 audit table.
 */
export type AuditOperation = "created" | "updated" | "deleted" | "revoked";

export type AuditMetadata = Partial<Record<AuditOperation, ClientInfo>>;

/**
 * Metadata value for a fresh row — pass as the `metadata` field of an insert:
 *   metadata: await auditMetadataForInsert()
 */
export async function auditMetadataForInsert(
  operation: AuditOperation = "created",
): Promise<AuditMetadata> {
  return { [operation]: await getClientInfo() };
}

/**
 * jsonb merge expression for updates/soft-deletes — records the in-flight
 * request's client info under `operation` while preserving the other
 * operations' entries. Pass the table's metadata column:
 *   metadata: await auditMetadataPatch(conversationLabels.metadata, "updated")
 */
export async function auditMetadataPatch(
  metadataColumn: AnyPgColumn,
  operation: AuditOperation,
): Promise<SQL> {
  const patch: AuditMetadata = { [operation]: await getClientInfo() };
  return sql`coalesce(${metadataColumn}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`;
}

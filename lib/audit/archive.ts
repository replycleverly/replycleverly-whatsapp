import "server-only";

import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { asc, inArray, lt } from "drizzle-orm";
import { parquetWriteBuffer } from "hyparquet-writer";

import { getDb, isDbConfigured } from "@/lib/db";
import { auditEvents, type AuditEventRow } from "@/lib/db/schema";

/**
 * Cold-tier archival of the audit trail. Audit events are captured in Postgres
 * (`audit_events`, the hot store the Enterprise Audit Log page reads); this
 * module moves rows OLDER THAN a cutoff into Cloudflare R2 as Apache Parquet
 * and prunes them from Postgres — keeping the hot table small while retaining
 * the full history cheaply and queryably (DuckDB / R2 SQL) for the long term.
 *
 * Layout: `audit-log/<team_id>/<YYYY>/<MM>/<YYYY-MM-DD>_<firstId>.parquet`.
 * Partitioning by team + day keeps files small and query-prunable; the
 * `<firstId>` suffix makes each batch's file unique, so re-runs never clobber
 * an existing object.
 *
 * Ordering (upload BEFORE delete) guarantees no data loss: if the delete fails
 * after a successful upload, the rows stay in Postgres and are re-exported on
 * the next run under a new key — at worst a duplicate object (dedupe by `id`
 * at query time), never a gap.
 *
 * PRIVACY: the archive lives in its OWN bucket (R2_AUDIT_BUCKET_NAME) that must
 * have no custom domain and no r2.dev subdomain. It is never written to the
 * general uploads bucket (R2_BUCKET_NAME) — that one is served publicly for
 * logos, widget assets and images, and a public domain exposes the WHOLE bucket,
 * not one prefix. There is deliberately no default: an unset or wrong bucket
 * stops the archive (rows stay safely in Postgres) rather than writing audit
 * data somewhere readable.
 */

/** The columns we archive, in a stable order. */
const COLUMNS = [
  "id",
  "team_id",
  "org_id",
  "actor_id",
  "actor_name",
  "action",
  "label",
  "category",
  "detail",
  "metadata",
  "created_at",
] as const;

export type AuditArchiveResult = {
  ok: boolean;
  /** Rows archived this call. */
  archived: number;
  /** Parquet objects written this call. */
  files: number;
  /** False when more rows remain (a full batch was returned). */
  done: boolean;
  error?: string;
};

let cachedClient: S3Client | null = null;

function r2Client(): { client: S3Client; bucket: string } {
  // Same fallback as lib/storage/r2.ts so an environment that only carries
  // CLOUDFLARE_ACCOUNT_ID still archives.
  const accountId =
    process.env.CF_ACCOUNT_ID?.trim() ||
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY?.trim();
  const secretAccessKey = process.env.R2_ACCESS_KEY_SECRET?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "R2 not configured (CF_ACCOUNT_ID or CLOUDFLARE_ACCOUNT_ID / R2_ACCESS_KEY / R2_ACCESS_KEY_SECRET).",
    );
  }
  const bucket = process.env.R2_AUDIT_BUCKET_NAME?.trim();
  if (!bucket) {
    throw new Error(
      "R2_AUDIT_BUCKET_NAME is not set — the audit archive needs its own private bucket.",
    );
  }
  if (bucket === process.env.R2_BUCKET_NAME?.trim()) {
    throw new Error(
      "R2_AUDIT_BUCKET_NAME must not be the general uploads bucket (R2_BUCKET_NAME): that bucket is public.",
    );
  }
  if (!cachedClient) {
    cachedClient = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }
  return { client: cachedClient, bucket };
}

/** Serialize one audit row into the flat, all-string record we archive. */
function toRecord(row: AuditEventRow): Record<string, string | null> {
  return {
    id: row.id,
    team_id: row.teamId,
    org_id: row.orgId ?? null,
    actor_id: row.actorId ?? null,
    actor_name: row.actorName ?? null,
    action: row.action,
    label: row.label,
    category: row.category,
    detail: row.detail ?? null,
    metadata: row.metadata ? JSON.stringify(row.metadata) : null,
    created_at: row.createdAt.toISOString(),
  };
}

/** Build a Parquet buffer (all columns as nullable STRING) from records. */
function buildParquet(records: Record<string, string | null>[]): Uint8Array {
  const columnData = COLUMNS.map((name) => ({
    name,
    data: records.map((r) => r[name]),
    type: "STRING" as const,
  }));
  return new Uint8Array(parquetWriteBuffer({ columnData }));
}

/** Partition key for a row: team_id + UTC calendar day. */
function partitionOf(row: AuditEventRow): {
  key: string;
  teamId: string;
  y: string;
  m: string;
  day: string;
} {
  const d = row.createdAt;
  const y = String(d.getUTCFullYear());
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const day = `${y}-${m}-${dd}`;
  return { key: `${row.teamId}|${day}`, teamId: row.teamId, y, m, day };
}

/**
 * Archive one batch of audit events older than `olderThanDays` to R2, then
 * delete the exported rows. Returns `done: false` while a full batch is
 * returned so a caller (the cron worker) can loop until drained.
 */
export async function archiveAuditLogs(opts: {
  olderThanDays?: number;
  /** Max rows to process this call. */
  limit?: number;
} = {}): Promise<AuditArchiveResult> {
  const olderThanDays = opts.olderThanDays ?? 30;
  const limit = Math.min(Math.max(opts.limit ?? 10_000, 1), 50_000);

  if (!isDbConfigured()) {
    return { ok: false, archived: 0, files: 0, done: true, error: "no database" };
  }

  // Resolve the destination first: a misconfigured bucket must fail every run
  // loudly, not only on the days there happen to be rows to archive.
  const { client, bucket } = r2Client();

  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
  const db = getDb();

  const rows = await db
    .select()
    .from(auditEvents)
    .where(lt(auditEvents.createdAt, cutoff))
    .orderBy(asc(auditEvents.createdAt))
    .limit(limit);

  if (rows.length === 0) {
    return { ok: true, archived: 0, files: 0, done: true };
  }

  // Group the batch by (team, day).
  const groups = new Map<string, AuditEventRow[]>();
  for (const row of rows) {
    const { key } = partitionOf(row);
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }

  // Upload every partition file first; only delete once all uploads succeeded.
  for (const groupRows of groups.values()) {
    const { teamId, y, m, day } = partitionOf(groupRows[0]!);
    const firstId = groupRows[0]!.id;
    const objectKey = `audit-log/${teamId}/${y}/${m}/${day}_${firstId}.parquet`;
    const body = buildParquet(groupRows.map(toRecord));
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        Body: body,
        ContentType: "application/vnd.apache.parquet",
        ContentLength: body.byteLength,
      }),
    );
  }

  // All partitions are safely in R2 — prune the exported rows from Postgres.
  const ids = rows.map((r) => r.id);
  await db.delete(auditEvents).where(inArray(auditEvents.id, ids));

  return {
    ok: true,
    archived: rows.length,
    files: groups.size,
    done: rows.length < limit,
  };
}

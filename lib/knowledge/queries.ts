import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { knowledgeDocuments } from "@/lib/db/schema";
import { resolveStoredImageUrl } from "@/lib/storage/r2";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { readStoredExtraction } from "./image-content";

import type {
  KnowledgeApprovalStatus,
  KnowledgeUploadedContent,
  KnowledgeCtaDisplayData,
  KnowledgeDocTag,
  KnowledgeFileMeta,
  KnowledgeJobStatus,
  KnowledgeListResult,
  KnowledgeOffer,
  KnowledgeOffersPageParams,
  KnowledgePageParams,
  KnowledgePageResult,
  KnowledgeRow,
} from "./types";

/** Columns selected for every KnowledgeRow projection. */
const KNOWLEDGE_ROW_COLUMNS = {
  id: knowledgeDocuments.id,
  docTag: knowledgeDocuments.docTag,
  jobStatus: knowledgeDocuments.jobStatus,
  approvalStatus: knowledgeDocuments.approvalStatus,
  uploadedContent: knowledgeDocuments.uploadedContent,
  content: knowledgeDocuments.content,
  filePath: knowledgeDocuments.filePath,
  fileMeta: knowledgeDocuments.fileMeta,
  imageUrl: knowledgeDocuments.imageUrl,
  ctaUrl: knowledgeDocuments.ctaUrl,
  displayData: knowledgeDocuments.displayData,
  offer: knowledgeDocuments.offer,
  startDate: knowledgeDocuments.startDate,
  endDate: knowledgeDocuments.endDate,
  isActive: knowledgeDocuments.isActive,
  isAdminApproved: knowledgeDocuments.isAdminApproved,
  errorDetails: knowledgeDocuments.errorDetails,
  createdAt: knowledgeDocuments.createdAt,
  updatedAt: knowledgeDocuments.updatedAt,
  lastIndexedAt: knowledgeDocuments.lastIndexedAt,
  fileRefId: knowledgeDocuments.fileRefId,
  chunkIndex: knowledgeDocuments.chunkIndex,
  extractedContentType: knowledgeDocuments.extractedContentType,
  // Carries an IMAGE row's vision extraction — the image side panel shows and
  // edits it. Small on every doc tag (a capped description, or the embedding
  // model record on files), so it rides along on the shared projection.
  summaryAiMetadata: knowledgeDocuments.summaryAiMetadata,
} as const;

/**
 * The team's existing `extracted_content_type` vocabulary — what the AI has
 * classified this team's knowledge into so far. Drives the reassign dropdown in
 * the chunks panel so editors pick an established label instead of inventing a
 * near-duplicate ("opening_hours" vs "working_hours"), which would split
 * retrieval across two buckets.
 *
 * Deliberately broader than the widget's own DISTINCT query
 * (workers/rc-widget-websocket/utils/knowledge-content-types.ts, which also
 * requires is_active + APPROVED): a label sitting on a disabled chunk is still
 * part of the team's vocabulary and should be reusable.
 */
export async function getTeamContentTypes(
  teamId: string,
): Promise<{ items: string[] } | { error: string; denied?: boolean }> {
  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return { error: teamScope.error, denied: true };

  const db = getDb();
  const rows = await db
    .selectDistinct({ contentType: knowledgeDocuments.extractedContentType })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.teamId, teamId),
        eq(knowledgeDocuments.isDeleted, false),
        isNotNull(knowledgeDocuments.extractedContentType),
      ),
    );

  const items = rows
    .map((row) => (row.contentType ?? "").trim())
    .filter((value) => value.length > 0)
    .sort((a, b) => a.localeCompare(b));

  return { items: Array.from(new Set(items)) };
}

/** Clamp caller-supplied pagination into safe bounds. */
function clampPage(params: KnowledgePageParams): {
  page: number;
  pageSize: number;
  search: string;
} {
  const pageSize = Math.min(Math.max(params.pageSize ?? 20, 1), 100);
  const page = Math.max(params.page ?? 1, 1);
  const search = (params.search ?? "").trim();
  return { page, pageSize, search };
}

/**
 * Pull the indexer-written failure reason from `errorDetails` (jsonb). The
 * Cloud Run extraction service writes it as `{ error: string }`; older/other
 * writers used `{ message: string }` — accept either. Read-only, surfaced in
 * the KB UI's Failed popover.
 */
function asErrorMessage(value: unknown): string | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const reason = record.error ?? record.message;
    if (typeof reason === "string" && reason.length > 0) return reason;
  }
  return null;
}

function asContentJson(
  value: unknown,
  errorDetails?: unknown,
): KnowledgeUploadedContent | null {
  // The indexer writes the failure reason to both uploadedContent.error and
  // errorDetails.message; prefer the former, fall back to the latter.
  const fallbackError = asErrorMessage(errorDetails);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return {
      title: typeof record.title === "string" ? record.title : "",
      desc: typeof record.desc === "string" ? record.desc : null,
      error:
        typeof record.error === "string" ? record.error : fallbackError,
    };
  }
  // No uploadedContent but a failure reason exists → still surface it.
  if (fallbackError) {
    return { title: "", desc: null, error: fallbackError };
  }
  return null;
}

function asFileMeta(value: unknown): KnowledgeFileMeta | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return {
      name: typeof record.name === "string" ? record.name : undefined,
      size: typeof record.size === "number" ? record.size : undefined,
      mime: typeof record.mime === "string" ? record.mime : undefined,
    };
  }
  return null;
}

function asDisplayData(value: unknown): KnowledgeCtaDisplayData | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return {
      label: typeof record.label === "string" ? record.label : undefined,
      contextHint:
        typeof record.contextHint === "string"
          ? record.contextHint
          : undefined,
    };
  }
  return null;
}

function asOffer(value: unknown): KnowledgeOffer | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const type =
      record.type === "offer" || record.type === "upsell"
        ? record.type
        : null;
    return {
      price: typeof record.price === "string" ? record.price : null,
      currency: typeof record.currency === "string" ? record.currency : null,
      ctaLabel: typeof record.ctaLabel === "string" ? record.ctaLabel : null,
      ctaUrl: typeof record.ctaUrl === "string" ? record.ctaUrl : null,
      terms: typeof record.terms === "string" ? record.terms : null,
      heading: typeof record.heading === "string" ? record.heading : null,
      subheading:
        typeof record.subheading === "string" ? record.subheading : null,
      type,
    };
  }
  return null;
}

function mapRow(row: {
  id: string;
  docTag: KnowledgeDocTag;
  jobStatus: KnowledgeJobStatus;
  approvalStatus: KnowledgeApprovalStatus;
  uploadedContent: unknown;
  content: string | null;
  filePath: string | null;
  fileMeta: unknown;
  imageUrl: string | null;
  ctaUrl: string | null;
  displayData: unknown;
  offer: unknown;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean | null;
  isAdminApproved: boolean | null;
  errorDetails: unknown;
  createdAt: Date;
  updatedAt: Date | null;
  lastIndexedAt: Date | null;
  fileRefId: string | null;
  chunkIndex: number | null;
  extractedContentType: string | null;
  summaryAiMetadata: unknown;
}): KnowledgeRow {
  return {
    id: row.id,
    docTag: row.docTag,
    jobStatus: row.jobStatus,
    approvalStatus: row.approvalStatus,
    uploadedContent: asContentJson(row.uploadedContent, row.errorDetails),
    content: row.content,
    filePath: row.filePath,
    fileMeta: asFileMeta(row.fileMeta),
    // Stored as an R2 object key for our uploads (host added here); external
    // file-embedded URLs pass through unchanged. updatedAt busts the CDN cache
    // after a same-key image replace.
    imageUrl: resolveStoredImageUrl(row.imageUrl, row.updatedAt),
    // The un-resolved reference (object key / external URL) for round-tripping.
    imageKey: row.imageUrl,
    ctaUrl: row.ctaUrl,
    displayData: asDisplayData(row.displayData),
    offer: asOffer(row.offer),
    startDate: row.startDate,
    endDate: row.endDate,
    isActive: row.isActive ?? true,
    isAdminApproved: row.isAdminApproved ?? true,
    createdAt: row.createdAt.toISOString(),
    lastIndexedAt: row.lastIndexedAt?.toISOString() ?? null,
    fileRefId: row.fileRefId,
    chunkIndex: row.chunkIndex,
    extractedContentType: row.extractedContentType,
    // Null for anything that is not a vision extraction (a file row's
    // embedding metadata reads as "none", same as an unread image).
    extractedText: readStoredExtraction(row.summaryAiMetadata),
  };
}

/**
 * Loads active (non-deleted) knowledge rows for a team, optionally filtered by
 * one or more docTags. Scoped to the active team via validateRequestedTeamId.
 */
export async function getTeamKnowledgeRows(
  teamId: string,
  docTags?: KnowledgeDocTag[],
): Promise<KnowledgeListResult> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { error: teamScope.error, denied: true };
  }

  const db = getDb();

  const conditions = [
    eq(knowledgeDocuments.teamId, teamId),
    eq(knowledgeDocuments.isDeleted, false),
    // Only SOURCE/primary rows — never the pipeline-generated FILE chunk rows
    // (file_ref_id set), which otherwise leak in as blank "File" cards and
    // inflate the doc counts. Chunks are surfaced via getKnowledgeChunksPage.
    isNull(knowledgeDocuments.fileRefId),
  ];

  if (docTags && docTags.length > 0) {
    conditions.push(inArray(knowledgeDocuments.docTag, docTags));
  }

  const rows = await db
    .select(KNOWLEDGE_ROW_COLUMNS)
    .from(knowledgeDocuments)
    .where(and(...conditions))
    .orderBy(desc(knowledgeDocuments.createdAt))
    .limit(500);

  return { rows: rows.map(mapRow) };
}

/**
 * Paginated + searchable list of uploaded FILE **source** rows (the file cards).
 * Excludes extraction chunk rows. Search matches the display title and the
 * original filename. Mirrors getTicketsPage's offset/limit + count shape.
 */
export async function getKnowledgeFilesPage(
  teamId: string,
  params: KnowledgePageParams = {},
): Promise<KnowledgePageResult> {
  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return { error: teamScope.error, denied: true };

  const { page, pageSize, search } = clampPage(params);
  const db = getDb();

  const where = and(
    eq(knowledgeDocuments.teamId, teamId),
    eq(knowledgeDocuments.isDeleted, false),
    eq(knowledgeDocuments.docTag, "FILE"),
    isNull(knowledgeDocuments.fileRefId),
    search
      ? or(
          sql`${knowledgeDocuments.uploadedContent}->>'title' ilike ${`%${search}%`}`,
          sql`${knowledgeDocuments.fileMeta}->>'name' ilike ${`%${search}%`}`,
        )
      : undefined,
  );

  const [rows, totals] = await Promise.all([
    db
      .select(KNOWLEDGE_ROW_COLUMNS)
      .from(knowledgeDocuments)
      .where(where)
      .orderBy(desc(knowledgeDocuments.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(knowledgeDocuments)
      .where(where),
  ]);

  return {
    items: rows.map(mapRow),
    totalCount: totals[0]?.count ?? 0,
    page,
    pageSize,
  };
}

/**
 * Paginated + searchable list of IMAGE items (the image cards). Search matches
 * the item's display name (`uploaded_content.title`) and its combined `content`
 * line (name + description + price). Mirrors getKnowledgeFilesPage.
 */
export async function getKnowledgeImagesPage(
  teamId: string,
  params: KnowledgePageParams = {},
): Promise<KnowledgePageResult> {
  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return { error: teamScope.error, denied: true };

  const { page, pageSize, search } = clampPage(params);
  const db = getDb();

  const where = and(
    eq(knowledgeDocuments.teamId, teamId),
    eq(knowledgeDocuments.isDeleted, false),
    eq(knowledgeDocuments.docTag, "IMAGE"),
    isNull(knowledgeDocuments.fileRefId),
    search
      ? or(
          sql`${knowledgeDocuments.uploadedContent}->>'title' ilike ${`%${search}%`}`,
          ilike(knowledgeDocuments.content, `%${search}%`),
        )
      : undefined,
  );

  const [rows, totals] = await Promise.all([
    db
      .select(KNOWLEDGE_ROW_COLUMNS)
      .from(knowledgeDocuments)
      .where(where)
      .orderBy(desc(knowledgeDocuments.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(knowledgeDocuments)
      .where(where),
  ]);

  return {
    items: rows.map(mapRow),
    totalCount: totals[0]?.count ?? 0,
    page,
    pageSize,
  };
}

/**
 * Paginated + searchable list of offers/upsells for one sub-tab. `type` selects
 * the docTag (offer → PROMO, upsell → UPSELL). Search matches the title/content;
 * the optional dateFrom/dateTo filter by schedule-window overlap (an offer shows
 * when its [start_date, end_date] intersects the range; NULL bounds = unbounded).
 * Ordered newest-first. Mirrors {@link getKnowledgeImagesPage}.
 */
export async function getKnowledgeOffersPage(
  teamId: string,
  params: KnowledgeOffersPageParams,
): Promise<KnowledgePageResult> {
  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return { error: teamScope.error, denied: true };

  const { page, pageSize, search } = clampPage(params);
  const db = getDb();

  const docTag: KnowledgeDocTag = params.type === "upsell" ? "UPSELL" : "PROMO";
  const dateFrom = params.dateFrom?.trim() || null;
  const dateTo = params.dateTo?.trim() || null;

  const where = and(
    eq(knowledgeDocuments.teamId, teamId),
    eq(knowledgeDocuments.isDeleted, false),
    eq(knowledgeDocuments.docTag, docTag),
    search
      ? or(
          sql`${knowledgeDocuments.uploadedContent}->>'title' ilike ${`%${search}%`}`,
          ilike(knowledgeDocuments.content, `%${search}%`),
        )
      : undefined,
    // Window-overlap: keep rows whose active window intersects [dateFrom, dateTo].
    dateFrom
      ? or(
          isNull(knowledgeDocuments.endDate),
          gte(knowledgeDocuments.endDate, dateFrom),
        )
      : undefined,
    dateTo
      ? or(
          isNull(knowledgeDocuments.startDate),
          lte(knowledgeDocuments.startDate, dateTo),
        )
      : undefined,
  );

  const [rows, totals] = await Promise.all([
    db
      .select(KNOWLEDGE_ROW_COLUMNS)
      .from(knowledgeDocuments)
      .where(where)
      .orderBy(desc(knowledgeDocuments.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(knowledgeDocuments)
      .where(where),
  ]);

  return {
    items: rows.map(mapRow),
    totalCount: totals[0]?.count ?? 0,
    page,
    pageSize,
  };
}

/**
 * Paginated + searchable list of the extracted CHUNK rows for one source file
 * (file_ref_id = sourceRowId). Search matches the chunk text; ordered by
 * chunk_index so chunks read in document order.
 */
export async function getKnowledgeChunksPage(
  teamId: string,
  fileRefId: string,
  params: KnowledgePageParams = {},
): Promise<KnowledgePageResult> {
  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) return { error: teamScope.error, denied: true };

  const { page, pageSize, search } = clampPage(params);
  const db = getDb();

  const where = and(
    eq(knowledgeDocuments.teamId, teamId),
    eq(knowledgeDocuments.isDeleted, false),
    eq(knowledgeDocuments.fileRefId, fileRefId),
    search ? ilike(knowledgeDocuments.content, `%${search}%`) : undefined,
  );

  const [rows, totals] = await Promise.all([
    db
      .select(KNOWLEDGE_ROW_COLUMNS)
      .from(knowledgeDocuments)
      .where(where)
      .orderBy(asc(knowledgeDocuments.chunkIndex))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(knowledgeDocuments)
      .where(where),
  ]);

  return {
    items: rows.map(mapRow),
    totalCount: totals[0]?.count ?? 0,
    page,
    pageSize,
  };
}

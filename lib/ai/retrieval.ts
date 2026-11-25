import "server-only";

import { createHash } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  isNotNull,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { aiAnswerCache, knowledgeDocuments } from "@/lib/db/schema";
import type { KnowledgeContextChunk } from "@/lib/ai-setup/prompt-builder";

function vecLiteral(v: number[]): string {
  return `[${v.join(",")}]`;
}

export function normalizeQuestion(q: string): string {
  return q.toLowerCase().replace(/\s+/g, " ").trim();
}
export function questionHash(teamId: string, q: string): string {
  return createHash("sha256")
    .update(`${teamId}::${normalizeQuestion(q)}`)
    .digest("hex");
}

/**
 * Cache-first lookup. Exact (normalised hash) match first, then a semantic
 * near-match if an embedding is available. Returns the cached answer or null.
 */
export async function lookupCachedAnswer(
  teamId: string,
  question: string,
  queryEmbedding: number[] | null,
): Promise<{ answer: string; cacheId: string } | null> {
  if (!isDbConfigured()) return null;
  const db = getDb();

  // 1) exact match
  const hash = questionHash(teamId, question);
  const [exact] = await db
    .select({ id: aiAnswerCache.id, answer: aiAnswerCache.answerText })
    .from(aiAnswerCache)
    .where(
      and(
        eq(aiAnswerCache.teamId, teamId),
        eq(aiAnswerCache.questionHash, hash),
        eq(aiAnswerCache.isActive, true),
      ),
    )
    .limit(1);
  if (exact) return { answer: exact.answer, cacheId: exact.id };

  // 2) semantic near-match (cosine distance < 0.12 ≈ very close)
  if (queryEmbedding) {
    const lit = vecLiteral(queryEmbedding);
    const rows = await db
      .select({
        id: aiAnswerCache.id,
        answer: aiAnswerCache.answerText,
        dist: sql<number>`${aiAnswerCache.embedding} <=> ${lit}::vector`,
      })
      .from(aiAnswerCache)
      .where(
        and(
          eq(aiAnswerCache.teamId, teamId),
          eq(aiAnswerCache.isActive, true),
          isNotNull(aiAnswerCache.embedding),
        ),
      )
      .orderBy(sql`${aiAnswerCache.embedding} <=> ${lit}::vector`)
      .limit(1);
    const top = rows[0];
    if (top && Number(top.dist) < 0.12) {
      return { answer: top.answer, cacheId: top.id };
    }
  }
  return null;
}

/** Persist an answer to the cache (best-effort; ignored without DB). */
export async function storeCachedAnswer(
  teamId: string,
  question: string,
  answer: string,
  language: string,
  queryEmbedding: number[] | null,
): Promise<void> {
  if (!isDbConfigured()) return;
  const db = getDb();
  const hash = questionHash(teamId, question);
  await db
    .insert(aiAnswerCache)
    .values({
      teamId,
      questionHash: hash,
      questionText: question.slice(0, 2000),
      answerText: answer,
      language,
      embedding: queryEmbedding ?? undefined,
      hitCount: 0,
    })
    .onConflictDoNothing();
}

/** Invalidate a team's answer cache (call after the KB is retrained). */
export async function invalidateAnswerCache(teamId: string): Promise<void> {
  if (!isDbConfigured()) return;
  const db = getDb();
  await db
    .update(aiAnswerCache)
    .set({ isActive: false, updatedAt: new Date() })
    .where(eq(aiAnswerCache.teamId, teamId));
}

/**
 * Retrieve verified KB chunks for a business, filtered by businessId (teamId),
 * ranked keyword-first.
 *
 * NOTE — keyword-only by design (no semantic leg): knowledge_document_chunks.embedding
 * is now bge-m3 vector(1024), produced only by the Cloudflare Workers AI embedder
 * (rc-knowledge-embedder ingest, rc-widget-websocket queries). The dashboard has
 * NO Workers AI binding, so it cannot embed a query into that space — a Gemini
 * 768-dim vector compared against the 1024-dim column throws "different vector
 * dimensions". So the dashboard path retrieves by keyword against `content`.
 * `queryEmbedding` is accepted (and echoed back) for caller compatibility but is
 * NOT used for vector search here. If the dashboard ever gains a Workers AI
 * binding, restore the bge-m3 semantic leg — do NOT wire Gemini's embedText into it.
 */
export async function retrieveKnowledge(
  teamId: string,
  question: string,
  opts: {
    topK?: number;
    /** Accepted for caller compatibility; unused (see note above). */
    queryEmbedding?: number[] | null;
    /** Restrict to APPROVED chunks (mirrors the live widget/channel path). */
    requireApproved?: boolean;
  } = {},
): Promise<{ chunks: KnowledgeContextChunk[]; queryEmbedding: number[] | null }> {
  if (!isDbConfigured()) return { chunks: [], queryEmbedding: null };
  const db = getDb();
  const topK = opts.topK ?? 6;
  const queryEmbedding = opts.queryEmbedding ?? null;

  const base = and(
    eq(knowledgeDocuments.teamId, teamId),
    eq(knowledgeDocuments.isActive, true),
    eq(knowledgeDocuments.isDeleted, false),
    // Platform switch — NOT behind `requireApproved`. The dashboard test view is
    // allowed to see a team's unapproved drafts, but never an item the platform
    // has taken off the air.
    eq(knowledgeDocuments.isAdminApproved, true),
    // Live channels only surface APPROVED chunks; opt-in so the dashboard test
    // view can match them (drizzle `and` ignores the undefined otherwise).
    opts.requireApproved
      ? eq(knowledgeDocuments.approvalStatus, "APPROVED")
      : undefined,
    // Offers/upsells (PROMO/UPSELL) are delivered via the dedicated OFFERS block
    // and CTA buttons (CTA_LINK rows) via the ACTION BUTTONS block — exclude them
    // from generic retrieval so their raw URLs/text never leak as plain text.
    notInArray(knowledgeDocuments.docTag, ["PROMO", "UPSELL"]),
    ne(knowledgeDocuments.docTag, "CTA_LINK"),
  );

  // Keyword candidates: match the longest query terms against stored content.
  // Always available so freshly-added rows that have content but no embedding
  // yet (or any row when embeddings are unavailable) are never silently missed.
  const keywordChunks = async (limit: number): Promise<KnowledgeContextChunk[]> => {
    const terms = normalizeQuestion(question)
      .split(" ")
      .filter((t) => t.length > 3)
      .slice(0, 6);
    const rows = await db
      .select({
        content: knowledgeDocuments.content,
        uploadedContent: knowledgeDocuments.uploadedContent,
        docTag: knowledgeDocuments.docTag,
        extractedContentType: knowledgeDocuments.extractedContentType,
      })
      .from(knowledgeDocuments)
      .where(
        terms.length
          ? and(
              base,
              or(
                ...terms.map((t) =>
                  ilike(knowledgeDocuments.content, `%${t}%`),
                ),
              ),
            )
          : base,
      )
      .orderBy(desc(knowledgeDocuments.updatedAt))
      .limit(limit);
    return rows.map(toChunk);
  };

  // Keyword-only retrieval (see note on retrieveKnowledge): the dashboard cannot
  // embed into the bge-m3(1024) space, so there is no vector leg here.
  return { chunks: await keywordChunks(topK), queryEmbedding };
}

type RawRow = {
  content: string | null;
  uploadedContent: unknown;
  docTag: string | null;
  extractedContentType: string | null;
};

function toChunk(r: RawRow): KnowledgeContextChunk {
  const cj =
    r.uploadedContent && typeof r.uploadedContent === "object"
      ? (r.uploadedContent as { title?: string; desc?: string })
      : null;
  const content =
    r.content?.trim() ||
    [cj?.title, cj?.desc].filter(Boolean).join(" — ") ||
    "";
  return {
    title: cj?.title ?? null,
    content,
    sourceType: r.extractedContentType ?? r.docTag ?? null,
  };
}

/**
 * Distinct content types the team has APPROVED knowledge for — the "allowed
 * content types" a live-retrieval classifier may pick from (mirrors the
 * worker's `allowedContentTypes`).
 */
export async function listTeamContentTypes(teamId: string): Promise<string[]> {
  if (!isDbConfigured()) return [];
  const db = getDb();
  const rows = await db
    .selectDistinct({ ct: knowledgeDocuments.extractedContentType })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.teamId, teamId),
        eq(knowledgeDocuments.isActive, true),
        eq(knowledgeDocuments.isDeleted, false),
        eq(knowledgeDocuments.approvalStatus, "APPROVED"),
        eq(knowledgeDocuments.isAdminApproved, true),
        isNotNull(knowledgeDocuments.extractedContentType),
        // Offers/upsells now carry extracted_content_type 'offer'/'upsell' so the
        // question classifier can route to them — they belong in this list.
      ),
    );
  return rows
    .map((r) => r.ct)
    .filter((ct): ct is string => Boolean(ct && ct.trim()));
}

/**
 * Content-type retrieval branch — mirrors the live worker path taken at
 * workers/rc-widget-websocket/src/chat-room.ts:1779 (getKnowledgeChunksBasedOnContentType):
 * NO vector search, returns every APPROVED/active chunk of the given
 * extracted_content_type, oldest-first.
 */
export async function retrieveKnowledgeByContentType(
  teamId: string,
  contentType: string,
): Promise<KnowledgeContextChunk[]> {
  if (!isDbConfigured()) return [];
  const db = getDb();
  const rows = await db
    .select({
      content: knowledgeDocuments.content,
      uploadedContent: knowledgeDocuments.uploadedContent,
      docTag: knowledgeDocuments.docTag,
      extractedContentType: knowledgeDocuments.extractedContentType,
    })
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.teamId, teamId),
        eq(knowledgeDocuments.isActive, true),
        eq(knowledgeDocuments.isDeleted, false),
        eq(knowledgeDocuments.approvalStatus, "APPROVED"),
        eq(knowledgeDocuments.isAdminApproved, true),
        eq(knowledgeDocuments.extractedContentType, contentType),
        // Offers/upsells ARE retrievable here: when the classifier routes an
        // "offers" question to content_type 'offer'/'upsell', return those rows.
      ),
    )
    .orderBy(asc(knowledgeDocuments.createdAt));
  return rows.map(toChunk);
}

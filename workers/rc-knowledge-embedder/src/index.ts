/**
 * Knowledge chunk embedder (Cloudflare Workers AI · bge-m3).
 *
 * Cloud Run extracts a document and upserts its chunks into
 * knowledge_document_chunks with embedding = NULL (keyword-searchable only).
 * Immediately after, Cloud Run POSTs { doc_id } here; this worker embeds that
 * document's still-unembedded chunks with `@cf/baai/bge-m3` and writes the
 * 1024-dim dense vectors back, so hybrid retrieval gains the semantic leg.
 *
 * WHY a worker (not Cloud Run): the embedding model lives on Cloudflare Workers
 * AI — multilingual (notably Arabic), cheap, and off Google's overloaded Gemini
 * embedding endpoint (the 503s that were timing out ingest). Cloud Run only
 * TRIGGERS the embed; it never runs the model.
 *
 * Model lock-step: queries are embedded with the SAME model in
 * rc-widget-websocket (EMBEDDING_MODEL there). Both sides MUST use
 * `@cf/baai/bge-m3` at 1024 dims or cosine similarity is meaningless.
 *
 * Idempotent + best-effort: only rows with embedding IS NULL are fetched, so a
 * duplicate trigger re-embeds nothing. A row whose embedding fails stays NULL —
 * still keyword-searchable, and re-embeddable on the next trigger. This endpoint
 * never fails the caller for a partial embed; Cloud Run treats it as fire-and-
 * forget.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "./logger";

const log = createLogger("knowledge_embedder");

// NOTE: index.ts is the Worker entry module, so every *named* export here is
// treated by the runtime as a binding/handler and must be a function/class —
// exporting a plain string/number throws "Incorrect type for map entry". Keep
// these as module-local consts (nothing outside this file imports them).
const EMBEDDING_MODEL = "@cf/baai/bge-m3";
/** bge-m3 dense dimension — MUST match knowledge_document_chunks.embedding vector(1024). */
const EMBEDDING_DIM = 1024;

/** Texts embedded per AI.run call — bge-m3 accepts a batch; keep it bounded. */
const EMBED_BATCH_SIZE = 100;
/** Safety cap on how many chunks one trigger will embed. */
const MAX_CHUNKS_PER_REQUEST = 2000;

export interface Env {
  AI: Ai;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  WEBHOOK_SECRET_KEY: string;
}

type ChunkRow = { id: string; content: string | null };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Service-role Supabase client (bypasses RLS). Stateless — no session storage. */
function getSupabase(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Fetch the rows that still need a vector.
 *
 * Two selectors, matching the two callers:
 *   - `docId`  → every chunk with file_ref_id = docId (Cloud Run: a document's
 *     extracted children).
 *   - `ids`    → those specific rows (dashboard: a manual FAQ / typed row, which
 *     is a top-level row with file_ref_id = NULL, so it must be addressed by id).
 * Either way only embedding IS NULL, approved, not-deleted rows are returned.
 */
async function fetchUnembeddedChunks(
  supabase: SupabaseClient,
  selector: { docId?: string; ids?: string[] },
): Promise<ChunkRow[]> {
  let query = supabase
    .from("knowledge_document_chunks")
    .select("id,content")
    .is("embedding", null)
    .is("is_deleted", false)
    .eq("approval_status", "APPROVED")
    .order("chunk_index", { ascending: true })
    .limit(MAX_CHUNKS_PER_REQUEST);

  query =
    selector.ids && selector.ids.length > 0
      ? query.in("id", selector.ids)
      : query.eq("file_ref_id", selector.docId as string);

  const { data, error } = await query;
  if (error) {
    log.error("chunk_lookup_failed", { error: error.message });
    throw new Error(`chunk lookup failed: ${error.message}`);
  }
  return (data ?? []) as ChunkRow[];
}

/** Embed a batch of texts with bge-m3. Returns one vector per input, index-aligned. */
async function embedBatch(env: Env, texts: string[]): Promise<number[][]> {
  const result = await env.AI.run(EMBEDDING_MODEL, { text: texts });
  // bge-m3 embedding mode returns { shape, data: number[][] }. Narrow the union.
  const data = "data" in result ? result.data : undefined;
  if (!Array.isArray(data) || data.length !== texts.length) {
    log.error("bge_m3_returned_invalid_data", { data, texts });
    throw new Error(
      `bge-m3 returned ${Array.isArray(data) ? data.length : "no"} vectors for ${texts.length} inputs`,
    );
  }
  return data;
}

/** Write a single chunk's vector back. Best-effort — a failure leaves it NULL. */
async function writeEmbedding(
  supabase: SupabaseClient,
  id: string,
  embedding: number[],
): Promise<boolean> {
  // pgvector accepts a JSON number array for a vector column (same shape the
  // former Cloud Run supabase-py path wrote).
  const { error } = await supabase
    .from("knowledge_document_chunks")
    .update({ embedding })
    .eq("id", id);
  if (error) {
    log.error("write_failed", { id, error: error.message });
    return false;
  }
  return true;
}

async function embedRows(
  env: Env,
  selector: { docId?: string; ids?: string[] },
): Promise<{ found: number; embedded: number }> {
  const supabase = getSupabase(env);
  const rows = await fetchUnembeddedChunks(supabase, selector);
  // Skip empties — the embedding endpoint rejects blank input; they stay NULL.
  const embeddable = rows.filter(
    (r) => typeof r.content === "string" && r.content.trim() !== "",
  );
  if (embeddable.length === 0) {
    return { found: rows.length, embedded: 0 };
  }

  let embedded = 0;
  for (let start = 0; start < embeddable.length; start += EMBED_BATCH_SIZE) {
    const batch = embeddable.slice(start, start + EMBED_BATCH_SIZE);
    let vectors: number[][];
    try {
      vectors = await embedBatch(
        env,
        batch.map((r) => r.content as string),
      );
    } catch (err) {
      // A failed batch leaves those chunks NULL (keyword-only) for the next
      // trigger to retry — never abort the whole document for one batch.
      log.error("batch_embed_failed_leaving_null", {
        ...selector,
        start,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    const writes = await Promise.all(
      batch.map((row, i) => writeEmbedding(supabase, row.id, vectors[i])),
    );
    embedded += writes.filter(Boolean).length;
  }
  return { found: rows.length, embedded };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (request.method === "GET" && pathname === "/health") {
      return json({ ok: true, model: EMBEDDING_MODEL, dim: EMBEDDING_DIM });
    }

    if (request.method !== "POST" || pathname !== "/embed") {
      log.error("not_found", {
        pathname,
        method: request.method,
      });
      return json({ error: "not found" }, 404);
    }

    if (
      !env.WEBHOOK_SECRET_KEY ||
      request.headers.get("x-webhook-key") !== env.WEBHOOK_SECRET_KEY
    ) {
      log.error("unauthorized", {
        pathname,
        method: request.method,
      });
      return json({ error: "unauthorized" }, 401);
    }

    let selector: { docId?: string; ids?: string[] };
    try {
      const body = (await request.json()) as {
        doc_id?: string;
        file_ref_id?: string;
        ids?: unknown;
      };
      const docId = (body.doc_id ?? body.file_ref_id)?.trim();
      const ids = Array.isArray(body.ids)
        ? body.ids
            .filter(
              (v): v is string => typeof v === "string" && v.trim() !== "",
            )
            .map((v) => v.trim())
        : undefined;
      if (ids && ids.length > 0) {
        selector = { ids };
      } else if (docId) {
        selector = { docId };
      } else {
        return json({ error: "doc_id or ids is required" }, 400);
      }
    } catch (err) {
      log.error("invalid_json_body", { error: err instanceof Error ? err.message : String(err) });
      return json({ error: "invalid json body" }, 400);
    }

    try {
      const result = await embedRows(env, selector);
      if (result.found === 0) {
        // A selector that matched nothing is almost never what the caller meant
        // — most often a parentless row asked for by document (its children do
        // not exist) rather than by id. Answering a plain 200 for that made an
        // image sit unembedded, and therefore unreachable by vector search, for
        // two days with nothing in the logs to see. Say so.
        log.warn("no_rows_matched", { ...selector, ...result, status: "skipped" });
      } else {
        log.info("done", { ...selector, ...result, status: "success" });
      }
      return json({ ok: true, ...selector, ...result });
    } catch (err) {
      log.error("failed", {
        ...selector,
        error: err instanceof Error ? err.message : String(err),
      });
      return json(
        {
          ok: false,
          error: err instanceof Error ? err.message : "embed_failed",
        },
        500,
      );
    }
  },
} satisfies ExportedHandler<Env>;

import "server-only";

/**
 * AI provider layer — INTERNAL ONLY. Models are never exposed to users.
 *
 * Routing policy (hidden from customers):
 *   - DeepSeek = primary for chat/comprehension.
 *   - Gemini   = fallback (on API error/timeout or low confidence) and the
 *                default for output generation; also embeddings + voice (later).
 *
 * Until the provider keys are added (final keys phase), `hasAiKeys()` is false
 * and callers fall back to a safe, clearly-labelled test-mode reply.
 */

export const DEEPSEEK_API_KEY = () => process.env.DEEPSEEK_API_KEY?.trim() || "";
export const GEMINI_API_KEY = () => process.env.GEMINI_API_KEY?.trim() || "";

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-chat";
// Chat FALLBACK model (DeepSeek is primary; Gemini is used when DeepSeek errors
// or is unconfigured). Per product routing this is Gemini 3.1 Flash Lite.
// Override with GEMINI_MODEL env if your key isn't provisioned for this exact id
// (e.g. set "gemini-flash-latest").
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.1-flash-lite";
// Embeddings (768-dim), requesting outputDimensionality:768. The ONLY remaining
// consumer is the ai_answer_cache.embedding vector(768) column (semantic answer
// cache — lib/ai/retrieval.ts lookupCachedAnswer/storeCachedAnswer). It is NO
// LONGER used for knowledge retrieval: knowledge_document_chunks.embedding moved
// to Cloudflare Workers AI bge-m3 vector(1024), embedded by the workers, and the
// dashboard's retrieveKnowledge is keyword-only. Keep 768 in lock-step with the
// ai_answer_cache column; if that cache ever migrates to bge-m3, retype it too.
// Override the model via GEMINI_EMBED_MODEL only if the key needs it.
const GEMINI_EMBED_MODEL =
  process.env.GEMINI_EMBED_MODEL?.trim() || "gemini-embedding-2";
// Real-time audio-to-audio (Gemini Live). Used by app/api/ai/live-token to mint
// an ephemeral token and tell the browser which model to open the BidiGenerate-
// Content websocket against. Env-overridable: the operator may change this to
// whatever Live model THEIR key supports without a code change.
// TODO(live-test): confirm this default works with the production key; if the
// websocket rejects setup with an "unknown model" style error, set
// GEMINI_LIVE_MODEL to a model the key is provisioned for.
export const GEMINI_LIVE_MODEL = () =>
  process.env.GEMINI_LIVE_MODEL?.trim() || "gemini-3.1-flash-live-preview";
const EMBED_DIM = 768;

export function hasDeepSeek(): boolean {
  return Boolean(DEEPSEEK_API_KEY());
}
export function hasGemini(): boolean {
  return Boolean(GEMINI_API_KEY());
}
/** True when at least one chat provider key is configured. */
export function hasAiKeys(): boolean {
  return hasDeepSeek() || hasGemini();
}
export function hasEmbeddings(): boolean {
  return hasGemini();
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatResult {
  text: string;
  /** Which provider answered (internal telemetry only). */
  provider: "deepseek" | "gemini" | "test";
  /** Exact model id that produced the answer (credit-ledger audit). */
  model: string;
  inputTokens: number;
  outputTokens: number;
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return await Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("provider_timeout")), ms),
    ),
  ]);
}

/** Call DeepSeek (OpenAI-compatible). Throws on error/timeout. */
export async function callDeepSeek(
  messages: ChatMessage[],
  opts: { temperature?: number; timeoutMs?: number } = {},
): Promise<ChatResult> {
  const key = DEEPSEEK_API_KEY();
  if (!key) throw new Error("deepseek_no_key");
  const res = await withTimeout(
    fetch(DEEPSEEK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages,
        temperature: opts.temperature ?? 0.3,
        stream: false,
      }),
    }),
    opts.timeoutMs ?? 20000,
  );
  if (!res.ok) {
    throw new Error(`deepseek_http_${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new Error("deepseek_empty");
  return {
    text,
    provider: "deepseek",
    model: DEEPSEEK_MODEL,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  };
}

/** Call Gemini generateContent. Throws on error/timeout. */
export async function callGemini(
  messages: ChatMessage[],
  opts: { temperature?: number; timeoutMs?: number } = {},
): Promise<ChatResult> {
  const key = GEMINI_API_KEY();
  if (!key) throw new Error("gemini_no_key");

  const system = messages.find((m) => m.role === "system")?.content;
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${key}`;
  const res = await withTimeout(
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents,
        generationConfig: { temperature: opts.temperature ?? 0.3 },
      }),
    }),
    opts.timeoutMs ?? 20000,
  );
  if (!res.ok) {
    let detail = "";
    try {
      detail = (await res.text()).slice(0, 300).replace(/\s+/g, " ");
    } catch {
      /* ignore body read errors */
    }
    throw new Error(`gemini_http_${res.status} ${detail}`.trim());
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const text =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim() ?? "";
  if (!text) throw new Error("gemini_empty");
  return {
    text,
    provider: "gemini",
    model: GEMINI_MODEL,
    inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

/**
 * Embed a single text via Gemini. Returns null when embeddings unavailable.
 *
 * `taskType` must match how the counterpart was embedded: index knowledge with
 * RETRIEVAL_DOCUMENT, embed live queries with RETRIEVAL_QUERY. Defaults to
 * RETRIEVAL_QUERY (the historical caller behaviour — cache/near-match lookups).
 */
export async function embedText(
  text: string,
  taskType: "RETRIEVAL_QUERY" | "RETRIEVAL_DOCUMENT" = "RETRIEVAL_QUERY",
): Promise<number[] | null> {
  const key = GEMINI_API_KEY();
  if (!key) return null;
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 8000);
  if (!clean) return null;
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_EMBED_MODEL}:embedContent?key=${key}`;
    const res = await withTimeout(
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: `models/${GEMINI_EMBED_MODEL}`,
          content: { parts: [{ text: clean }] },
          taskType,
          // Ask for 768 dims to match the ai_answer_cache vector(768) column.
          outputDimensionality: EMBED_DIM,
        }),
      }),
      15000,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      embedding?: { values?: number[] };
    };
    const values = data.embedding?.values;
    if (!values || values.length !== EMBED_DIM) return null;
    // gemini-embedding-001 returns UN-normalized vectors when the dimension is
    // reduced below 3072 — L2-normalize so cosine similarity stays correct.
    let norm = 0;
    for (const v of values) norm += v * v;
    norm = Math.sqrt(norm);
    if (!norm || !Number.isFinite(norm)) return values;
    return values.map((v) => v / norm);
  } catch {
    return null;
  }
}

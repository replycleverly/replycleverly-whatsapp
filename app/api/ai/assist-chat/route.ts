import { NextResponse } from "next/server";

import { hasAiKeys, retrieveKnowledge } from "@/lib/ai";
import { routeChat } from "@/lib/ai/router";
import { NO_EM_DASH_RULE, stripEmDashes } from "@/lib/ai/text-style";
import type { ChatMessage } from "@/lib/ai/providers";
import { isDbConfigured } from "@/lib/db";
import {
  fetchKnowledgeRows,
  saveKnowledgeTextAction,
} from "@/lib/knowledge/actions";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { appendAgentGuardrail } from "@/lib/ai-agent/runtime-mutations";

type AssistChatHistoryEntry = {
  role?: string;
  content?: string;
};

type AssistChatRequest = {
  message?: string;
  history?: AssistChatHistoryEntry[];
};

/** Structured classification the model is asked to return. */
type AssistAction = "save" | "conflict" | "chat" | "guardrail";

type AssistClassification = {
  action: AssistAction;
  reply: string;
  detail?: string;
  conflictsWith?: string;
  /** Imperative binding guardrail (set only for action === "guardrail"). */
  rule?: string;
};

/**
 * Authenticated, TEACHABLE assistant-chat endpoint for the Knowledge Base step's
 * "AI Assist" tab.
 *
 * In addition to advisory guidance, the owner can teach the AI a new business
 * fact or guardrail. The endpoint retrieves the team's existing knowledge, asks
 * the model to classify the message, and then:
 *   - "chat"      → a normal helpful reply (nothing persisted).
 *   - "save"      → a NEW fact that does not contradict the KB; the detail is
 *                   appended to the team's TEXT knowledge so the live AI uses it.
 *   - "guardrail" → a RESPONSE-STYLE / wording / tone / format correction (how
 *                   the AI should phrase replies, not a new fact); the imperative
 *                   `rule` is appended to AgentRuntimeConfig.aiAssist so the live
 *                   customer-facing AI follows it as a binding rule.
 *   - "conflict"  → the new info CONTRADICTS existing knowledge; nothing is saved
 *                   and the conflicting existing detail is returned for the UI.
 *
 * When no provider keys are configured we return a graceful, static reply so the
 * UI keeps working without surfacing an error.
 */
export async function POST(req: Request) {
  const ctx = await resolveActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (!(await hasPermissionSlug("conversations.view"))) {
    return NextResponse.json(
      { error: "You do not have permission to perform this action." },
      { status: 403 },
    );
  }

  let payload: AssistChatRequest;
  try {
    payload = (await req.json()) as AssistChatRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const message = payload.message?.trim();
  if (!message) {
    return NextResponse.json({ error: "Missing message." }, { status: 400 });
  }

  if (!hasAiKeys()) {
    return NextResponse.json({
      reply:
        "I am your ReplyCleverly communication assistant. Teaching me new " +
        "business facts and AI guidance is available once AI is connected. In " +
        "the meantime, capture your decisions in the 'How to Communicate' card " +
        "and the Knowledge Base tabs.",
    });
  }

  // Retrieve relevant existing knowledge so the model can detect contradictions.
  let knowledgeBlock = "(no existing knowledge found)";
  if (isDbConfigured()) {
    try {
      const { chunks } = await retrieveKnowledge(ctx.teamId, message, {
        topK: 6,
      });
      const lines = chunks
        .map((chunk) => chunk.content.trim())
        .filter((content) => content.length > 0);
      if (lines.length > 0) {
        knowledgeBlock = lines.map((line) => `- ${line}`).join("\n");
      }
    } catch {
      // Best-effort: fall back to "no existing knowledge" on retrieval failure.
    }
  }

  const systemPrompt = [
    "You are the ReplyCleverly Communication Assistant.",
    "A business OWNER is talking to you. They may ask for guidance on how their",
    "AI customer-service agent should communicate, OR they may teach you a new",
    "business fact or guardrail to remember.",
    "",
    "You are given the owner's EXISTING knowledge base (verified facts the live",
    "AI already uses). Classify the owner's message and respond with STRICT JSON",
    "ONLY. No markdown, no code fences, no prose outside the JSON object.",
    "",
    "In `reply`: " + NO_EM_DASH_RULE,
    "(This applies to your own words only. Keep the owner's exact wording in",
    "`detail` and `rule` as they gave it.)",
    "",
    "JSON shape:",
    '{ "action": "save" | "guardrail" | "conflict" | "chat", "reply": string,',
    '  "detail"?: string, "rule"?: string, "conflictsWith"?: string }',
    "",
    "Rules for choosing action:",
    '- "chat": the message is a question or a request for guidance/advice. Give a',
    "  clear, practical, friendly reply in `reply`. Do not set detail/rule/conflictsWith.",
    '- "save": the message states a NEW business FACT, policy, or piece of',
    "  information that does NOT contradict anything in the existing knowledge. Put",
    "  the concise, self-contained fact to remember in `detail` (one or two",
    "  sentences), and a short confirmation in `reply`.",
    '- "guardrail": the owner is correcting HOW the AI should respond — its tone,',
    "  wording, format, or phrasing (e.g. \"I don't like that response — when asked",
    "  about the flat white, reply only 'Flat white — QAR 32'\"). This is a",
    "  BEHAVIOUR rule, NOT a new fact and does NOT require any knowledge-base match.",
    "  Put a concise IMPERATIVE guardrail in `rule` (e.g. \"When asked about the",
    "  flat white, respond exactly with: 'Flat white — QAR 32'.\") and an",
    "  acknowledgment in `reply` (e.g. \"Got it, from now on, when customers ask",
    "  about the flat white I'll reply exactly: 'Flat white — QAR 32'.\"). HOWEVER,",
    "  if the wording correction CONTRADICTS a fact in the existing knowledge (for",
    "  example a DIFFERENT price than the KB states), do NOT save a guardrail —",
    "  return \"conflict\" instead and highlight it.",
    '- "conflict": the new info (a fact OR a wording correction) CONTRADICTS an',
    "  existing knowledge entry. Do NOT invent a save or guardrail. Put the exact",
    "  conflicting EXISTING detail in `conflictsWith`, and in `reply` explain the",
    "  contradiction and that they should resolve it by updating the knowledge",
    "  base. Do not set `detail` or `rule`.",
    "",
    "EXISTING KNOWLEDGE:",
    knowledgeBlock,
  ].join("\n");

  const history = (Array.isArray(payload.history) ? payload.history : [])
    .map((entry) => {
      const role = entry.role === "assistant" ? "assistant" : "user";
      const content = typeof entry.content === "string" ? entry.content : "";
      return { role, content } as const;
    })
    .filter((entry) => entry.content.trim().length > 0)
    .slice(-10);

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...history.map(
      (entry): ChatMessage => ({ role: entry.role, content: entry.content }),
    ),
    { role: "user", content: message },
  ];

  let rawText: string;
  try {
    const result = await routeChat(messages, { temperature: 0.3 });
    rawText = result.text;
  } catch {
    return NextResponse.json({
      reply:
        "I had trouble reaching the AI service just now. Please try again in a " +
        "moment.",
    });
  }

  const classification = parseClassification(rawText);

  if (classification.action === "save") {
    const detail = classification.detail?.trim();
    if (!detail) {
      // Model said save but gave no detail — degrade to a plain chat reply.
      return NextResponse.json({ reply: classification.reply });
    }
    const persisted = await persistDetail(ctx.teamId, detail);
    if (!persisted) {
      return NextResponse.json({
        reply:
          classification.reply +
          "\n\n(I couldn't save that to the knowledge base just now. Please " +
          "try again or add it from the Text tab.)",
      });
    }
    return NextResponse.json({ reply: classification.reply, saved: true });
  }

  if (classification.action === "guardrail") {
    const rule = classification.rule?.trim();
    if (!rule) {
      // Model said guardrail but gave no rule — degrade to a plain chat reply.
      return NextResponse.json({ reply: classification.reply });
    }
    const result = await appendAgentGuardrail(ctx.teamId, rule);
    if (!result.ok && result.denied) {
      // Say why on the spot — the same message a direct call gets.
      return NextResponse.json({ reply: result.error });
    }
    if (!result.ok) {
      return NextResponse.json({
        reply:
          classification.reply +
          "\n\n(I couldn't save that as an AI guardrail just now. Please try " +
          "again, or add it under the AI Assist Guardrails card.)",
      });
    }
    return NextResponse.json({
      reply: classification.reply,
      savedGuardrail: true,
    });
  }

  if (classification.action === "conflict") {
    return NextResponse.json({
      reply: classification.reply,
      conflict: true,
      conflictsWith: classification.conflictsWith ?? "",
    });
  }

  return NextResponse.json({ reply: classification.reply });
}

/**
 * Defensively parse the model's STRICT-JSON classification. Tolerates code
 * fences and surrounding prose; falls back to treating the raw text as a plain
 * `chat` reply when no valid JSON can be extracted.
 */
function parseClassification(raw: string): AssistClassification {
  const fallback: AssistClassification = {
    action: "chat",
    reply: stripEmDashes(raw.trim()),
  };

  const jsonText = extractJsonObject(raw);
  if (!jsonText) return fallback;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return fallback;
  }
  if (typeof parsed !== "object" || parsed === null) return fallback;

  const obj = parsed as Record<string, unknown>;
  const action =
    obj.action === "save" ||
    obj.action === "guardrail" ||
    obj.action === "conflict" ||
    obj.action === "chat"
      ? obj.action
      : "chat";
  const reply = stripEmDashes(
    typeof obj.reply === "string" && obj.reply.trim().length > 0
      ? obj.reply.trim()
      : fallback.reply,
  );
  const detail = typeof obj.detail === "string" ? obj.detail : undefined;
  const rule = typeof obj.rule === "string" ? obj.rule : undefined;
  const conflictsWith =
    typeof obj.conflictsWith === "string" ? obj.conflictsWith : undefined;

  return { action, reply, detail, rule, conflictsWith };
}

/** Extract the first balanced top-level JSON object from arbitrary text. */
function extractJsonObject(raw: string): string | null {
  const start = raw.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Persist a taught detail to the team's TEXT knowledge so the live AI uses it.
 * Appends to the existing TEXT block (re-saving re-queues it for embedding).
 * Returns false if the underlying write reported an error.
 */
async function persistDetail(teamId: string, detail: string): Promise<boolean> {
  let existing = "";
  const rows = await fetchKnowledgeRows(teamId, ["TEXT"]);
  if (!("error" in rows)) {
    const textRow = rows.rows.find((row) => row.docTag === "TEXT");
    existing = textRow?.content?.trim() ?? "";
  }

  const line = `- ${detail}`;
  // Avoid duplicating an identical line on repeated teaches.
  if (existing.split("\n").some((row) => row.trim() === line)) {
    return true;
  }
  const combined = existing ? `${existing}\n${line}` : line;

  const result = await saveKnowledgeTextAction(teamId, combined);
  return !("error" in result);
}

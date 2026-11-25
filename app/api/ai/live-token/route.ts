import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb, isDbConfigured } from "@/lib/db";
import { systemDomains, teams } from "@/lib/db/schema";
import {
  getTeamWidgetAppearance,
  resolveTeamIdByWidgetToken,
} from "@/lib/ai-agent/appearance";
import {
  buildSystemPrompt,
  type BusinessProfile,
} from "@/lib/ai-setup/prompt-builder";
import {
  defaultAgentBehaviourConfig,
  defaultAgentRuntimeConfig,
  defaultDataCollectionConfig,
  NO_INFORMATION_BEHAVIOURS,
  type AgentBehaviourConfig,
  type AgentRuntimeConfig,
  type DataCollectionConfig,
  type NoInformationBehaviour,
} from "@/lib/ai-setup/types";
import { GEMINI_API_KEY, GEMINI_LIVE_MODEL } from "@/lib/ai/providers";
import { retrieveKnowledge } from "@/lib/ai/retrieval";
import { resolveIndustryLabel } from "@/lib/ai-agent/types";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { DEFAULT_GEMINI_VOICE_ID, isGeminiVoiceId } from "@/lib/ai-agent/voices";
import {
  resolveLiveVoiceSettings,
  speakingPaceLine,
} from "@/lib/ai-agent/live-voice-settings";

/**
 * Ephemeral-token endpoint for the TRUE real-time audio-to-audio voice call
 * (Gemini Live). The browser must NEVER hold the Gemini API key, so this server
 * route mints a short-lived EPHEMERAL TOKEN that the client uses to open the
 * Live BidiGenerateContent websocket directly.
 *
 * Two callers:
 *   - The embeddable widget (public): POST { widgetToken } — cross-origin, so
 *     CORS is wide-open here.
 *   - The dashboard preview (authed): POST {} — resolved via resolveActiveContext.
 *
 * Returns { token, model, voiceName, systemInstruction, greeting } on success,
 * or a graceful 200 { error } when the key is missing or the mint fails (so the
 * client can show a friendly message instead of treating it as a hard failure).
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: CORS });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

type LiveTokenRequest = {
  /** Public widget supplies this; the authed dashboard preview omits it. */
  widgetToken?: string;
};

function mergeRuntime(raw: unknown): AgentRuntimeConfig {
  const d = defaultAgentRuntimeConfig();
  if (!raw || typeof raw !== "object") return d;
  return { ...d, ...(raw as Partial<AgentRuntimeConfig>) };
}
function mergeDataCollection(raw: unknown): DataCollectionConfig {
  const d = defaultDataCollectionConfig();
  if (!raw || typeof raw !== "object") return d;
  return { ...d, ...(raw as Partial<DataCollectionConfig>) };
}
function mergeBehaviour(raw: unknown): AgentBehaviourConfig {
  const d = defaultAgentBehaviourConfig();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return d;
  const s = raw as Partial<AgentBehaviourConfig>;
  const behaviour = s.behaviour_on_no_information;
  return {
    ai_temp: typeof s.ai_temp === "number" ? s.ai_temp : d.ai_temp,
    tone_of_voice: { ...d.tone_of_voice, ...(s.tone_of_voice ?? {}) },
    behaviour_on_no_information: (
      NO_INFORMATION_BEHAVIOURS as readonly string[]
    ).includes(behaviour as string)
      ? (behaviour as NoInformationBehaviour)
      : d.behaviour_on_no_information,
  };
}

/** Pull the configured Live voice name from agentRuntimeConfig.voice.voiceName. */
function resolveVoiceName(runtime: unknown): string {
  if (runtime && typeof runtime === "object" && !Array.isArray(runtime)) {
    const voice = (runtime as Record<string, unknown>).voice;
    if (voice && typeof voice === "object" && !Array.isArray(voice)) {
      const name = (voice as Record<string, unknown>).voiceName;
      if (typeof name === "string" && isGeminiVoiceId(name.trim())) {
        return name.trim();
      }
    }
  }
  return DEFAULT_GEMINI_VOICE_ID; // "Kore"
}

/**
 * A short spoken greeting for the assistant to open the call with. Prefers the
 * dedicated voice greeting (runtime.voice.greeting), then the widget greeting,
 * then a safe default — all guarded so missing config never throws.
 */
function resolveGreeting(
  appearance: Record<string, unknown> | null,
  runtime: AgentRuntimeConfig,
  businessName: string,
): string {
  const voiceGreeting = runtime.voice?.greeting;
  if (typeof voiceGreeting === "string" && voiceGreeting.trim()) {
    return voiceGreeting.trim();
  }
  const g = appearance?.greetingMessage;
  if (typeof g === "string" && g.trim()) return g.trim();
  return `Hi! Thanks for contacting ${businessName}. How can I help you today?`;
}

/**
 * Mint a Gemini ephemeral auth token at the v1alpha auth_tokens endpoint. We
 * give it a short expiry so a leaked token is near-useless. The token is
 * returned in the response's `name` field. Returns null on any failure.
 *
 * TODO(live-test): if minting fails, the server logs the detail and the client
 * falls back to a friendly error (never the raw key).
 */
async function mintEphemeralToken(apiKey: string): Promise<string | null> {
  const nowMs = Date.now();
  // Token can be used to START a session within this window…
  const newSessionExpire = new Date(nowMs + 2 * 60 * 1000).toISOString(); // 2 min
  // …and the overall token is valid for a bit longer to cover the call setup.
  const expireTime = new Date(nowMs + 30 * 60 * 1000).toISOString(); // 30 min

  const url = `https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=${apiKey}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // Single-use: only one new session may be started with this token.
        uses: 1,
        expireTime,
        newSessionExpireTime: newSessionExpire,
      }),
    });
    if (!res.ok) {
      let detail = "";
      try {
        detail = (await res.text()).slice(0, 300).replace(/\s+/g, " ");
      } catch {
        /* ignore body read errors */
      }
      console.error(`[live-token] mint failed http_${res.status} ${detail}`);
      return null;
    }
    const data = (await res.json()) as { name?: string };
    // The ephemeral token is returned in the `name` field per the v1alpha
    // auth_tokens API.
    const token = data.name || "";
    return token || null;
  } catch (err) {
    console.error("[live-token] mint error", err);
    return null;
  }
}

export async function POST(req: Request) {
  if (!isDbConfigured()) {
    return json({ error: "Service unavailable." });
  }

  const apiKey = GEMINI_API_KEY();
  if (!apiKey) {
    // Graceful: 200 so the client shows a friendly "voice unavailable" message.
    return json({ error: "Voice is not available right now." });
  }

  let payload: LiveTokenRequest = {};
  try {
    payload = (await req.json()) as LiveTokenRequest;
  } catch {
    payload = {};
  }

  const db = getDb();

  // ── Resolve the team: public widget by widgetToken, else authed dashboard ──
  const token = payload.widgetToken?.trim();
  let teamId: string | null = null;
  if (token) {
    teamId = await resolveTeamIdByWidgetToken(db, token);
    if (!teamId) return json({ error: "Unknown widget token." });
  } else {
    const ctx = await resolveActiveContext();
    if (!ctx) return json({ error: "Not authenticated." });
    teamId = ctx.teamId;
  }

  const [team] = await db
    .select({
      id: teams.id,
      name: teams.name,
      country: teams.country,
      description: teams.description,
      industry: teams.businessIndustry,
      runtime: teams.agentRuntimeConfig,
      behaviour: teams.agentBehaviourConfig,
      dataCollection: teams.dataCollectionConfig,
      fallbackResponse: teams.fallbackResponse,
    })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);
  if (!team) return json({ error: "Business not found." });

  const runtime = mergeRuntime(team.runtime);
  const behaviour = mergeBehaviour(team.behaviour);
  const dataCollection = mergeDataCollection(team.dataCollection);

  // The company name always comes from the top-level teams.name column.
  // (aiConfig.bot_name is the AI persona name, not the business name.)
  const businessName = team.name;

  // Industry-aware scope (anti-hallucination), same as the chat engine.
  let industryInstruction: string | null = null;
  let allowedTopics: string[] = [];
  const industryKey = team.industry?.key;
  if (industryKey) {
    const [domain] = await db
      .select({
        instruction: systemDomains.defaultSystemInstruction,
        config: systemDomains.configJson,
      })
      .from(systemDomains)
      .where(eq(systemDomains.key, industryKey))
      .limit(1);
    industryInstruction = domain?.instruction ?? null;
    const cfg = (domain?.config ?? {}) as { allowedTopics?: string[] };
    allowedTopics = Array.isArray(cfg.allowedTopics) ? cfg.allowedTopics : [];
  }

  const profile: BusinessProfile = {
    businessId: team.id,
    businessName,
    industry: resolveIndustryLabel(team.industry),
    country: team.country,
    businessDescription: team.description,
    allowedTopics,
    industryInstruction,
    fallbackMode: "no guess",
  };

  // Seed the live session with a broad slice of the KB so the assistant can
  // answer the first few turns without a per-turn retrieval round-trip. A real-
  // time audio session can't easily inject KB mid-call, so we front-load it.
  // Best-effort: a retrieval error must not block the call.
  let knowledge: { title?: string | null; content: string; sourceType?: string | null }[] = [];
  try {
    const { chunks } = await retrieveKnowledge(team.id, businessName, {
      topK: 12,
      queryEmbedding: null,
    });
    knowledge = chunks;
  } catch {
    knowledge = [];
  }

  let systemInstruction: string;
  try {
    systemInstruction = buildSystemPrompt({
      profile,
      runtime,
      behaviour,
      // teams.fallback_response — the single source of truth for the
      // no-answer message (same column the widget worker reads).
      fallbackResponse: team.fallbackResponse,
      dataCollection,
      knowledge,
      channel: "voice",
    });
  } catch {
    // Fallback to a concise, safe system prompt if assembly fails.
    systemInstruction =
      `You are the AI voice assistant for ${businessName}. ` +
      `Answer ONLY from the business's provided knowledge. If you do not know ` +
      `the answer, say so briefly and offer to connect the caller with the team. ` +
      `Keep replies natural, concise, and spoken-friendly. Greet the caller warmly.`;
  }

  // Voice language policy: honour runtime.voice.autoDetectLanguage. Append a
  // single explicit line so the Live model knows whether to mirror the caller's
  // spoken language or stay in the business's primary language.
  systemInstruction +=
    runtime.voice?.autoDetectLanguage
      ? "\n\nLANGUAGE: detect the caller's spoken language and reply in that same language."
      : "\n\nLANGUAGE: reply only in the business's primary language; do not switch languages.";

  // Advanced Voice Settings that only the prompt can carry: speaking speed (the
  // prebuilt voices have no rate parameter) and, when barge-in is off, the fact
  // that the caller cannot interrupt — the API will drop their audio mid-answer,
  // so the model must keep replies short instead of expecting to be stopped.
  const pace = speakingPaceLine(runtime);
  if (pace) systemInstruction += `\n\nSPEAKING PACE: ${pace}`;
  if (runtime.voice?.allowInterruption === false) {
    systemInstruction +=
      "\n\nINTERRUPTION: the caller cannot interrupt you mid-answer, so keep every reply short and finish cleanly.";
  }

  const model = GEMINI_LIVE_MODEL();
  const voiceName = resolveVoiceName(team.runtime);
  const appearance = await getTeamWidgetAppearance(db, team.id);
  const greeting = resolveGreeting(appearance, runtime, businessName);

  const ephemeral = await mintEphemeralToken(apiKey);
  if (!ephemeral) {
    return json({ error: "Voice is temporarily unavailable. Please try again." });
  }

  return json({
    token: ephemeral,
    model,
    voiceName,
    systemInstruction,
    greeting,
    // Advanced Voice Settings pre-resolved into Live API values + watchdog
    // seconds, exactly as the widget worker's /widget/live-token returns them.
    voiceSettings: resolveLiveVoiceSettings(runtime),
  });
}

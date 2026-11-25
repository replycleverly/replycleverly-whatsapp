import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb, isDbConfigured } from "@/lib/db";
import { teams } from "@/lib/db/schema";
import {
  getTeamWidgetAppearance,
  resolveTeamIdByWidgetToken,
} from "@/lib/ai-agent/appearance";
import { hasGemini } from "@/lib/ai/providers";
import { synthesizeSpeech } from "@/lib/ai/tts";

/**
 * Public widget voice-welcome endpoint. The embeddable widget (widget.js) GETs
 * this — keyed by the business's website token — when the visitor taps the VOICE
 * button. It resolves the team, reads the owner-configured greeting and chosen
 * Gemini prebuilt voice, synthesizes the greeting via Gemini TTS, and returns a
 * ready-to-play WAV (same shape as /api/ai/voice-preview).
 *
 * CORS is wide open because the widget runs on customer domains.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: CORS });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

const DEFAULT_GREETING = "Hi there! How can I help you today?";

/** Read the greeting from the widget appearance (chatbot_scripts.appearance). */
function readGreeting(appearance: Record<string, unknown> | null): string {
  const greeting = appearance?.greetingMessage;
  return typeof greeting === "string" && greeting.trim().length > 0
    ? greeting
    : DEFAULT_GREETING;
}

/** Read teams.agentRuntimeConfig.voice.voiceName (undefined falls back later). */
function readVoiceName(runtime: unknown): string | undefined {
  if (!runtime || typeof runtime !== "object" || Array.isArray(runtime)) {
    return undefined;
  }
  const voice = (runtime as Record<string, unknown>).voice;
  if (!voice || typeof voice !== "object" || Array.isArray(voice)) {
    return undefined;
  }
  const voiceName = (voice as Record<string, unknown>).voiceName;
  return typeof voiceName === "string" && voiceName.trim().length > 0
    ? voiceName
    : undefined;
}

export async function GET(req: Request) {
  if (!isDbConfigured()) {
    return json({ error: "Service unavailable." }, 503);
  }

  const params = new URL(req.url).searchParams;
  const token = params.get("widgetToken")?.trim();
  if (!token) return json({ error: "Missing widgetToken." }, 400);

  if (!hasGemini()) {
    return json({ error: "Voice is unavailable." }, 503);
  }

  const db = getDb();
  const teamId = await resolveTeamIdByWidgetToken(db, token);
  if (!teamId) return json({ error: "Unknown widget token." }, 404);
  const [team] = await db
    .select({
      id: teams.id,
      runtime: teams.agentRuntimeConfig,
    })
    .from(teams)
    .where(and(eq(teams.id, teamId), eq(teams.isDeleted, false)))
    .limit(1);
  if (!team) return json({ error: "Unknown widget token." }, 404);

  const appearance = await getTeamWidgetAppearance(db, team.id);
  const greeting = readGreeting(appearance);
  const voiceName = readVoiceName(team.runtime);
  const text = params.get("text")?.trim() || greeting;

  const result = await synthesizeSpeech(text, voiceName);
  if (!result) {
    return json({ error: "Voice is temporarily unavailable." }, 200);
  }

  return json({
    voiceName: result.voiceName,
    audioDataUrl: result.audioDataUrl,
  });
}

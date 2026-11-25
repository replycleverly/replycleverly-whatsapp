import { NextResponse } from "next/server";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import { hasGemini } from "@/lib/ai/providers";
import { isGeminiVoiceId, DEFAULT_GEMINI_VOICE_ID } from "@/lib/ai-agent/voices";
import { GEMINI_TTS_MODEL, synthesizeSpeech } from "@/lib/ai/tts";

/**
 * Authenticated Gemini TTS voice-preview endpoint for the AI Agent voice picker.
 *
 * Given a Gemini prebuilt voice name it synthesizes a short sample sentence in
 * that voice and returns it as a ready-to-play WAV data URL. The browser just
 * drops the URL into an <audio> element — no client-side PCM handling needed.
 *
 * The actual TTS call lives in lib/ai/tts.ts (shared with the public widget
 * voice-welcome endpoint). If GEMINI_API_KEY is missing we return a graceful
 * JSON error (200 with { error }) so the UI can show a friendly message instead
 * of failing.
 */

const SAMPLE_TEXT =
  "Hi! I'm your ReplyCleverly assistant. How can I help you today?";

type VoicePreviewRequest = {
  voiceName?: string;
  /** Optional text override; defaults to the standard sample sentence. */
  text?: string;
};

export async function POST(req: Request) {
  const ctx = await resolveActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (!(await hasPermissionSlug("ai_setup.view"))) {
    return NextResponse.json(
      { error: "You do not have permission to perform this action." },
      { status: 403 },
    );
  }

  // Graceful no-key behaviour: 200 so the client treats it as a friendly state.
  if (!hasGemini()) {
    return NextResponse.json(
      { error: "Voice preview needs the AI key." },
      { status: 200 },
    );
  }

  let payload: VoicePreviewRequest;
  try {
    payload = (await req.json()) as VoicePreviewRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const requested = payload.voiceName?.trim() || "";
  const voiceName = isGeminiVoiceId(requested)
    ? requested
    : DEFAULT_GEMINI_VOICE_ID;
  const text = payload.text?.trim() || SAMPLE_TEXT;

  const result = await synthesizeSpeech(text, voiceName);

  if (!result) {
    // Could not synthesize. A common cause is a wrong GEMINI_TTS_MODEL id; the
    // operator can fix that without a code change.
    return NextResponse.json(
      {
        error: `Voice preview is temporarily unavailable (check GEMINI_TTS_MODEL — "${GEMINI_TTS_MODEL}").`,
      },
      { status: 200 },
    );
  }

  return NextResponse.json({
    voiceName: result.voiceName,
    audioDataUrl: result.audioDataUrl,
  });
}

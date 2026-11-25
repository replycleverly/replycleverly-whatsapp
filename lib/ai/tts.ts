import "server-only";

import { GEMINI_API_KEY, hasGemini } from "@/lib/ai/providers";
import { isGeminiVoiceId, DEFAULT_GEMINI_VOICE_ID } from "@/lib/ai-agent/voices";

/**
 * Shared Gemini TTS helper used by BOTH the authenticated voice-preview endpoint
 * and the public widget voice-welcome endpoint.
 *
 * Gemini's generateContent TTS model returns base64 PCM (24 kHz, 16-bit, mono)
 * in inlineData; we wrap that PCM in a minimal WAV container so the browser can
 * play it directly from a data URL / Blob with no client-side PCM handling.
 *
 * Model is env-overridable via GEMINI_TTS_MODEL (default
 * "gemini-2.5-flash-preview-tts") so the operator can correct the id without a
 * code change. Returns null when synthesis is unavailable or fails — callers
 * decide how to surface that (graceful JSON error, silent skip, etc.).
 */

export const GEMINI_TTS_MODEL =
  process.env.GEMINI_TTS_MODEL?.trim() || "gemini-2.5-flash-preview-tts";

// Gemini TTS output format: 24 kHz, 16-bit signed PCM, mono.
const PCM_SAMPLE_RATE = 24000;
const PCM_BITS_PER_SAMPLE = 16;
const PCM_CHANNELS = 1;

export type SynthesizedSpeech = {
  /** Base64-encoded WAV audio (RIFF container around the Gemini PCM). */
  audioBase64: string;
  /** MIME type for the returned audio (always audio/wav). */
  mimeType: string;
  /** Convenience data URL the browser can drop straight into <audio>. */
  audioDataUrl: string;
  /** The voice that was actually used (resolved/validated). */
  voiceName: string;
};

/** Build a 44-byte WAV (RIFF) header for raw 16-bit PCM and prepend it. */
function pcmToWav(pcm: Buffer): Buffer {
  const byteRate = (PCM_SAMPLE_RATE * PCM_CHANNELS * PCM_BITS_PER_SAMPLE) / 8;
  const blockAlign = (PCM_CHANNELS * PCM_BITS_PER_SAMPLE) / 8;
  const dataSize = pcm.length;

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // audio format = PCM
  header.writeUInt16LE(PCM_CHANNELS, 22);
  header.writeUInt32LE(PCM_SAMPLE_RATE, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(PCM_BITS_PER_SAMPLE, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcm]);
}

/**
 * Synthesize `text` in the given Gemini prebuilt voice. Returns null when the
 * Gemini key is missing, the request fails, or no audio comes back.
 */
export async function synthesizeSpeech(
  text: string,
  voiceName?: string,
): Promise<SynthesizedSpeech | null> {
  if (!hasGemini()) return null;

  const clean = text?.trim();
  if (!clean) return null;

  const requested = voiceName?.trim() || "";
  const resolvedVoice = isGeminiVoiceId(requested)
    ? requested
    : DEFAULT_GEMINI_VOICE_ID;

  const key = GEMINI_API_KEY();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent?key=${key}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: clean }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: resolvedVoice },
            },
          },
        },
      }),
    });
  } catch {
    return null;
  }

  if (!res.ok) {
    let detail = "";
    try {
      detail = (await res.text()).slice(0, 300).replace(/\s+/g, " ");
    } catch {
      /* ignore body read errors */
    }
    console.error(
      `[tts] Gemini TTS failed: http_${res.status} model=${GEMINI_TTS_MODEL} ${detail}`,
    );
    return null;
  }

  const data = (await res.json()) as {
    candidates?: {
      content?: {
        parts?: { inlineData?: { data?: string; mimeType?: string } }[];
      };
    }[];
  };

  const base64 = data.candidates?.[0]?.content?.parts?.find(
    (part) => part.inlineData?.data,
  )?.inlineData?.data;

  if (!base64) return null;

  const wav = pcmToWav(Buffer.from(base64, "base64"));
  const audioBase64 = wav.toString("base64");
  const mimeType = "audio/wav";

  return {
    audioBase64,
    mimeType,
    audioDataUrl: `data:${mimeType};base64,${audioBase64}`,
    voiceName: resolvedVoice,
  };
}

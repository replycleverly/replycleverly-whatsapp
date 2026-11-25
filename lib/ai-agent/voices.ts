import type { VoiceOption } from "./types";

/**
 * Google Gemini PREBUILT voices.
 *
 * These are the real, fixed voice names exposed by Google's Gemini speech
 * generation (TTS) and the Gemini Live audio-to-audio API via
 * `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`. The `id` here is the
 * exact name to pass to the API; `description` is Google's published one-word
 * characteristic for that voice.
 *
 * Used today by the voice picker + the TTS preview endpoint, and ready for the
 * future Gemini 3.1 Flash Live audio-to-audio build (same voice names).
 */
export const GEMINI_VOICES: VoiceOption[] = [
  // Female
  { id: "Kore", name: "Kore", gender: "female", description: "Firm" },
  { id: "Aoede", name: "Aoede", gender: "female", description: "Breezy" },
  { id: "Leda", name: "Leda", gender: "female", description: "Youthful" },
  { id: "Zephyr", name: "Zephyr", gender: "female", description: "Bright" },
  { id: "Autonoe", name: "Autonoe", gender: "female", description: "Bright" },
  {
    id: "Callirrhoe",
    name: "Callirrhoe",
    gender: "female",
    description: "Easy-going",
  },
  // Male
  { id: "Puck", name: "Puck", gender: "male", description: "Upbeat" },
  { id: "Charon", name: "Charon", gender: "male", description: "Informative" },
  { id: "Fenrir", name: "Fenrir", gender: "male", description: "Excitable" },
  { id: "Orus", name: "Orus", gender: "male", description: "Firm" },
  {
    id: "Enceladus",
    name: "Enceladus",
    gender: "male",
    description: "Breathy",
  },
  { id: "Iapetus", name: "Iapetus", gender: "male", description: "Clear" },
];

/** Default prebuilt voice used when a business has not picked one yet. */
export const DEFAULT_GEMINI_VOICE_ID = "Kore";

/** Look up a voice by its exact Gemini name. */
export function findGeminiVoice(id: string): VoiceOption | null {
  return GEMINI_VOICES.find((voice) => voice.id === id) ?? null;
}

/** True when `id` is a known Gemini prebuilt voice name. */
export function isGeminiVoiceId(id: string): boolean {
  return GEMINI_VOICES.some((voice) => voice.id === id);
}

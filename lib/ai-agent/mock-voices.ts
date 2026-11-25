/**
 * @deprecated The fabricated demo voices were removed. The AI Agent now uses
 * Google's real Gemini prebuilt voices. This file re-exports the real list for
 * back-compat; import from `@/lib/ai-agent/voices` directly in new code.
 */
export {
  GEMINI_VOICES as MOCK_VOICES,
  GEMINI_VOICES,
  DEFAULT_GEMINI_VOICE_ID,
  findGeminiVoice,
  isGeminiVoiceId,
} from "./voices";

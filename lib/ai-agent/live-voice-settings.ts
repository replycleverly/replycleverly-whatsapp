import type { AgentRuntimeConfig } from "@/lib/ai-setup/types";

/**
 * The wizard's "Advanced Voice Settings" panel, resolved into the shapes a Live
 * call actually consumes: Gemini Live enum/millisecond values for the setup
 * frame, and plain seconds/minutes for the client-side watchdogs.
 *
 * Resolved server-side (the /api/ai/live-token response) so the dashboard
 * preview and the embedded widget can't drift apart. Mirrors
 * resolveVoiceSettings in workers/rc-widget-websocket/routes/live-token.ts —
 * keep the two in sync.
 *
 * Two of the six knobs have no Live API equivalent and live elsewhere:
 * `speed` becomes a spoken-pace line in the system instruction
 * (speakingPaceLine), and `popupDelaySeconds` is a widget-boot concern served
 * by the worker's widget-config route.
 */
export type LiveVoiceSettings = {
  /** realtimeInputConfig.activityHandling */
  activityHandling: "START_OF_ACTIVITY_INTERRUPTS" | "NO_INTERRUPTION";
  /** automaticActivityDetection.silenceDurationMs — end-of-turn tolerance. */
  silenceDurationMs: number;
  /**
   * automaticActivityDetection.startOfSpeechSensitivity. APPROXIMATION: the API
   * has no "minimum speech length" knob, so a longer configured minimum maps to
   * the less trigger-happy LOW sensitivity.
   */
  startOfSpeechSensitivity: "START_SENSITIVITY_HIGH" | "START_SENSITIVITY_LOW";
  /** Client watchdog: hang up after this much silence. 0 = never. */
  endSilenceSeconds: number;
  /** Client watchdog: hard cap on call length. 0 = no cap. */
  maxDurationMinutes: number;
};

/** Clamp a config number, falling back when it is missing or unusable. */
function num(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(Math.max(n, min), max);
}

export function resolveLiveVoiceSettings(
  runtime: AgentRuntimeConfig | null | undefined,
): LiveVoiceSettings {
  const voice = runtime?.voice;
  const advanced = voice?.advanced;
  // Defaults mirror defaultAdvancedVoiceSettings() in lib/ai-setup/types.ts.
  const minSilence = num(advanced?.minSilenceSeconds, 0.5, 0, 60);
  const minSpeech = num(advanced?.minSpeechSeconds, 0.35, 0, 60);
  return {
    activityHandling:
      voice?.allowInterruption === false
        ? "NO_INTERRUPTION"
        : "START_OF_ACTIVITY_INTERRUPTS",
    silenceDurationMs: Math.round(minSilence * 1000),
    startOfSpeechSensitivity:
      minSpeech >= 0.5 ? "START_SENSITIVITY_LOW" : "START_SENSITIVITY_HIGH",
    endSilenceSeconds: num(advanced?.endSilenceSeconds, 60, 0, 3600),
    maxDurationMinutes: num(advanced?.maxDurationMinutes, 10, 0, 600),
  };
}

/**
 * Spoken-pace instruction for advanced.speed. Prebuilt Live voices expose no
 * rate parameter, so the only honest lever is the prompt — near-normal speeds
 * say nothing at all rather than nagging the model about a non-difference.
 */
export function speakingPaceLine(
  runtime: AgentRuntimeConfig | null | undefined,
): string | null {
  const speed = num(runtime?.voice?.advanced?.speed, 1, 0.5, 2);
  if (speed <= 0.85)
    return "Speak noticeably slower than usual: unhurried, with clear pauses between sentences.";
  if (speed >= 1.15)
    return "Speak briskly, a little faster than usual, without running words together.";
  return null;
}

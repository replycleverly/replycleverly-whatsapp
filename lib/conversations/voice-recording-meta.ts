/**
 * A voice call's recording, as the chat worker records it on the call's summary
 * message: `messages.metadata.voice_recording = { key, mime_type, file_size,
 * duration_ms }` (workers/rc-widget-websocket/routes/voice-recording.ts).
 *
 * `key` is an object key in the PRIVATE voice bucket. It never reaches the
 * browser — the client only learns that a recording exists and how long it is,
 * and asks the server for a signed link (lib/conversations/voice-recording.ts).
 */
export type VoiceRecordingRef = {
  key: string;
  mimeType: string;
  durationMs: number;
};

/** What the inbox needs to render a player; deliberately without the storage key. */
export type ConversationVoiceRecording = {
  mimeType: string;
  durationMs: number;
};

export function readVoiceRecordingRef(metadata: unknown): VoiceRecordingRef | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = (metadata as Record<string, unknown>).voice_recording;
  if (!raw || typeof raw !== "object") return null;

  const { key, mime_type: mimeType, duration_ms: durationMs } = raw as Record<
    string,
    unknown
  >;
  if (typeof key !== "string" || key.length === 0) return null;

  return {
    key,
    mimeType: typeof mimeType === "string" ? mimeType : "audio/webm",
    durationMs:
      typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
        ? durationMs
        : 0,
  };
}

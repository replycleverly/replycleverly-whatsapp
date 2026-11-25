"use client";

import { useState } from "react";
import { Loader2, Play } from "lucide-react";

import { Button } from "@/components/ui/button";
import { fetchVoiceRecordingLink } from "@/lib/conversations/actions";
import type { ConversationVoiceRecording } from "@/lib/conversations/voice-recording-meta";

type VoiceRecordingPlayerProps = {
  teamId: string;
  conversationId: string;
  messageId: string;
  recording: ConversationVoiceRecording;
};

function formatDuration(durationMs: number): string {
  const total = Math.round(durationMs / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Plays a voice call's recording. The audio lives in a private bucket, so the
 * link is requested from the server only when the agent presses play, and it
 * expires in minutes — if playback fails later (an expired link), the agent
 * simply presses play again for a fresh one.
 */
export function VoiceRecordingPlayer({
  teamId,
  conversationId,
  messageId,
  recording,
}: VoiceRecordingPlayerProps) {
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">(
    "idle",
  );
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setStatus("loading");
    setError(null);
    try {
      const result = await fetchVoiceRecordingLink(
        teamId,
        conversationId,
        messageId,
      );
      if (!result.ok) {
        setError(result.message);
        setStatus("error");
        return;
      }
      setUrl(result.url);
      setStatus("ready");
    } catch {
      setError("Couldn't load the recording. Please try again.");
      setStatus("error");
    }
  }

  if (status === "ready" && url) {
    return (
      <audio
        controls
        autoPlay
        preload="auto"
        src={url}
        className="mt-2 h-9 w-full max-w-[260px]"
        onError={() => {
          setUrl(null);
          setError("The recording link expired. Press play to load it again.");
          setStatus("error");
        }}
      />
    );
  }

  return (
    <div className="mt-2 space-y-1">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={status === "loading"}
        onClick={() => void load()}
      >
        {status === "loading" ? (
          <Loader2 className="animate-spin" />
        ) : (
          <Play />
        )}
        Play call recording
        {recording.durationMs > 0 ? ` · ${formatDuration(recording.durationMs)}` : ""}
      </Button>
      {error && <p className="text-xs opacity-80">{error}</p>}
    </div>
  );
}

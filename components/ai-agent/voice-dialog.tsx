"use client";

import { Check, Loader2, Play, Search, Volume2 } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { GEMINI_VOICES } from "@/lib/ai-agent/voices";
import type { VoiceOption } from "@/lib/ai-agent/types";
import { cn } from "@/lib/utils";

type VoiceDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedVoiceId: string | null;
  voiceSearch: string;
  onVoiceSearchChange: (value: string) => void;
  onSelectVoice: (voice: VoiceOption) => void;
};

export function VoiceDialog({
  open,
  onOpenChange,
  selectedVoiceId,
  voiceSearch,
  onVoiceSearchChange,
  onSelectVoice,
}: VoiceDialogProps) {
  // Which voice id is currently being previewed (loading) and any preview note.
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewNote, setPreviewNote] = useState<string | null>(null);

  const filteredVoices = useMemo(() => {
    const query = voiceSearch.trim().toLowerCase();
    if (!query) return GEMINI_VOICES;
    return GEMINI_VOICES.filter(
      (voice) =>
        voice.name.toLowerCase().includes(query) ||
        voice.description.toLowerCase().includes(query),
    );
  }, [voiceSearch]);

  async function previewVoice(voiceId: string) {
    setPreviewNote(null);
    setPreviewingId(voiceId);
    try {
      const res = await fetch("/api/ai/voice-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceName: voiceId }),
      });
      const data = (await res.json()) as {
        audioDataUrl?: string;
        error?: string;
      };
      if (data.audioDataUrl) {
        const audio = new Audio(data.audioDataUrl);
        await audio.play();
      } else {
        setPreviewNote(data.error ?? "Voice preview is unavailable.");
      }
    } catch {
      setPreviewNote("Voice preview is unavailable.");
    } finally {
      setPreviewingId(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-hidden rounded-[20px] border-border bg-card p-0">
        <DialogHeader className="border-b border-border px-6 py-5">
          <DialogTitle className="font-display text-lg font-bold">
            Select Voice
          </DialogTitle>
          <DialogDescription>
            Choose a natural AI voice for your AI agent. Preview any voice to
            hear a short sample.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-6 py-4">
          <div className="relative">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={voiceSearch}
              onChange={(event) => onVoiceSearchChange(event.target.value)}
              placeholder="Search voices (name or style)..."
              className="dashboard-input pl-9"
            />
          </div>

          {previewNote ? (
            <div className="flex items-center gap-2 rounded-[12px] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
              <Volume2 className="size-3.5 shrink-0" aria-hidden />
              <span>{previewNote}</span>
            </div>
          ) : null}

          {filteredVoices.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-[16px] border border-dashed border-border bg-muted/40 px-6 py-12 text-center">
              <p className="text-sm font-medium text-foreground">
                No voices found
              </p>
              <p className="text-xs text-muted-foreground">
                Try a different search term.
              </p>
            </div>
          ) : (
            <div className="max-h-[50vh] space-y-5 overflow-y-auto pr-1">
              {(["female", "male"] as const).map((gender) => {
                const voicesForGender = filteredVoices.filter(
                  (voice) => voice.gender === gender,
                );
                if (voicesForGender.length === 0) return null;

                return (
                  <div key={gender} className="space-y-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {gender === "female" ? "Female" : "Male"}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {voicesForGender.map((voice) => {
                        const isSelected = selectedVoiceId === voice.id;
                        const isPreviewing = previewingId === voice.id;

                        return (
                          <button
                            key={voice.id}
                            type="button"
                            onClick={() => onSelectVoice(voice)}
                            className={cn(
                              "rounded-[14px] border border-border bg-background p-4 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              isSelected && "border-primary ring-2 ring-ring/30",
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="flex items-center gap-1.5 font-medium text-foreground">
                                  {voice.name}
                                  {isSelected ? (
                                    <Check
                                      className="size-3.5 text-primary"
                                      aria-label="Selected"
                                    />
                                  ) : null}
                                </p>
                                <p className="mt-0.5 text-xs text-muted-foreground">
                                  {voice.description}
                                </p>
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                className="shrink-0"
                                disabled={isPreviewing}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void previewVoice(voice.id);
                                }}
                                aria-label={`Preview ${voice.name}`}
                              >
                                {isPreviewing ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                  <Play className="size-3.5" />
                                )}
                              </Button>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">
              {filteredVoices.length} natural AI voices
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

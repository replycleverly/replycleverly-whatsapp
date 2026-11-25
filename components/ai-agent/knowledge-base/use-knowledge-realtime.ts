"use client";

import { useEffect } from "react";

import { createClient } from "@/lib/supabase/client";

/**
 * Payload broadcast by the Cloud Run extraction service when a knowledge
 * document finishes processing. Sent for BOTH outcomes (SUCCESS / FAILED).
 * Mirrors the payload built in cloud-run/knowledge-doc-handler/modules/notifier.py.
 */
export type KnowledgeDocProcessedPayload = {
  /** SOURCE row id in knowledge_document_chunks. */
  doc_id: string | null;
  job_status: "SUCCESS" | "FAILED" | string;
  title?: string;
  desc?: string;
  chunk_count?: number;
  source_label?: string;
  approval_status?: string;
};

// Channel/event names MUST match the ones the Cloud Run service broadcasts to
// (notifier.py → KNOWLEDGE_NOTIFY_CHANNEL_PREFIX / _SUFFIX / _EVENT). The topic
// is keyed by the uploader's user id: room/<userId>/knowledge_doc_upload.
const CHANNEL_PREFIX = "room";
const CHANNEL_SUFFIX = "knowledge_doc_upload";
const EVENT = "knowledge_doc_processed";

/**
 * Subscribe to the Supabase Realtime broadcast the Cloud Run extraction service
 * sends when a knowledge document finishes processing — replacing the old
 * status poller. `onDocProcessed` fires on every completion event so the caller
 * can refresh its rows (pill flips Indexing → Trained/Failed, content reloads).
 *
 * The callback MUST be stable (wrap in useCallback) — the subscription re-opens
 * whenever its identity changes.
 */
export function useKnowledgeRealtime(
  onDocProcessed: (payload: KnowledgeDocProcessedPayload) => void,
): void {
  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    void (async () => {
      // The broadcast topic is keyed by the uploader's id; resolve it from the
      // authenticated session so no prop threading through the wizard is needed.
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (cancelled || !user) return;

      channel = supabase
        .channel(`${CHANNEL_PREFIX}/${user.id}/${CHANNEL_SUFFIX}`)
        .on("broadcast", { event: EVENT }, (message) => {
          onDocProcessed(
            (message.payload ?? {}) as KnowledgeDocProcessedPayload,
          );
        })
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [onDocProcessed]);
}

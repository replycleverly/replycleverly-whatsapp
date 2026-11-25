import "server-only";

import { getWorkerHttpBaseUrl } from "@/lib/conversations/do-messages";

/**
 * Client for the widget worker's stateless `/ai/answer` endpoint.
 *
 * This is the SAME engine the live embeddable widget runs, so the dashboard test
 * chat mirrors production exactly (same retrieval, same offers, same offer-card
 * markup). The call is server-to-server, authenticated with the platform
 * `RC_API_KEY`; the worker persists nothing and never escalates for this path.
 */

const RC_API_KEY_HEADER = "X-RC-API-KEY";

export type WorkerAnswerHistoryEntry = {
  role: "user" | "assistant";
  content: string;
};

export type WorkerAnswerResult = {
  reply: string;
  usedKnowledge: boolean;
};

/** True when the worker base URL and the shared RC_API_KEY are both configured. */
export function isWorkerAnswerConfigured(): boolean {
  return (
    getWorkerHttpBaseUrl() != null &&
    typeof process.env.RC_API_KEY === "string" &&
    process.env.RC_API_KEY.trim().length > 0
  );
}

/**
 * Ask the worker for an AI reply. Returns null when the worker is unreachable or
 * misconfigured (or returns a non-2xx), so callers can surface a friendly
 * fallback instead of a hard error.
 */
export async function fetchWorkerAnswer(input: {
  teamId: string;
  message: string;
  history: WorkerAnswerHistoryEntry[];
  /**
   * Treat the business's customer-data collection as OFF for this call. Set only
   * by the AI Agent page's test chat, where the owner is testing their own AI
   * and there is no customer whose details could be collected.
   */
  skipDataCollection?: boolean;
}): Promise<WorkerAnswerResult | null> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;

  try {
    const response = await fetch(`${baseUrl}/ai/answer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [RC_API_KEY_HEADER]: apiKey,
      },
      body: JSON.stringify({
        teamId: input.teamId,
        message: input.message,
        history: input.history,
        ...(input.skipDataCollection ? { skipDataCollection: true } : {}),
      }),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error("[worker-answer] worker responded", response.status);
      return null;
    }
    const data = (await response.json()) as {
      reply?: string;
      usedKnowledge?: boolean;
    };
    return {
      reply: typeof data.reply === "string" ? data.reply : "",
      usedKnowledge: Boolean(data.usedKnowledge),
    };
  } catch (error) {
    console.error("[worker-answer] request failed", error);
    return null;
  }
}

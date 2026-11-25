import type { CustomerServiceConfig } from "@/lib/ai-setup/types";

/**
 * Sentiment label coming from upstream sentiment analysis.
 * Treated case-insensitively; "negative" and "angry" are escalation-worthy.
 */
export type EscalationSentiment =
  | "positive"
  | "neutral"
  | "negative"
  | "angry"
  | (string & {});

export interface EvaluateEscalationInput {
  /** Raw customer message text. */
  message: string;
  /** Detected sentiment for the message. */
  sentiment: EscalationSentiment | null | undefined;
  /** Per-business Customer Service configuration. */
  config: CustomerServiceConfig;
}

export interface EvaluateEscalationResult {
  escalate: boolean;
  reason: string;
  matchedWords: string[];
}

const NEGATIVE_SENTIMENTS = new Set(["negative", "angry"]);

/**
 * Pure, side-effect-free escalation evaluator.
 *
 * NOT WIRED INTO THE LIVE RUNTIME, and kept only as a reference implementation.
 * Escalation happens entirely in the chat worker, in two layers:
 *   1. literal trigger words, before any LLM (utils/trigger-words.ts);
 *   2. behaviour judged by the intent engine — complaint intent, legal threats,
 *      sustained anger — gated on `triggersAlerts.frustrationEscalation`
 *      (utils/escalation-detector.ts → buildEscalationRules).
 * Layer 2 is what this file's sentiment branch was meant to approximate; the
 * model reads the message directly, so no separate sentiment input exists.
 *
 * Escalates when:
 *   1. `frustrationEscalation` is enabled AND the sentiment is negative/angry, OR
 *   2. Any configured trigger word appears in the message (case-insensitive,
 *      substring match).
 *
 * No external calls; safe to unit-test and to run inside the runtime engine.
 */
export function evaluateEscalation({
  message,
  sentiment,
  config,
}: EvaluateEscalationInput): EvaluateEscalationResult {
  const triggersAlerts = config?.triggersAlerts;
  const frustrationEscalation = triggersAlerts?.frustrationEscalation ?? false;
  const triggerWords = Array.isArray(triggersAlerts?.triggerWords)
    ? triggersAlerts.triggerWords
    : [];

  const normalizedMessage = (message ?? "").toLowerCase();
  const normalizedSentiment = (sentiment ?? "").toString().trim().toLowerCase();

  const matchedWords = triggerWords
    .map((word) => (word ?? "").trim())
    .filter((word) => word.length > 0)
    .filter((word) => normalizedMessage.includes(word.toLowerCase()));

  const sentimentEscalates =
    frustrationEscalation && NEGATIVE_SENTIMENTS.has(normalizedSentiment);

  if (matchedWords.length > 0) {
    return {
      escalate: true,
      reason: `Trigger word${matchedWords.length > 1 ? "s" : ""} matched: ${matchedWords.join(", ")}`,
      matchedWords,
    };
  }

  if (sentimentEscalates) {
    return {
      escalate: true,
      reason: `Customer sentiment detected as "${normalizedSentiment}"`,
      matchedWords: [],
    };
  }

  return {
    escalate: false,
    reason: "No escalation triggers matched",
    matchedWords: [],
  };
}

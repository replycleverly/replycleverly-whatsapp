import "server-only";

import {
  callDeepSeek,
  callGemini,
  hasDeepSeek,
  hasGemini,
  type ChatMessage,
  type ChatResult,
} from "./providers";

/**
 * Hidden model router. DeepSeek is primary; Gemini is the fallback, triggered by
 * a provider API error or timeout (NOT by second-guessing comprehension). If
 * DeepSeek is unconfigured, Gemini is used directly. Customers never see or
 * choose a model.
 */
export async function routeChat(
  messages: ChatMessage[],
  opts: { temperature?: number } = {},
): Promise<ChatResult> {
  const errors: string[] = [];

  if (hasDeepSeek()) {
    try {
      return await callDeepSeek(messages, opts);
    } catch (err) {
      errors.push(`deepseek:${(err as Error).message}`);
      // fall through to Gemini fallback
    }
  }

  if (hasGemini()) {
    try {
      return await callGemini(messages, opts);
    } catch (err) {
      errors.push(`gemini:${(err as Error).message}`);
    }
  }

  throw new Error(
    errors.length
      ? `all_providers_failed: ${errors.join("; ")}`
      : "no_provider_configured",
  );
}

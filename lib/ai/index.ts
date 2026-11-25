import "server-only";

/** ReplyCleverly AI runtime — public surface.
 *
 * NOTE: customer-chat answer generation is NOT here. The widget worker
 * (workers/rc-widget-websocket) is the single answer engine; dashboard
 * features call it over HTTPS via lib/ai/worker-answer.ts (`/ai/answer`,
 * X-RC-API-KEY auth, unbilled). What remains in lib/ai are the dashboard-side
 * AI features: review replies, retrieval for assist-chat, labels, CSAT
 * helpers, escalation + credit plumbing. */
export { generateReviewReply } from "./review-engine";
export type { ReviewReplyResult } from "./review-engine";
export { escalateConversation, ALERT_FROM } from "./escalation";
export type { EscalationResult } from "./escalation";
export {
  retrieveKnowledge,
  invalidateAnswerCache,
  lookupCachedAnswer,
} from "./retrieval";
export {
  logCreditUsage,
  getCreditsUsedThisMonth,
  hasCreditsRemaining,
} from "./credits";
export { hasAiKeys, hasDeepSeek, hasGemini, hasEmbeddings } from "./providers";
export {
  getAiLabelCandidates,
  aiApplyLabelsToConversation,
} from "./labels";
export type {
  AiLabelCandidate,
  AiSetLabelsResult,
} from "./labels";
export {
  CSAT_THANK_YOU_MESSAGE,
  buildCsatPromptMessage,
  isCsatPending,
  hasCsatRating,
  hasCsatBeenHandled,
  parseCsatRating,
  resolveCsatConfig,
} from "./csat";
export type { CsatState } from "./csat";

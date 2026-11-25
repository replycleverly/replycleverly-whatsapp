import "server-only";

/**
 * The per-business URL GetGabs delivers WhatsApp messages to: the chat worker's
 * team-scoped WhatsApp endpoint, ending in GetGabs' documented slug. Same host
 * rule as the Meta callback URL shown elsewhere: the dedicated webhook base
 * when set, otherwise the worker base (ws/wss converted to http/https).
 * Returns null when neither is configured.
 */
export function getgabsWebhookUrl(teamId: string): string | null {
  const base =
    process.env.NEXT_PUBLIC_CHANNEL_WEBHOOK_BASE_URL ||
    process.env.NEXT_PUBLIC_WEBSOCKET_URL ||
    "";
  const httpBase = base.startsWith("ws://")
    ? base.replace("ws://", "http://")
    : base.startsWith("wss://")
      ? base.replace("wss://", "https://")
      : base;
  const root = httpBase.replace(/\/$/, "");
  if (!root.startsWith("https://")) return null;
  return `${root}/channels/whatsapp/${teamId}/whatsapp-integration/send-message`;
}

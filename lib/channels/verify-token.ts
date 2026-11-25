/**
 * Webhook verify token for Meta channels that the business registers itself.
 *
 * It belongs to the BUSINESS, not to a connection: it is saved on its own
 * (saveChannelVerifyTokenAction) and read by the chat worker's team-scoped
 * handshake (`/channels/<channel>/<teamId>`), so it can be saved and pasted into
 * Meta before any connection exists. Client-safe — no server imports.
 */

/** Channels whose verify token is managed apart from the connection form. */
export const CHANNELS_WITH_TEAM_VERIFY_TOKEN: ReadonlySet<string> = new Set([
  "whatsapp",
]);

export const VERIFY_TOKEN_MIN_LENGTH = 16;
export const VERIFY_TOKEN_MAX_LENGTH = 255;

export function hasTeamVerifyToken(channel: string): boolean {
  return CHANNELS_WITH_TEAM_VERIFY_TOKEN.has(channel);
}

/** The reason a token is unusable, or null. Shared by the form and the server. */
export function verifyTokenProblem(token: string): string | null {
  if (token.length < VERIFY_TOKEN_MIN_LENGTH) {
    return `The verify token must be at least ${VERIFY_TOKEN_MIN_LENGTH} characters. Use Generate for a strong one.`;
  }
  if (token.length > VERIFY_TOKEN_MAX_LENGTH) {
    return `The verify token must be ${VERIFY_TOKEN_MAX_LENGTH} characters or fewer.`;
  }
  if (/\s/.test(token)) {
    return "The verify token can't contain spaces.";
  }
  return null;
}

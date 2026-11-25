/**
 * Comments and stories on social channels are not chats: they are public posts
 * and story reactions, answered by a person, never by the AI.
 *
 * A conversation's reply address (ChannelMeta.to / metadata.threadRef) says which
 * it is: `comment:<id>` for a comment thread (Facebook, Instagram, TikTok) and
 * `story:<sender id>` for an Instagram story reply or mention. Story threads get
 * their own address so a customer's story reactions never merge into their DM
 * chat, which shares the same sender id.
 *
 * The row itself carries the same fact as `conversations.kind` ('message' |
 * 'comment' | 'story', written by channel-intake.ts and read by the dashboard).
 * This address check is what the chat room uses, because it already holds the
 * reply address and needs no database read.
 *
 * No imports, so the Node test runner can load it directly
 * (utils/channel-surface.test.ts).
 */

/** Reply-address prefix marking a comment thread (vs a DM recipient id). */
export const COMMENT_THREAD_PREFIX = 'comment:';

/** Reply-address prefix marking an Instagram story reply / mention thread. */
export const STORY_THREAD_PREFIX = 'story:';

export type PublicSurfaceKind = 'comment' | 'story';

/** Which public surface a reply address belongs to, or null for an ordinary chat. */
export function publicSurfaceOf(address: string | null | undefined): PublicSurfaceKind | null {
	if (!address) return null;
	if (address.startsWith(COMMENT_THREAD_PREFIX)) return 'comment';
	if (address.startsWith(STORY_THREAD_PREFIX)) return 'story';
	return null;
}

/** The DM recipient id inside a story address (a plain id passes through). */
export function storyRecipient(address: string): string {
	return address.startsWith(STORY_THREAD_PREFIX) ? address.slice(STORY_THREAD_PREFIX.length) : address;
}

/**
 * THE rule for whether the AI may answer a conversation on its own. One place,
 * so turning comment replies back on later is a single change (read a setting
 * here) rather than a hunt through the chat room.
 *
 * Comments and stories are answered by a person only, whatever the business's
 * inbox or channel AI settings say. Typing a draft for an agent to edit and send
 * is a different feature (the dashboard's "AI assist") and is not gated here:
 * a human still sends the reply.
 */
export function isAiAllowed(surface: PublicSurfaceKind | null | undefined): boolean {
	return surface !== 'comment' && surface !== 'story';
}

/**
 * Whether the system may post a message of its own (agent-joined notice, "we are
 * connecting you", greetings, away messages, follow-up nudges, ratings, closing
 * lines …) on this conversation. On a comment or story every outbound message is
 * a PUBLIC reply under the customer's post, so only a person's own reply goes out.
 */
export function isAutomatedMessageAllowed(surface: PublicSurfaceKind | null | undefined): boolean {
	return surface !== 'comment' && surface !== 'story';
}

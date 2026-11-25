import "server-only";

import { and, eq, inArray, notInArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { conversations } from "@/lib/db/schema";

/**
 * Comments and stories on social channels (Instagram / Facebook / TikTok) are
 * not chats: they are public posts and story reactions, answered by a person.
 * `conversations.kind` says which: 'message' (a chat), 'comment' or 'story'. The
 * chat worker sets it when it creates the conversation
 * (workers/rc-widget-websocket/utils/channel-intake.ts).
 *
 * They get their own inbox view ("Comments") and stay out of every
 * chat view and count.
 */
export const isSocialSurface = inArray(conversations.kind, ["comment", "story"]);

/** The complement: a conversation that is an ordinary chat. */
export const isNotSocialSurface = notInArray(conversations.kind, [
  "comment",
  "story",
]);

/**
 * A COMMENT is not claimed: it is open to every agent of the team, any of them
 * may reply, and the reply closes it. So the claim / release / AI hand-back
 * actions have nothing to do on one. The inbox hides those controls, and the
 * server actions refuse here too — they are callable directly, and a comment
 * given an owner or handed to the AI would leave the inbox in a state the rest
 * of it does not expect. The wording is what the agent sees, so it names the
 * way things work rather than a rule.
 */
export const COMMENT_REFUSALS = {
  claim:
    "Comments are open to every agent, so there is nothing to claim — just write your reply.",
  release:
    "Comments are not claimed, so there is nothing to release.",
  ai: "Comments are always answered by a person, so the AI cannot take this conversation.",
} as const;

/** True when the conversation is a public comment thread (conversations.kind = 'comment'). */
export async function isCommentConversation(
  teamId: string,
  conversationId: string,
): Promise<boolean> {
  const [row] = await getDb()
    .select({ kind: conversations.kind })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamId),
      ),
    )
    .limit(1);
  return row?.kind === "comment";
}

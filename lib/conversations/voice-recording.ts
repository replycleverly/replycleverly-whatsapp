import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { conversations, messages } from "@/lib/db/schema";
import { presignVoiceRecordingGet } from "@/lib/storage/r2";
import { validateRequestedTeamId } from "@/lib/team/validation";

import { readVoiceRecordingRef } from "./voice-recording-meta";

export type VoiceRecordingLinkResult =
  | { ok: true; url: string; expiresInSeconds: number }
  | { ok: false; message: string; denied?: boolean };

/**
 * A short-lived signed link to one call recording.
 *
 * The bucket is private, so this is the gate: the caller's team access is
 * checked (validateRequestedTeamId), then the message must belong to a
 * conversation of THAT team — the object key is read from the row, never taken
 * from the client, so a caller cannot ask for someone else's audio by name.
 * The permission slug is asserted by the calling server action.
 */
export async function getVoiceRecordingLink(
  teamId: string,
  conversationId: string,
  messageId: string,
): Promise<VoiceRecordingLinkResult> {
  if (!isDbConfigured()) {
    return { ok: false, message: "Call recordings are unavailable right now." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { ok: false, message: teamScope.error, denied: true };
  }

  const [row] = await getDb()
    .select({ metadata: messages.metadata })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      and(
        eq(messages.id, messageId),
        eq(messages.conversationId, conversationId),
        eq(messages.isInternal, false),
        eq(conversations.teamId, teamScope.teamId),
      ),
    )
    .limit(1);

  const recording = row ? readVoiceRecordingRef(row.metadata) : null;
  if (!recording) {
    return { ok: false, message: "This call has no recording." };
  }

  const signed = await presignVoiceRecordingGet(recording.key);
  if (!signed.ok) {
    return { ok: false, message: signed.error };
  }
  return {
    ok: true,
    url: signed.url,
    expiresInSeconds: signed.expiresInSeconds,
  };
}

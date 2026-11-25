"use server";

import { assertPermissionSlug } from "@/lib/access/route-guard";

import {
  getConversationMessage,
  getConversationsPageData,
  markConversationRead,
} from "./queries";
import { getConversationTimeline } from "./timeline";
import { getVoiceRecordingLink } from "./voice-recording";
import type { ConversationStatusFilter, ConversationTab } from "./types";

export async function fetchConversationsPageData(
  teamId: string,
  tab: ConversationTab = "mine",
  statusFilter: ConversationStatusFilter = "all",
  focusConversationId: string | null = null,
) {
  await assertPermissionSlug("conversations.view");
  return getConversationsPageData(teamId, tab, statusFilter, focusConversationId);
}

export async function markConversationAsRead(
  teamId: string,
  conversationId: string,
) {
  await assertPermissionSlug("conversations.view");
  return markConversationRead(teamId, conversationId);
}

/**
 * The Activity timeline for one conversation. Fetched on selection rather than
 * with the list — see lib/conversations/timeline.ts.
 */
export async function fetchConversationTimeline(
  teamId: string,
  conversationId: string,
) {
  await assertPermissionSlug("conversations.view");
  return getConversationTimeline(teamId, conversationId);
}

export async function fetchConversationMessage(
  teamId: string,
  conversationId: string,
  messageId: string,
  agentId: string,
) {
  await assertPermissionSlug("conversations.view");
  return getConversationMessage(teamId, conversationId, messageId, agentId);
}

/**
 * A short-lived signed link to a voice call's recording. Fetched when the agent
 * presses play rather than with the thread, so a link is never minted for audio
 * nobody listens to — and never sits in the page long enough to expire.
 */
export async function fetchVoiceRecordingLink(
  teamId: string,
  conversationId: string,
  messageId: string,
) {
  await assertPermissionSlug("conversations.view");
  return getVoiceRecordingLink(teamId, conversationId, messageId);
}

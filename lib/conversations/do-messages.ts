import "server-only";

/**
 * Server-side reads from the chat worker's ChatRoom Durable Object.
 *
 * Widget ("web") conversations keep their live messages in DO storage and only
 * flush them to Postgres on the idle-timeout alarm, so a message referenced by
 * a WebSocket notification may not exist in Postgres yet. This module fetches
 * such messages straight from the DO using the trusted-server RC API key.
 */

const RC_API_KEY_HEADER = "X-RC-API-KEY";

export type DoMessageAttachment = {
  id: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  fileSize: number;
};

export type DoConversationMessage = {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderType: string;
  content: string;
  createdAt: Date;
  attachments: DoMessageAttachment[];
  /** messages.is_from_native_app, already on the DO copy before it reaches Postgres. */
  isFromNativeApp: boolean;
  metadata: Record<string, unknown>;
};

type DoMessageResponse = {
  ok?: boolean;
  message?: {
    id?: string;
    conversation_id?: string;
    content?: string;
    sender_type?: string;
    sender_id?: string | null;
    created_at?: number | string;
    is_from_native_app?: boolean;
    metadata?: unknown;
    message_attachments?: Array<{
      id?: string;
      file_name?: string;
      file_path?: string;
      mime_type?: string;
      file_size?: number;
      url?: string;
    }>;
  };
};

export function getWorkerHttpBaseUrl(): string | null {
  const baseUrl = process.env.NEXT_PUBLIC_WEBSOCKET_URL;
  if (typeof baseUrl !== "string" || baseUrl.trim().length === 0) {
    return null;
  }

  const trimmed = baseUrl.trim().replace(/\/$/, "");
  if (trimmed.startsWith("ws://")) return trimmed.replace("ws://", "http://");
  if (trimmed.startsWith("wss://")) return trimmed.replace("wss://", "https://");
  return trimmed;
}

function toCreatedAt(value: number | string | undefined): Date | null {
  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export function isDoMessageFetchConfigured(): boolean {
  return (
    getWorkerHttpBaseUrl() != null &&
    typeof process.env.RC_API_KEY === "string" &&
    process.env.RC_API_KEY.trim().length > 0
  );
}

/**
 * Post a trusted (server-to-server) message into the conversation's ChatRoom
 * Durable Object — e.g. the CSAT prompt sent on resolve. The DO persists it,
 * pushes live WebSocket frames to the widget and agent dashboards, and
 * delivers it to the conversation's external channel (WhatsApp, ...) when it
 * has one. Returns the created message id, or null when the worker is not
 * configured or the request fails (callers should fall back to a direct DB
 * insert so the message is never lost).
 */
export async function postTrustedConversationMessage(
  teamId: string,
  conversationId: string,
  content: string,
  sender: "bot" | "user" = "bot",
): Promise<string | null> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;

  try {
    const url = `${baseUrl}/chat/${encodeURIComponent(conversationId)}/messages?team_id=${encodeURIComponent(teamId)}`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [RC_API_KEY_HEADER]: apiKey,
      },
      body: JSON.stringify({ content, sender }),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error(
        "[conversations] Trusted message post failed",
        conversationId,
        response.status,
      );
      return null;
    }
    const payload = (await response.json()) as { message_id?: string };
    return typeof payload.message_id === "string" ? payload.message_id : null;
  } catch (error) {
    console.error(
      "[conversations] Trusted message post errored",
      conversationId,
      error,
    );
    return null;
  }
}

/**
 * Release a conversation's agent assignment in the chat worker
 * (TeamPresence `/presence/{teamId}/release`). The worker clears
 * `assigned_agent_id`, closes the assignment-history row, decrements the
 * agent's live in-memory load, and pings the dispatcher so queued
 * conversations retry immediately. Passing `agentId` guarantees the load
 * decrement even when the assignment row was already cleared in Postgres.
 * Returns false when the worker is not configured or the call fails —
 * callers must then fall back to direct DB updates (the in-memory load
 * self-heals when the agent's presence socket reconnects).
 */
export async function releaseConversationAssignment(
  teamId: string,
  conversationId: string,
  agentId?: string,
): Promise<boolean> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return false;

  try {
    const url = `${baseUrl}/presence/${encodeURIComponent(teamId)}/release`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [RC_API_KEY_HEADER]: apiKey,
      },
      body: JSON.stringify({
        conversation_id: conversationId,
        agent_id: agentId,
      }),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error(
        "[conversations] Worker release failed",
        conversationId,
        response.status,
      );
      return false;
    }
    return true;
  } catch (error) {
    console.error(
      "[conversations] Worker release errored",
      conversationId,
      error,
    );
    return false;
  }
}

/**
 * Put a conversation (back) into the team's waiting queue in the chat worker.
 *
 * This is what starts the wait window that ends in a support ticket if nobody
 * claims it, and it is also what alerts the team's agents — the dispatcher
 * broadcasts the queued alert for every enqueue, whatever triggered it.
 *
 * Best-effort: on failure the conversation is still marked queued in Postgres
 * and still shows up in the Unassigned inbox; it just has no wait timer.
 */
export async function enqueueConversationForClaim(
  teamId: string,
  conversationId: string,
  reason?: string | null,
): Promise<boolean> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return false;

  try {
    const url = `${baseUrl}/queue/${encodeURIComponent(teamId)}/enqueue`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [RC_API_KEY_HEADER]: apiKey,
      },
      body: JSON.stringify({
        conversationId,
        teamId,
        escalatedAt: Date.now(),
        ...(reason
          ? {
              escalationMetadata: {
                updated_summary: reason,
                reason,
                confidence: 1,
              },
            }
          : {}),
      }),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error(
        "[conversations] Worker enqueue failed",
        conversationId,
        response.status,
      );
      return false;
    }
    return true;
  } catch (error) {
    console.error(
      "[conversations] Worker enqueue errored",
      conversationId,
      error,
    );
    return false;
  }
}

/**
 * Drop a conversation's waiting-queue entry (it was claimed). Best-effort: the
 * queue watchdog also reaps claimed conversations on its next pass, so a failure
 * here costs at most one check interval and never mis-times a claimed chat.
 */
export async function cancelConversationQueueEntry(
  teamId: string,
  conversationId: string,
): Promise<boolean> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return false;

  try {
    const url = `${baseUrl}/queue/${encodeURIComponent(teamId)}/cancel`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [RC_API_KEY_HEADER]: apiKey,
      },
      body: JSON.stringify({ conversationId }),
      cache: "no-store",
    });
    return response.ok;
  } catch (error) {
    console.error(
      "[conversations] Worker queue cancel errored",
      conversationId,
      error,
    );
    return false;
  }
}

/**
 * Tell every connected agent of the team a conversation was resolved, so it
 * leaves their open list live. A comment is visible to the whole inbox, so a
 * colleague's Resolve must not leave it sitting in everyone else's list until
 * they refresh. Best-effort: Postgres already holds the new status.
 */
export async function broadcastConversationResolved(
  teamId: string,
  conversationId: string,
  source: string,
): Promise<boolean> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return false;

  try {
    const response = await fetch(
      `${baseUrl}/presence/${encodeURIComponent(teamId)}/notify_conversation_resolved`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [RC_API_KEY_HEADER]: apiKey,
        },
        body: JSON.stringify({ conversation_id: conversationId, source }),
        cache: "no-store",
      },
    );
    return response.ok;
  } catch (error) {
    console.error(
      "[conversations] Worker resolved broadcast errored",
      conversationId,
      error,
    );
    return false;
  }
}

/**
 * Tell the customer's chat that an agent has joined (system message + agent
 * presence), after an agent claims the conversation. Best-effort.
 */
export async function notifyConversationAgentAssigned(
  teamId: string,
  conversationId: string,
  agentId: string,
): Promise<boolean> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) return false;

  try {
    const url = `${baseUrl}/chat/${encodeURIComponent(conversationId)}/assignment-event?team_id=${encodeURIComponent(teamId)}`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [RC_API_KEY_HEADER]: apiKey,
      },
      body: JSON.stringify({ type: "assigned", agentId }),
      cache: "no-store",
    });
    return response.ok;
  } catch (error) {
    console.error(
      "[conversations] Worker assignment-event errored",
      conversationId,
      error,
    );
    return false;
  }
}

/**
 * Fetch a single message from the conversation's ChatRoom Durable Object.
 * Returns null when the worker is not configured, the message is not in DO
 * storage (e.g. already flushed to Postgres), or the request fails.
 */
export async function getConversationMessageFromDO(
  teamId: string,
  conversationId: string,
  messageId: string,
): Promise<DoConversationMessage | null> {
  const baseUrl = getWorkerHttpBaseUrl();
  const apiKey = process.env.RC_API_KEY?.trim();
  if (!baseUrl || !apiKey) {
    return null;
  }

  try {
    const url = `${baseUrl}/chat/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}?team_id=${encodeURIComponent(teamId)}`;
    const response = await fetch(url, {
      method: "GET",
      headers: { [RC_API_KEY_HEADER]: apiKey },
      cache: "no-store",
    });

    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as DoMessageResponse;
    const message = payload.message;
    if (
      !payload.ok ||
      !message ||
      typeof message.id !== "string" ||
      typeof message.content !== "string" ||
      typeof message.sender_type !== "string"
    ) {
      return null;
    }

    const createdAt = toCreatedAt(message.created_at);
    if (!createdAt) {
      return null;
    }

    const attachments: DoMessageAttachment[] = (
      message.message_attachments ?? []
    ).flatMap((attachment) => {
      if (typeof attachment.id !== "string") return [];
      return [
        {
          id: attachment.id,
          fileName: attachment.file_name ?? "attachment",
          filePath: attachment.url ?? attachment.file_path ?? "",
          mimeType: attachment.mime_type ?? "application/octet-stream",
          fileSize: attachment.file_size ?? 0,
        },
      ];
    });

    return {
      id: message.id,
      conversationId: message.conversation_id ?? conversationId,
      senderId: message.sender_id ?? null,
      senderType: message.sender_type,
      content: message.content,
      createdAt,
      attachments,
      isFromNativeApp: message.is_from_native_app === true,
      metadata:
        message.metadata &&
        typeof message.metadata === "object" &&
        !Array.isArray(message.metadata)
          ? (message.metadata as Record<string, unknown>)
          : {},
    };
  } catch {
    return null;
  }
}

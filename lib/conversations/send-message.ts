export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export type SendConversationMessageParams = {
  teamId: string;
  accessToken: string;
  agentId: string;
  conversationId: string;
  content?: string;
  file?: File;
};

export type SendConversationMessageResult =
  | { ok: true; messageId?: string }
  | { ok: false; message: string };

function getSendMessageUrl(teamId: string): string | null {
  const baseUrl = process.env.NEXT_PUBLIC_WEBSOCKET_URL;
  if (typeof baseUrl !== "string" || baseUrl.trim().length === 0) {
    return null;
  }

  const baseUrlFormatted = baseUrl.startsWith("ws://")
    ? baseUrl.replace("ws://", "http://")
    : baseUrl.startsWith("wss://")
      ? baseUrl.replace("wss://", "https://")
      : baseUrl;

  return `${baseUrlFormatted}/presence/${teamId}/send_message_to_user`;
}

function parseMessageId(payload: {
  messageId?: string;
  message_id?: string;
  id?: string;
  message?: { id?: string; messageId?: string; message_id?: string };
}): string | undefined {
  return (
    payload.messageId ??
    payload.message_id ??
    payload.message?.messageId ??
    payload.message?.message_id ??
    payload.message?.id ??
    (typeof payload.id === "string" ? payload.id : undefined)
  );
}

export async function sendConversationMessage({
  teamId,
  accessToken,
  agentId,
  conversationId,
  content,
  file,
}: SendConversationMessageParams): Promise<SendConversationMessageResult> {
  const trimmedContent = content?.trim() ?? "";

  if (!trimmedContent && !file) {
    return { ok: false, message: "Enter a message or attach a file." };
  }

  if (file && file.size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, message: "File must be 10 MB or smaller." };
  }

  const url = getSendMessageUrl(teamId);
  if (!url) {
    return { ok: false, message: "WebSocket URL is not configured." };
  }

  try {
    const headers = new Headers();
    headers.set("Authorization", `Bearer ${accessToken}`);

    let body: BodyInit;
    if (file) {
      const form = new FormData();
      form.append("agentId", agentId);
      form.append("conversationId", conversationId);
      if (trimmedContent) {
        form.append("content", trimmedContent);
      }
      form.append("file", file);
      body = form;
    } else {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify({
        agentId,
        conversationId,
        content: trimmedContent,
      });
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
    });

    if (!response.ok) {
      let message = `Failed to send message (${response.status}).`;
      try {
        const payload = (await response.json()) as {
          message?: string;
          error?: string;
        };
        message = payload.message ?? payload.error ?? message;
      } catch {
        // Keep default message when response is not JSON.
      }
      return { ok: false, message };
    }

    try {
      const payload = (await response.json()) as {
        messageId?: string;
        message_id?: string;
        id?: string;
        message?: { id?: string; messageId?: string; message_id?: string };
      };
      return { ok: true, messageId: parseMessageId(payload) };
    } catch {
      return { ok: true };
    }
  } catch {
    return { ok: false, message: "Unable to send message. Please try again." };
  }
}

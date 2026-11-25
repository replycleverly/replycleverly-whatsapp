"use client";

/**
 * Knowledge Base — AI Assist tab: the guidance chat (teach-the-AI). Owns all
 * chat state.
 */

import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  buildTextPdfBlob,
  CHAT_WELCOME,
  downloadBlob,
  type ChatMessage,
} from "./kb-utils";

export function AiAssistSection() {
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    CHAT_WELCOME,
  ]);
  const [chatInput, setChatInput] = useState("");
  const [isSendingChat, setIsSendingChat] = useState(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatMessages, isSendingChat]);

  /**
   * Export the current conversation as a PDF holding the plain-text transcript
   * (`You: …` / `AI: …` lines), generated client-side with no external library.
   */
  function exportChat() {
    const transcript = chatMessages
      .map((msg) => `${msg.role === "user" ? "You" : "AI"}: ${msg.content}`)
      .join("\n\n");
    const blob = buildTextPdfBlob(transcript);
    downloadBlob("ai-assist-chat.pdf", blob);
  }

  async function sendChatMessage(text: string) {
    const message = text.trim();
    if (!message || isSendingChat) return;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: message,
    };
    const history = chatMessages
      .filter((m) => m.id !== "welcome")
      .map((m) => ({ role: m.role, content: m.content }));
    setChatMessages((prev) => [...prev, userMsg]);
    setChatInput("");
    setIsSendingChat(true);
    try {
      const res = await fetch("/api/ai/assist-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history }),
      });
      const data = (await res.json()) as {
        reply?: string;
        error?: string;
        saved?: boolean;
        savedGuardrail?: boolean;
        conflict?: boolean;
        conflictsWith?: string;
      };
      const reply =
        data.reply ??
        "Sorry, I couldn't generate a response right now. Please try again.";
      setChatMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: reply,
          saved: data.saved === true,
          savedGuardrail: data.savedGuardrail === true,
          conflict: data.conflict === true,
          conflictsWith:
            typeof data.conflictsWith === "string"
              ? data.conflictsWith
              : undefined,
        },
      ]);
    } catch {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content:
            "I had trouble reaching the AI service just now. Please try again in a moment.",
        },
      ]);
    } finally {
      setIsSendingChat(false);
    }
  }

  return (
    <div>
      {/* Chat window */}
      <div
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border)",
          borderRadius: 16,
          overflow: "hidden",
        }}
      >
        {/* Chat header */}
        <div
          style={{
            padding: "13px 18px",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            gap: 12,
            background: "var(--bg-panel)",
          }}
        >
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              background: "var(--accent)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <i
              className="ti ti-sparkles"
              style={{ fontSize: 17, color: "var(--accent-fg)" }}
              aria-hidden
            />
          </div>
          <div>
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 700,
                color: "var(--text-primary)",
                fontFamily: "'Bricolage Grotesque', sans-serif",
              }}
            >
              AI Assistant
            </div>
            <div
              style={{
                fontSize: 13,
                color: "var(--success)",
                display: "flex",
                alignItems: "center",
                gap: 5,
                marginTop: 1,
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  background: "var(--success)",
                  borderRadius: "50%",
                  display: "inline-block",
                }}
              />{" "}
              Online &amp; Ready
            </div>
          </div>
          <button
            type="button"
            className="btn-secondary"
            style={{
              marginLeft: "auto",
              fontSize: 13,
              padding: "6px 12px",
            }}
            onClick={exportChat}
          >
            <i
              className="ti ti-download"
              style={{ fontSize: 13 }}
              aria-hidden
            />{" "}
            Export Chat
          </button>
        </div>

        {/* Messages area */}
        <div
          ref={chatScrollRef}
          style={{
            height: 380,
            overflowY: "auto",
            padding: "18px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 14,
            background: "var(--bg-body)",
          }}
        >
          {chatMessages.map((msg) =>
            msg.role === "assistant" ? (
              <div
                key={msg.id}
                className="biz-chat-ai-msg"
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                }}
              >
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 9,
                    background: "var(--accent)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    marginTop: 2,
                  }}
                >
                  <i
                    className="ti ti-sparkles"
                    style={{ fontSize: 14, color: "var(--accent-fg)" }}
                    aria-hidden
                  />
                </div>
                <div style={{ maxWidth: "85%", minWidth: 0 }}>
                  <div
                    style={
                      msg.conflict
                        ? {
                            background: "rgba(255,184,0,0.10)",
                            border: "1px solid var(--accent-border)",
                            borderRadius: "4px 14px 14px 14px",
                            padding: "12px 15px",
                            fontSize: 13,
                            color: "var(--text-body)",
                            lineHeight: 1.7,
                            whiteSpace: "pre-wrap",
                          }
                        : {
                            background: "var(--bg-elevated)",
                            border: "1px solid var(--border)",
                            borderRadius: "4px 14px 14px 14px",
                            padding: "12px 15px",
                            fontSize: 13,
                            color: "var(--text-body)",
                            lineHeight: 1.7,
                            whiteSpace: "pre-wrap",
                          }
                    }
                  >
                    {msg.conflict ? (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          marginBottom: 8,
                          fontWeight: 700,
                          color: "var(--accent)",
                          fontSize: 12.5,
                          textTransform: "uppercase",
                          letterSpacing: ".04em",
                        }}
                      >
                        <i
                          className="ti ti-alert-triangle"
                          style={{ fontSize: 14 }}
                          aria-hidden
                        />{" "}
                        Conflict with your knowledge base
                      </div>
                    ) : null}
                    {msg.content}
                    {msg.conflict && msg.conflictsWith ? (
                      <div
                        style={{
                          marginTop: 10,
                          padding: "9px 12px",
                          background: "var(--bg-body)",
                          border: "1px solid var(--accent-border)",
                          borderRadius: 8,
                          fontSize: 12.5,
                          color: "var(--text-body)",
                        }}
                      >
                        <span
                          style={{
                            fontWeight: 700,
                            color: "var(--text-muted)",
                          }}
                        >
                          Existing detail:
                        </span>{" "}
                        {msg.conflictsWith}
                      </div>
                    ) : null}
                    {msg.conflict ? (
                      <div
                        style={{
                          marginTop: 8,
                          fontSize: 12.5,
                          fontStyle: "italic",
                          color: "var(--text-muted)",
                        }}
                      >
                        Nothing was saved. Resolve this by updating the
                        knowledge base (Text or FAQs tab) before teaching this
                        again.
                      </div>
                    ) : null}
                  </div>
                  {msg.saved ? (
                    <div
                      style={{
                        marginTop: 5,
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 12,
                        color: "var(--success)",
                        fontWeight: 600,
                      }}
                    >
                      <i
                        className="ti ti-circle-check"
                        style={{ fontSize: 13 }}
                        aria-hidden
                      />{" "}
                      Saved to the AI&apos;s memory
                    </div>
                  ) : null}
                  {msg.savedGuardrail ? (
                    <div
                      style={{
                        marginTop: 5,
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 12,
                        color: "var(--success)",
                        fontWeight: 600,
                      }}
                    >
                      <i
                        className="ti ti-shield-check"
                        style={{ fontSize: 13 }}
                        aria-hidden
                      />{" "}
                      Saved as an AI guardrail
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div
                key={msg.id}
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                }}
              >
                <div
                  style={{
                    background: "var(--accent)",
                    color: "var(--accent-fg)",
                    borderRadius: "14px 4px 14px 14px",
                    padding: "12px 15px",
                    maxWidth: "85%",
                    fontSize: 13,
                    lineHeight: 1.7,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {msg.content}
                </div>
              </div>
            ),
          )}
          {isSendingChat && (
            <div
              className="biz-chat-ai-msg"
              style={{ display: "flex", gap: 10, alignItems: "flex-start" }}
            >
              <div
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 9,
                  background: "var(--accent)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  marginTop: 2,
                }}
              >
                <i
                  className="ti ti-sparkles"
                  style={{ fontSize: 14, color: "var(--accent-fg)" }}
                  aria-hidden
                />
              </div>
              <div
                style={{
                  background: "var(--bg-elevated)",
                  border: "1px solid var(--border)",
                  borderRadius: "4px 14px 14px 14px",
                  padding: "12px 15px",
                  fontSize: 13,
                  color: "var(--text-muted)",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Loader2 className="size-3.5 animate-spin" aria-hidden />{" "}
                Thinking…
              </div>
            </div>
          )}
        </div>

        {/* Input area */}
        <div
          style={{
            padding: "12px 14px",
            borderTop: "1px solid var(--border)",
            display: "flex",
            gap: 10,
            alignItems: "flex-end",
            background: "var(--bg-panel)",
          }}
        >
          <textarea
            className="form-input"
            rows={2}
            value={chatInput}
            onChange={(event) => setChatInput(event.target.value)}
            placeholder="Ask anything… (Enter to send, Shift+Enter for new line)"
            style={{
              flex: 1,
              resize: "none",
              minHeight: 48,
              maxHeight: 130,
              fontSize: 13,
              lineHeight: 1.6,
              borderRadius: 10,
              padding: "12px 14px",
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void sendChatMessage(chatInput);
              }
            }}
          />
          <button
            type="button"
            className="btn-accent"
            style={{
              width: 44,
              height: 44,
              borderRadius: 10,
              padding: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
            disabled={isSendingChat}
            onClick={() => void sendChatMessage(chatInput)}
            aria-label="Send message"
          >
            {isSendingChat ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <i
                className="ti ti-send-2"
                style={{ fontSize: 17 }}
                aria-hidden
              />
            )}
          </button>
        </div>
      </div>

    </div>
  );
}

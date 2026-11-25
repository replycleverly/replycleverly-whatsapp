"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { createTicketAction } from "@/lib/tickets/actions";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FAQ_SECTIONS,
  HELP_CATEGORIES,
  type FaqItem,
  type HelpCategory,
} from "./faq-data";

type CategoryFilter = HelpCategory | "all";

type UiPriority = "low" | "medium" | "high" | "urgent";
type TicketPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

const PRIORITY_MAP: Record<UiPriority, TicketPriority> = {
  low: "LOW",
  medium: "MEDIUM",
  high: "HIGH",
  urgent: "URGENT",
};

/* Chip = the visible sibling of a hidden radio; peer-checked drives the
   selected tint. Colors match the legacy hc-p-* palette. */
const PRIORITY_CHIP_BASE =
  "inline-block cursor-pointer rounded-full border-[1.5px] px-3 py-[5px] text-[13px] font-semibold transition-all";
const PRIORITY_OPTIONS: { value: UiPriority; label: string; chip: string }[] = [
  {
    value: "low",
    label: "Low",
    chip: "border-border bg-surface-input text-content-muted peer-checked:bg-[rgba(107,114,128,0.15)] peer-checked:border-[var(--text-muted)]",
  },
  {
    value: "medium",
    label: "Medium",
    chip: "border-border bg-surface-input text-[#F59E0B] peer-checked:bg-[rgba(245,158,11,0.12)] peer-checked:border-[#F59E0B]",
  },
  {
    value: "high",
    label: "High",
    chip: "border-border bg-surface-input text-[#EF4444] peer-checked:bg-[rgba(239,68,68,0.12)] peer-checked:border-[#EF4444]",
  },
  {
    value: "urgent",
    label: "Urgent",
    chip: "border-border bg-surface-input text-[#A855F7] peer-checked:bg-[rgba(168,85,247,0.12)] peer-checked:border-[#A855F7]",
  },
];

const TICKET_CATEGORIES = [
  "Getting Started",
  "Billing & Plans",
  "AI & Knowledge Base",
  "Integrations",
  "Account & Security",
  "Bug / Technical Issue",
  "Feature Request",
  "Other",
];

type FormState = {
  name: string;
  email: string;
  category: string;
  subject: string;
  description: string;
  priority: UiPriority;
};

function emptyForm(name: string, email: string): FormState {
  return {
    name,
    email,
    category: "",
    subject: "",
    description: "",
    priority: "low",
  };
}

type ChatRole = "user" | "assistant";
type ChatMessage = { role: ChatRole; content: string };

const CHAT_INTRO: ChatMessage = {
  role: "assistant",
  content:
    "Hi! I'm ReplyCleverly AI. Ask me anything about using ReplyCleverly — setting up your AI agent, the Knowledge Base, credits & plans, channels, integrations, or your account. How can I help?",
};

type HelpChatResponse = { reply?: string; error?: string };

export function HelpCenterContent({
  defaultName,
  defaultEmail,
}: {
  defaultName: string;
  defaultEmail: string;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<FormState>(() =>
    emptyForm(defaultName, defaultEmail),
  );
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isPending, startTransition] = useTransition();

  // ── AI help chat state ──
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([CHAT_INTRO]);
  const [chatInput, setChatInput] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatMessages, chatSending]);

  async function sendChat() {
    const text = chatInput.trim();
    if (!text || chatSending) return;

    setChatError(null);
    const nextMessages: ChatMessage[] = [
      ...chatMessages,
      { role: "user", content: text },
    ];
    setChatMessages(nextMessages);
    setChatInput("");
    setChatSending(true);

    // Send a short history (exclude the canned intro and the just-added message).
    const history = chatMessages
      .filter((m) => m !== CHAT_INTRO)
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    try {
      const res = await fetch("/api/help-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, history }),
      });

      if (!res.ok) {
        throw new Error(`request_failed_${res.status}`);
      }

      const data = (await res.json()) as HelpChatResponse;
      const reply = data.reply?.trim();
      if (!reply) {
        throw new Error("empty_reply");
      }
      setChatMessages((prev) => [...prev, { role: "assistant", content: reply }]);
    } catch {
      setChatError(
        "Sorry — I couldn't reach the assistant. Please try again, or raise a ticket below.",
      );
    } finally {
      setChatSending(false);
    }
  }

  function handleChatKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendChat();
    }
  }

  const query = search.trim().toLowerCase();

  const filteredSections = useMemo(() => {
    return FAQ_SECTIONS.map((section) => {
      if (category !== "all" && section.category !== category) {
        return { ...section, items: [] as FaqItem[] };
      }
      const items = query
        ? section.items.filter(
            (it) =>
              it.question.toLowerCase().includes(query) ||
              it.answerText.toLowerCase().includes(query),
          )
        : section.items;
      return { ...section, items };
    }).filter((section) => section.items.length > 0);
  }, [category, query]);

  const hasResults = filteredSections.length > 0;

  function toggle(key: string) {
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function clearSearch() {
    setSearch("");
  }

  function openModal() {
    setError(null);
    setSubmitted(false);
    setForm(emptyForm(defaultName, defaultEmail));
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
  }

  function handleSubmit() {
    setError(null);

    if (!form.name.trim()) {
      setError("Please enter your name.");
      return;
    }
    if (!form.email.trim()) {
      setError("Please enter your email address.");
      return;
    }
    if (!form.category) {
      setError("Please select a category.");
      return;
    }
    if (!form.subject.trim()) {
      setError("Please enter a subject.");
      return;
    }
    if (!form.description.trim()) {
      setError("Please enter a description.");
      return;
    }

    const description = [
      form.description.trim(),
      "",
      "—",
      `Category: ${form.category}`,
      `Submitted by: ${form.name.trim()} <${form.email.trim()}>`,
    ].join("\n");

    startTransition(async () => {
      const result = await createTicketAction({
        subject: form.subject.trim(),
        description,
        priority: PRIORITY_MAP[form.priority],
        source: "help-center",
      });

      if ("error" in result) {
        setError(result.error);
        return;
      }

      setSubmitted(true);
      setForm(emptyForm(defaultName, defaultEmail));
    });
  }

  return (
    <div id="page-helpcenter">
      <div className="page-header">
        <div className="page-title">Help Center</div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            type="button"
            className="btn-primary"
            onClick={openModal}
            style={{ gap: 6 }}
          >
            <i className="ti ti-ticket" style={{ fontSize: 14 }} /> Raise a
            Ticket
          </button>
        </div>
      </div>

      <div className="page-body" style={{ paddingBottom: 60 }}>
          {/* Hero search */}
          <div className="mb-5 rounded-2xl border border-border bg-gradient-to-br from-[#F8FAFC] to-[#EEF2FF] px-8 pb-8 pt-9 text-center dark:from-surface-elevated dark:to-surface-input">
            <div className="mb-1.5 font-display text-2xl font-bold text-content-primary">
              How can we help you?
            </div>
            <div className="mb-5 text-[13.5px] text-content-muted">
              Search our knowledge base or browse categories below
            </div>
            <div className="relative mx-auto max-w-[520px]">
              <i
                className="ti ti-search"
                style={{
                  position: "absolute",
                  left: 14,
                  top: "50%",
                  transform: "translateY(-50%)",
                  fontSize: 16,
                  color: "var(--text-muted)",
                }}
              />
              <input
                className="w-full rounded-[10px] border-[1.5px] border-border bg-white px-10 py-[11px] text-[13.5px] text-content-primary outline-none transition-colors focus:border-[var(--accent)] dark:bg-surface-body"
                type="text"
                placeholder="Search questions, topics, keywords…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search.length > 0 && (
                <span
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-sm leading-none text-content-muted hover:text-content-body"
                  onClick={clearSearch}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") clearSearch();
                  }}
                >
                  <i className="ti ti-x" />
                </span>
              )}
            </div>
          </div>

          {/* Category chips */}
          <div className="mb-6 flex flex-wrap gap-2" id="hcCats">
            {HELP_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`inline-flex cursor-pointer items-center gap-[5px] rounded-full border-[1.5px] px-[13px] py-1.5 text-[13.5px] transition-all ${
                  category === cat.id
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                    : "border-border bg-surface-elevated font-medium text-content-medium hover:border-[var(--accent)] hover:bg-[var(--accent-softest)] hover:text-[var(--accent)]"
                }`}
                onClick={() => setCategory(cat.id)}
              >
                <i className={`ti ${cat.icon}`} /> {cat.label}
              </button>
            ))}
          </div>

          {/* FAQ Sections */}
          <div id="hcFaqContainer">
            {filteredSections.map((section) => (
              <div
                className="mb-7"
                data-cat={section.category}
                key={section.category}
              >
                <div className="mb-2.5 flex items-center gap-[7px] font-display text-[15px] font-bold text-content-body [&_i]:text-base [&_i]:text-[var(--accent)]">
                  <i className={`ti ${section.icon}`} /> {section.title}
                </div>

                {section.items.map((item) => {
                  const key = `${section.category}::${item.question}`;
                  const isOpen = openKeys.has(key);
                  const answerId = `hc-faq-a-${section.category}-${item.question}`
                    .replace(/[^a-zA-Z0-9_-]/g, "-")
                    .toLowerCase();
                  return (
                    <div
                      className="mb-1.5 overflow-hidden rounded-[10px] border border-border bg-white dark:bg-surface-elevated"
                      key={key}
                    >
                      <button
                        type="button"
                        className={`flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left text-[13.5px] font-medium transition-colors ${
                          isOpen
                            ? "bg-surface-hover text-[var(--accent)]"
                            : "text-content-primary hover:bg-surface-hover"
                        }`}
                        aria-expanded={isOpen}
                        aria-controls={answerId}
                        onClick={() => toggle(key)}
                      >
                        <span>{item.question}</span>
                        <i
                          className={`ti ti-chevron-down shrink-0 text-sm transition-transform duration-200 ${
                            isOpen
                              ? "rotate-180 text-[var(--accent)]"
                              : "text-content-muted"
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <div
                          id={answerId}
                          className="border-t border-border px-4 pb-4 text-sm leading-7 text-content-body [&_code]:rounded [&_code]:bg-surface-input [&_code]:px-[5px] [&_code]:py-px [&_code]:text-[11.5px] [&_li]:mb-1 [&_ol]:mb-2 [&_ol]:pl-5 [&_p:last-child]:mb-0 [&_p]:mb-2 [&_strong]:text-content-primary [&_ul]:mb-2 [&_ul]:pl-5"
                        >
                          {item.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}

            {/* No results */}
            {!hasResults && (
              <div
                id="hcNoResults"
                style={{ textAlign: "center", padding: "60px 20px" }}
              >
                <i
                  className="ti ti-search-off"
                  style={{
                    fontSize: 40,
                    color: "var(--text-dim)",
                    marginBottom: 12,
                    display: "block",
                  }}
                />
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 600,
                    color: "var(--text-medium)",
                    marginBottom: 6,
                  }}
                >
                  No results found
                </div>
                <div
                  style={{ fontSize: 13, color: "var(--text-muted)" }}
                >
                  Try different keywords or{" "}
                  <button
                    type="button"
                    onClick={clearSearch}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--accent)",
                      cursor: "pointer",
                      fontSize: 13,
                      fontFamily: "inherit",
                      fontWeight: 600,
                    }}
                  >
                    clear the search
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Ask ReplyCleverly AI — help chat */}
          <div
            id="hcAiChat"
            style={{
              marginTop: 28,
              background: "var(--surface, var(--card, #fff))",
              border: "1px solid var(--border, rgba(0,0,0,0.08))",
              borderRadius: 14,
              overflow: "hidden",
              boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
            }}
          >
            {/* Header */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "16px 18px",
                borderBottom: "1px solid var(--border, rgba(0,0,0,0.08))",
              }}
            >
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  display: "grid",
                  placeItems: "center",
                  background:
                    "linear-gradient(135deg, var(--accent, #6366f1), var(--accent-2, #8b5cf6))",
                  color: "#fff",
                  flexShrink: 0,
                }}
              >
                <i className="ti ti-sparkles" style={{ fontSize: 18 }} />
              </div>
              <div>
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 700,
                    color: "var(--text-primary)",
                  }}
                >
                  Ask ReplyCleverly AI
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                  Instant answers about using ReplyCleverly
                </div>
              </div>
            </div>

            {/* Message list */}
            <div
              ref={chatScrollRef}
              style={{
                maxHeight: 360,
                minHeight: 200,
                overflowY: "auto",
                padding: "16px 18px",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              {chatMessages.map((m, i) => (
                <div
                  key={i}
                  style={{
                    alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                    maxWidth: "82%",
                    padding: "10px 13px",
                    borderRadius: 12,
                    fontSize: 13.5,
                    lineHeight: 1.6,
                    whiteSpace: "pre-wrap",
                    color:
                      m.role === "user"
                        ? "#fff"
                        : "var(--text-primary)",
                    background:
                      m.role === "user"
                        ? "var(--accent, #6366f1)"
                        : "var(--surface-2, rgba(0,0,0,0.04))",
                    border:
                      m.role === "user"
                        ? "none"
                        : "1px solid var(--border, rgba(0,0,0,0.06))",
                  }}
                >
                  {m.content}
                </div>
              ))}

              {chatSending && (
                <div
                  style={{
                    alignSelf: "flex-start",
                    padding: "10px 13px",
                    borderRadius: 12,
                    background: "var(--surface-2, rgba(0,0,0,0.04))",
                    border: "1px solid var(--border, rgba(0,0,0,0.06))",
                    display: "flex",
                    gap: 5,
                    alignItems: "center",
                  }}
                  aria-label="ReplyCleverly AI is typing"
                >
                  {[0, 1, 2].map((d) => (
                    <span
                      key={d}
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: "var(--text-muted)",
                        opacity: 0.5,
                        animation: `hcTyping 1s ${d * 0.15}s infinite ease-in-out`,
                      }}
                    />
                  ))}
                </div>
              )}
            </div>

            {chatError && (
              <div
                style={{
                  fontSize: 12.5,
                  color: "var(--danger, #ef4444)",
                  padding: "0 18px 8px",
                }}
              >
                {chatError}
              </div>
            )}

            {/* Input */}
            <div
              style={{
                display: "flex",
                gap: 8,
                padding: "12px 14px",
                borderTop: "1px solid var(--border, rgba(0,0,0,0.08))",
              }}
            >
              <input
                className="form-input"
                type="text"
                placeholder="Ask about setup, credits, integrations…"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={handleChatKeyDown}
                disabled={chatSending}
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="btn-primary"
                onClick={() => void sendChat()}
                disabled={chatSending || chatInput.trim().length === 0}
                style={{ gap: 6, whiteSpace: "nowrap" }}
              >
                <i className="ti ti-send" style={{ fontSize: 13 }} />
                {chatSending ? "Thinking…" : "Send"}
              </button>
            </div>

            <style>{`
              @keyframes hcTyping {
                0%, 60%, 100% { transform: translateY(0); opacity: 0.4; }
                30% { transform: translateY(-3px); opacity: 0.9; }
              }
            `}</style>
          </div>

          {/* Raise a Ticket CTA */}
          <div
            className="mt-2 flex flex-col items-start gap-4 rounded-[14px] border-[1.5px] border-[var(--accent-border)] bg-[#FFFBEB] px-5 py-5 dark:bg-surface-elevated sm:flex-row sm:items-center sm:px-6"
            id="hcTicketCta"
          >
            <div className="flex items-start gap-4 sm:items-center">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-xl text-[var(--accent)]">
                <i className="ti ti-headset" />
              </div>
              <div>
                <div className="mb-0.5 text-[14.5px] font-bold text-content-primary">
                  Still need help?
                </div>
                <div className="text-[13.5px] text-content-muted">
                  Our support team usually responds within a few hours.
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn-primary w-full justify-center sm:ml-auto sm:w-auto"
              onClick={openModal}
              style={{ whiteSpace: "nowrap", gap: 6 }}
            >
              <i className="ti ti-ticket" style={{ fontSize: 14 }} /> Raise a
              Ticket
            </button>
          </div>
        </div>{/* /page-body */}

      {/* Raise a Ticket Modal — sibling of page-body, inside page-helpcenter */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[900] overflow-y-auto bg-black/55"
          id="ticketModalOverlay"
        >
          <div
            className="flex min-h-full items-center justify-center p-4 sm:p-5"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeModal();
            }}
          >
          <div className="w-full max-w-[520px] rounded-2xl border border-border bg-white shadow-[0_20px_60px_rgba(0,0,0,0.4)] dark:bg-surface-panel">
            <div className="flex items-start justify-between border-b border-border px-[22px] pb-4 pt-5">
              <div>
                <div className="font-display text-[17px] font-bold text-content-primary">
                  Raise a Support Ticket
                </div>
                <div className="mt-0.5 text-[13.5px] text-content-muted">
                  We usually respond within a few hours
                </div>
              </div>
              <button
                type="button"
                className="flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface-input text-sm text-content-muted transition-colors hover:bg-surface-hover hover:text-content-primary"
                onClick={closeModal}
              >
                <i className="ti ti-x" />
              </button>
            </div>

            {submitted ? (
              <div
                className="px-[22px] py-10 text-center"
              >
                <i
                  className="ti ti-circle-check"
                  style={{
                    fontSize: 44,
                    color: "var(--success, #22C55E)",
                    display: "block",
                    marginBottom: 12,
                  }}
                />
                <div
                  style={{
                    fontSize: 16,
                    fontWeight: 700,
                    color: "var(--text-primary)",
                    marginBottom: 6,
                  }}
                >
                  Ticket submitted
                </div>
                <div
                  style={{
                    fontSize: 13.5,
                    color: "var(--text-muted)",
                    marginBottom: 20,
                  }}
                >
                  Thanks — our support team will get back to you within a few
                  hours.
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={closeModal}
                >
                  Done
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-3.5 px-[22px] py-[18px]">
                  {error && (
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--danger)",
                        background: "rgba(239,68,68,0.08)",
                        border: "1px solid rgba(239,68,68,0.25)",
                        borderRadius: 8,
                        padding: "10px 12px",
                      }}
                    >
                      {error}
                    </div>
                  )}

                  <div className="flex flex-col gap-[5px]">
                    <label className="text-[13.5px] font-semibold text-content-medium">
                      Your Name <span className="text-danger">*</span>
                    </label>
                    <input
                      className="form-input"
                      type="text"
                      placeholder="Wasim Mukadam"
                      value={form.name}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, name: e.target.value }))
                      }
                    />
                  </div>

                  <div className="flex flex-col gap-[5px]">
                    <label className="text-[13.5px] font-semibold text-content-medium">
                      Email Address <span className="text-danger">*</span>
                    </label>
                    <input
                      className="form-input"
                      type="email"
                      placeholder="you@company.com"
                      value={form.email}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, email: e.target.value }))
                      }
                    />
                  </div>

                  <div className="flex flex-col gap-[5px]">
                    <label className="text-[13.5px] font-semibold text-content-medium">
                      Category <span className="text-danger">*</span>
                    </label>
                    <Select
                      value={form.category}
                      onValueChange={(v) =>
                        setForm((f) => ({ ...f, category: v }))
                      }
                    >
                      <SelectTrigger className="form-input">
                        <SelectValue placeholder="— Select a category —" />
                      </SelectTrigger>
                      <SelectContent className="z-[1000]">
                        {TICKET_CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-[5px]">
                    <label className="text-[13.5px] font-semibold text-content-medium">
                      Subject <span className="text-danger">*</span>
                    </label>
                    <input
                      className="form-input"
                      type="text"
                      placeholder="Briefly describe your issue"
                      value={form.subject}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, subject: e.target.value }))
                      }
                    />
                  </div>

                  <div className="flex flex-col gap-[5px]">
                    <label className="text-[13.5px] font-semibold text-content-medium">
                      Description <span className="text-danger">*</span>
                    </label>
                    <textarea
                      className="form-input"
                      rows={5}
                      placeholder="Please describe your issue in detail — what happened, what you expected, and any steps to reproduce it."
                      style={{
                        resize: "vertical",
                        minHeight: 100,
                        lineHeight: 1.6,
                      }}
                      value={form.description}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          description: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div className="flex flex-col gap-[5px]">
                    <label className="text-[13.5px] font-semibold text-content-medium">Priority</label>
                    <div
                      style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
                    >
                      {PRIORITY_OPTIONS.map((opt) => (
                        <label className="cursor-pointer" key={opt.value}>
                          <input
                            type="radio"
                            name="ticketPriority"
                            value={opt.value}
                            checked={form.priority === opt.value}
                            className="peer hidden"
                            onChange={() =>
                              setForm((f) => ({ ...f, priority: opt.value }))
                            }
                          />
                          <span className={`${PRIORITY_CHIP_BASE} ${opt.chip}`}>
                            {opt.label}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-2 border-t border-border px-[22px] pb-[18px] pt-3.5">
                  <button
                    type="button"
                    className="btn-ghost btn-secondary"
                    onClick={closeModal}
                    disabled={isPending}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleSubmit}
                    disabled={isPending}
                    style={{ gap: 6 }}
                  >
                    <i className="ti ti-send" style={{ fontSize: 13 }} />{" "}
                    {isPending ? "Submitting…" : "Submit Ticket"}
                  </button>
                </div>
              </>
            )}
          </div>
          </div>
        </div>
      )}
    </div>
  );
}

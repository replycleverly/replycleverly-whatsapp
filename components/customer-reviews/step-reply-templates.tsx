"use client";

import { useState } from "react";
import { toast } from "sonner";

import { STAR_ORDER, type StarKey } from "@/components/customer-reviews/constants";
import type { ReviewsConfig, ReviewStarTemplate } from "@/lib/ai-setup/types";

type StepReplyTemplatesProps = {
  config: ReviewsConfig;
  onChange: (patch: Partial<ReviewsConfig>) => void;
  /** Persists the whole config (wired to the wizard Save action). */
  onSave: () => void;
  isSaving: boolean;
};

const STAR_LABELS: Record<StarKey, string> = {
  "5": "5 Star — Excellent",
  "4": "4 Star — Great",
  "3": "3 Star — Average",
  "2": "2 Star — Poor",
  "1": "1 Star — Critical",
};

const STAR_COUNTS: Record<StarKey, string> = {
  "5": "142 reviews",
  "4": "61 reviews",
  "3": "24 reviews",
  "2": "13 reviews",
  "1": "8 reviews",
};

const GUIDE_LIBRARY: {
  title: string;
  five: string;
  three: string;
  one: string;
}[] = [
  {
    title: "😊 Friendly & Warm",
    five: '"Be warm and personal. Mention specific things they praised. End with an invitation to return."',
    three:
      "\"Empathise. Ask what could've been better. Invite them to contact us directly.\"",
    one: '"Show deep empathy. Address the issue directly. Provide support email. Never defensive."',
  },
  {
    title: "💼 Professional & Formal",
    five: '"Thank the reviewer formally. Reference their specific feedback. Confirm appreciation."',
    three:
      '"Acknowledge feedback professionally. Offer direct contact for resolution."',
    one: '"Apologise formally. Take responsibility. Offer concrete resolution steps and direct contact."',
  },
  {
    title: "✨ Witty & Playful",
    five: '"Be witty, use light humour. Thank them creatively. Invite them back with personality."',
    three:
      '"Acknowledge the lukewarm experience humorously but sincerely. Offer to win them over."',
    one: '"Stay humble and human. Apologise sincerely. Skip jokes — be earnest and offer to make it right."',
  },
  {
    title: "🎯 Brand-Specific (Hospitality)",
    five: '"Thank them as a valued guest. Reference our hospitality standards. Invite them for their next stay."',
    three:
      '"Acknowledge their stay. Ask which aspect fell short. Offer a callback from our guest relations team."',
    one: '"Apologise on behalf of management. Provide direct line to GM. Offer to make their next stay right."',
  },
];

function Stars({ star }: { star: StarKey }) {
  const filled = Number(star);
  return (
    <div className="flex gap-[3px] [&_i]:text-base [&_i]:text-[#F59E0B] [&_i.empty]:text-border">
      {[1, 2, 3, 4, 5].map((i) =>
        i <= filled ? (
          <i key={i} className="ti ti-star-filled" />
        ) : (
          <i key={i} className="ti ti-star empty" />
        ),
      )}
    </div>
  );
}

export function StepReplyTemplates({
  config,
  onChange,
  onSave,
  isSaving,
}: StepReplyTemplatesProps) {
  const [tab, setTab] = useState<"ai" | "saved">("ai");
  // Per-star sub-mode inside the AI tab (Fixed text vs AI guide).
  const [aiSubMode, setAiSubMode] = useState<Record<StarKey, "fixed" | "ai">>({
    "5": "fixed",
    "4": "fixed",
    "3": "fixed",
    "2": "fixed",
    "1": "fixed",
  });

  function updateTemplate(star: StarKey, patch: Partial<ReviewStarTemplate>) {
    onChange({
      templates: {
        ...config.templates,
        [star]: { ...config.templates[star], ...patch },
      },
    });
  }

  /** Copy one rating's text into every other rating, for the given field. */
  function copyToOtherRatings(
    source: StarKey,
    field: "savedReply" | "aiGuide",
  ) {
    const value = config.templates[source][field];
    const nextTemplates = { ...config.templates };
    for (const star of STAR_ORDER) {
      if (star === source) continue;
      nextTemplates[star] = { ...nextTemplates[star], [field]: value };
    }
    onChange({ templates: nextTemplates });
    toast.success("Copied to other ratings");
  }

  const tabBtnBase: React.CSSProperties = {
    padding: "8px 18px",
    borderRadius: 8,
    border: "none",
    cursor: "pointer",
    fontFamily: "'Open Sans',sans-serif",
    fontSize: 13.5,
    fontWeight: 600,
  };

  return (
    <div className="biz-step-page active">
      <div className="biz-step-title">Reply Templates</div>
      <p className="biz-step-desc">
        Set up your replies for each star rating. Use the{" "}
        <strong>AI Templates</strong> tab to guide the AI&apos;s tone, or{" "}
        <strong>Saved Replies</strong> for fixed text responses.
      </p>

      {/* Tabs */}
      <div
        style={{
          display: "flex",
          gap: 4,
          background: "var(--bg-input)",
          padding: 4,
          borderRadius: 10,
          width: "fit-content",
          marginBottom: 20,
        }}
      >
        <button
          type="button"
          className={`cursor-pointer rounded-full border-[1.5px] px-3.5 py-1.5 text-[13px] font-semibold transition-all ${tab === "ai" ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-border text-content-muted"}`}
          onClick={() => setTab("ai")}
          style={{
            ...tabBtnBase,
            background: tab === "ai" ? "var(--bg-panel)" : "transparent",
            color: tab === "ai" ? "var(--text-primary)" : "var(--text-muted)",
            boxShadow: tab === "ai" ? "0 1px 2px rgba(0,0,0,0.05)" : undefined,
          }}
        >
          <i
            className="ti ti-sparkles"
            style={{
              fontSize: 14,
              marginRight: 4,
              verticalAlign: -2,
              color: "var(--accent)",
            }}
          />
          AI Templates
        </button>
        <button
          type="button"
          className={`cursor-pointer rounded-full border-[1.5px] px-3.5 py-1.5 text-[13px] font-semibold transition-all ${tab === "saved" ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-border text-content-muted"}`}
          onClick={() => setTab("saved")}
          style={{
            ...tabBtnBase,
            background: tab === "saved" ? "var(--bg-panel)" : "transparent",
            color: tab === "saved" ? "var(--text-primary)" : "var(--text-muted)",
            boxShadow: tab === "saved" ? "0 1px 2px rgba(0,0,0,0.05)" : undefined,
          }}
        >
          <i
            className="ti ti-template"
            style={{ fontSize: 14, marginRight: 4, verticalAlign: -2 }}
          />
          Saved Replies
        </button>
      </div>

      {/* AI TAB */}
      {tab === "ai" ? (
        <div>
          <div
            style={{
              background: "#FEF3C7",
              border: "1px solid #FCD34D",
              borderRadius: 10,
              padding: "10px 14px",
              marginBottom: 16,
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
            }}
          >
            <i
              className="ti ti-bulb"
              style={{ fontSize: 16, color: "#92400E", marginTop: 1, flexShrink: 0 }}
            />
            <div style={{ fontSize: 12.5, color: "#92400E", lineHeight: 1.5 }}>
              <strong>How AI Templates work:</strong> You write a <em>guide</em>{" "}
              describing the tone, structure, and message — the AI reads each
              review and crafts a unique personalised reply based on your guide.
              Click &quot;Use Sample&quot; to start with a proven template.
            </div>
          </div>

          {/* AI Reply Guide Library */}
          <div className="mb-7" style={{ marginBottom: 18 }}>
            <div style={{ marginBottom: 10 }}>
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 700,
                  color: "var(--text-primary)",
                  fontFamily: "'Bricolage Grotesque',sans-serif",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <i className="ti ti-bulb" style={{ fontSize: 16, color: "#F59E0B" }} />{" "}
                AI Reply Guide Library
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 2 }}>
                Browse sample AI tone guides to inspire your own guide for each
                star rating below.
              </div>
            </div>
            <details
              style={{
                marginTop: 10,
                border: "1px solid var(--border)",
                borderRadius: 10,
                padding: "10px 14px",
                background: "var(--bg-elevated)",
              }}
            >
              <summary
                style={{
                  cursor: "pointer",
                  fontWeight: 600,
                  fontSize: 13.5,
                  color: "var(--text-primary)",
                }}
              >
                📚 View example library (4 tone styles)
              </summary>
              <div
                style={{
                  marginTop: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                {GUIDE_LIBRARY.map((style) => (
                  <div
                    key={style.title}
                    style={{
                      padding: "10px 12px",
                      background: "var(--bg-input)",
                      borderRadius: 8,
                    }}
                  >
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: 13,
                        color: "var(--accent)",
                        marginBottom: 6,
                      }}
                    >
                      {style.title}
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        color: "var(--text-body)",
                        lineHeight: 1.5,
                      }}
                    >
                      <strong>5★:</strong> {style.five}
                      <br />
                      <strong>3★:</strong> {style.three}
                      <br />
                      <strong>1★:</strong> {style.one}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          </div>

          {STAR_ORDER.map((star) => {
            const subMode = aiSubMode[star];
            return (
              <div className="mb-7" key={star}>
                <div className="mb-3.5 flex items-center gap-2.5">
                  <Stars star={star} />
                  <div className="font-display text-[15px] font-bold text-content-primary">{STAR_LABELS[star]}</div>
                  <span className="rounded-full bg-surface-input px-2 py-0.5 text-xs text-content-muted">{STAR_COUNTS[star]}</span>
                </div>
                <div className="mb-2.5 rounded-xl border border-border bg-white p-4 dark:bg-surface-elevated">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div className="text-[13.5px] font-semibold text-content-primary">Reply Mode</div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        className={
                          subMode === "fixed"
                            ? "cursor-pointer rounded-full border-[1.5px] bg-transparent px-3 py-1 text-xs font-semibold transition-all border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "cursor-pointer rounded-full border-[1.5px] bg-transparent px-3 py-1 text-xs font-semibold transition-all border-border text-content-muted"
                        }
                        onClick={() =>
                          setAiSubMode((s) => ({ ...s, [star]: "fixed" }))
                        }
                      >
                        Fixed
                      </button>
                      <button
                        type="button"
                        className={
                          subMode === "ai"
                            ? "cursor-pointer rounded-full border-[1.5px] bg-transparent px-3 py-1 text-xs font-semibold transition-all border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "cursor-pointer rounded-full border-[1.5px] bg-transparent px-3 py-1 text-xs font-semibold transition-all border-border text-content-muted"
                        }
                        onClick={() =>
                          setAiSubMode((s) => ({ ...s, [star]: "ai" }))
                        }
                      >
                        AI Generated
                      </button>
                    </div>
                  </div>

                  {subMode === "fixed" ? (
                    <>
                      <textarea
                        className="min-h-20 w-full resize-y rounded-[9px] border border-border bg-surface-input px-3 py-2.5 text-[13.5px] leading-relaxed text-content-body outline-none transition-colors focus:border-[var(--accent-border)]"
                        value={config.templates[star].savedReply}
                        onChange={(e) =>
                          updateTemplate(star, { savedReply: e.target.value })
                        }
                        placeholder="Type the fixed reply for this rating…"
                      />
                      <div className="mt-2.5 flex items-center justify-between">
                        <button
                          type="button"
                          className="flex cursor-pointer items-center gap-[5px] border-none bg-transparent p-0 text-xs text-content-muted hover:text-[var(--accent)]"
                          onClick={() => copyToOtherRatings(star, "savedReply")}
                        >
                          <i className="ti ti-copy" style={{ fontSize: 13 }} />{" "}
                          Copy to other ratings
                        </button>
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ fontSize: 13, padding: "6px 16px" }}
                          onClick={onSave}
                          disabled={isSaving}
                        >
                          Save Template
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <textarea
                        className="min-h-20 w-full resize-y rounded-[9px] border border-border bg-surface-input px-3 py-2.5 text-[13.5px] leading-relaxed text-content-body outline-none transition-colors focus:border-[var(--accent-border)]"
                        value={config.templates[star].aiGuide}
                        onChange={(e) =>
                          updateTemplate(star, { aiGuide: e.target.value })
                        }
                        placeholder="Describe the tone and structure the AI should follow…"
                      />
                      <div className="mt-1.5 flex items-center gap-[5px] text-xs text-content-dim">
                        <i
                          className="ti ti-sparkles"
                          style={{ fontSize: 13, color: "var(--accent)" }}
                        />{" "}
                        The AI will read each review and generate a unique
                        personalised reply based on your guide above.
                      </div>
                      <div className="mt-2.5 flex items-center justify-between">
                        <span />
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ fontSize: 13, padding: "6px 16px" }}
                          onClick={onSave}
                          disabled={isSaving}
                        >
                          Save Guide
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* SAVED REPLIES TAB */}
      {tab === "saved" ? (
        <div>
          <div
            style={{
              background: "#DBEAFE",
              border: "1px solid #93C5FD",
              borderRadius: 10,
              padding: "10px 14px",
              marginBottom: 16,
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
            }}
          >
            <i
              className="ti ti-info-circle"
              style={{ fontSize: 16, color: "#1E40AF", marginTop: 1, flexShrink: 0 }}
            />
            <div style={{ fontSize: 12.5, color: "#1E40AF", lineHeight: 1.5 }}>
              <strong>How Saved Replies work:</strong> Every review of a given star
              rating gets the same fixed reply you write below. Fast and
              predictable, but less personal than AI replies.
            </div>
          </div>

          {STAR_ORDER.map((star) => (
            <div className="mb-7" key={star}>
              <div className="mb-3.5 flex items-center gap-2.5">
                <Stars star={star} />
                <div className="font-display text-[15px] font-bold text-content-primary">{STAR_LABELS[star]}</div>
                <span className="rounded-full bg-surface-input px-2 py-0.5 text-xs text-content-muted">{STAR_COUNTS[star]}</span>
              </div>
              <div className="mb-2.5 rounded-xl border border-border bg-white p-4 dark:bg-surface-elevated">
                <textarea
                  className="min-h-20 w-full resize-y rounded-[9px] border border-border bg-surface-input px-3 py-2.5 text-[13.5px] leading-relaxed text-content-body outline-none transition-colors focus:border-[var(--accent-border)]"
                  style={{ minHeight: 80 }}
                  value={config.templates[star].savedReply}
                  onChange={(e) =>
                    updateTemplate(star, { savedReply: e.target.value })
                  }
                  placeholder="Type the fixed reply for this rating…"
                />
                <div className="mt-2.5 flex items-center justify-between">
                  <button
                    type="button"
                    className="flex cursor-pointer items-center gap-[5px] border-none bg-transparent p-0 text-xs text-content-muted hover:text-[var(--accent)]"
                    onClick={() => copyToOtherRatings(star, "savedReply")}
                  >
                    <i className="ti ti-copy" style={{ fontSize: 13 }} /> Copy to
                    other ratings
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ fontSize: 13, padding: "6px 16px" }}
                    onClick={onSave}
                    disabled={isSaving}
                  >
                    Save Reply
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

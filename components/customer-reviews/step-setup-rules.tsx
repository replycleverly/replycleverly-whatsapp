"use client";

import { useState } from "react";

import {
  REPLY_DELAY_OPTIONS,
  REPLY_LENGTH_OPTIONS,
} from "@/components/customer-reviews/constants";
import type {
  ReviewApprovalWorkflow,
  ReviewReplyLength,
  ReviewReplyMode,
  ReviewsConfig,
} from "@/lib/ai-setup/types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type StepSetupRulesProps = {
  config: ReviewsConfig;
  onChange: (patch: Partial<ReviewsConfig>) => void;
};

function ToggleRow({
  title,
  description,
  checked,
  onCheckedChange,
  last,
}: {
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  last?: boolean;
}) {
  return (
    <div
      className="biz-toggle-row"
      style={last ? { borderBottom: "none" } : undefined}
    >
      <div>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text-primary)",
          }}
        >
          {title}
        </div>
        <div
          style={{
            fontSize: 13.5,
            color: "var(--text-muted)",
            marginTop: 2,
          }}
        >
          {description}
        </div>
      </div>
      <label className="rc-toggle">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onCheckedChange(e.target.checked)}
        />
        <span className="rc-toggle-slider" />
      </label>
    </div>
  );
}

const APPROVAL_OPTIONS: {
  value: ReviewApprovalWorkflow;
  title: string;
  description: string;
}[] = [
  {
    value: "auto",
    title: "⚡ Auto-Post",
    description: "Replies sent instantly without review.",
  },
  {
    value: "below3",
    title: "👀 Review < 3★",
    description: "Only low-rating replies need approval.",
  },
  {
    value: "all",
    title: "✋ All Replies",
    description: "Everything needs human approval.",
  },
];

export function StepSetupRules({ config, onChange }: StepSetupRulesProps) {
  const [keywordDraft, setKeywordDraft] = useState("");

  function addKeyword() {
    const next = keywordDraft.trim();
    if (!next) return;
    if (
      !config.escalation.triggerWords.some(
        (w) => w.toLowerCase() === next.toLowerCase(),
      )
    ) {
      onChange({
        escalation: {
          ...config.escalation,
          triggerWords: [...config.escalation.triggerWords, next],
        },
      });
    }
    setKeywordDraft("");
  }

  function removeKeyword(word: string) {
    onChange({
      escalation: {
        ...config.escalation,
        triggerWords: config.escalation.triggerWords.filter((w) => w !== word),
      },
    });
  }

  return (
    <div className="biz-step-page active">
      <div className="biz-step-title">Setup &amp; Rules</div>
      <p className="biz-step-desc">
        Configure how ReplyCleverly handles incoming reviews, reply style,
        escalation rules, approval workflow, and reply behavior.
      </p>

      {/* Lifecycle banner */}
      <div
        style={{
          background: "var(--accent-softest)",
          border: "1px solid var(--accent-border)",
          borderRadius: 12,
          padding: "14px 18px",
          marginBottom: 18,
          display: "flex",
          gap: 12,
          alignItems: "flex-start",
        }}
      >
        <i
          className="ti ti-route"
          style={{
            fontSize: 18,
            color: "var(--accent)",
            flexShrink: 0,
            marginTop: 2,
          }}
        />
        <div>
          <div
            style={{
              fontSize: 13.5,
              fontWeight: 700,
              color: "var(--text-primary)",
              fontFamily: "'Bricolage Grotesque',sans-serif",
              marginBottom: 4,
            }}
          >
            How a review reply works
          </div>
          <div
            style={{
              fontSize: 13,
              color: "var(--text-body)",
              lineHeight: 1.6,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 7,
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <i className="ti ti-star" style={{ fontSize: 13, color: "var(--accent)" }} />{" "}
              New review arrives
            </span>
            <i className="ti ti-arrow-right" style={{ fontSize: 12, color: "var(--text-dim)" }} />
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <i className="ti ti-robot" style={{ fontSize: 13, color: "var(--accent)" }} />{" "}
              AI checks rules
            </span>
            <i className="ti ti-arrow-right" style={{ fontSize: 12, color: "var(--text-dim)" }} />
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <i className="ti ti-message-reply" style={{ fontSize: 13, color: "var(--accent)" }} />{" "}
              Reply drafted
            </span>
            <i className="ti ti-arrow-right" style={{ fontSize: 12, color: "var(--text-dim)" }} />
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <i className="ti ti-send" style={{ fontSize: 13, color: "#22C55E" }} />{" "}
              Posted (or queued for approval)
            </span>
          </div>
        </div>
      </div>

      {/* CARD 1: Reply Mode */}
      <div className="biz-card" style={{ marginBottom: 14 }}>
        <div className="biz-card-heading">
          <div className="biz-card-num">1</div>
          <div>
            <div className="biz-card-title">Reply Mode</div>
            <div className="biz-card-sub">
              Choose how ReplyCleverly generates responses to your reviews.
            </div>
          </div>
        </div>
        <div
          style={{
            marginTop: 16,
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 10,
          }}
        >
          <button
            type="button"
            className={config.replyMode === "ai" ? "rv-mode-card active" : "rv-mode-card"}
            onClick={() => onChange({ replyMode: "ai" as ReviewReplyMode })}
            style={{
              textAlign: "left",
              padding: "14px 16px",
              background:
                config.replyMode === "ai" ? "var(--accent-soft)" : "var(--bg-elevated)",
              border:
                config.replyMode === "ai"
                  ? "2px solid var(--accent)"
                  : "2px solid var(--border)",
              borderRadius: 10,
              cursor: "pointer",
              fontFamily: "'Open Sans',sans-serif",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <i
                className="ti ti-sparkles"
                style={{
                  fontSize: 18,
                  color: config.replyMode === "ai" ? "var(--accent)" : "var(--text-muted)",
                }}
              />
              <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text-primary)" }}>
                AI Generated
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
              AI reads each review and writes a unique, personalised reply based on
              your tone guide.
            </div>
          </button>
          <button
            type="button"
            className={config.replyMode === "saved" ? "rv-mode-card active" : "rv-mode-card"}
            onClick={() => onChange({ replyMode: "saved" as ReviewReplyMode })}
            style={{
              textAlign: "left",
              padding: "14px 16px",
              background:
                config.replyMode === "saved" ? "var(--accent-soft)" : "var(--bg-elevated)",
              border:
                config.replyMode === "saved"
                  ? "2px solid var(--accent)"
                  : "2px solid var(--border)",
              borderRadius: 10,
              cursor: "pointer",
              fontFamily: "'Open Sans',sans-serif",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <i
                className="ti ti-template"
                style={{
                  fontSize: 18,
                  color: config.replyMode === "saved" ? "var(--accent)" : "var(--text-muted)",
                }}
              />
              <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text-primary)" }}>
                Saved Replies
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
              Use fixed reply templates you write. Every review of that star rating
              gets the same response.
            </div>
          </button>
        </div>
      </div>

      {/* CARD 2: Escalation & Tickets */}
      <div className="biz-card" style={{ marginBottom: 14 }}>
        <div className="biz-card-heading">
          <div className="biz-card-num">2</div>
          <div>
            <div className="biz-card-title">Escalation &amp; Tickets</div>
            <div className="biz-card-sub">
              Automatically create a support ticket when certain reviews come in,
              so nothing slips through the cracks.
            </div>
          </div>
        </div>
        <div
          style={{
            marginTop: 16,
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            padding: "4px 16px",
          }}
        >
          <ToggleRow
            title="Create ticket for 1★ reviews"
            description="Auto-creates a ticket assigned to your team for any 1-star review."
            checked={config.escalation.ticketFor1Star}
            onCheckedChange={(v) =>
              onChange({ escalation: { ...config.escalation, ticketFor1Star: v } })
            }
          />
          <ToggleRow
            title="Create ticket for 2★ reviews"
            description="Also escalate 2-star reviews for follow-up."
            checked={config.escalation.ticketFor2Star}
            onCheckedChange={(v) =>
              onChange({ escalation: { ...config.escalation, ticketFor2Star: v } })
            }
            last
          />
        </div>
        <div style={{ marginTop: 16 }}>
          <label className="form-label">Trigger Words &amp; Phrases</label>
          <div
            style={{
              fontSize: 13,
              color: "var(--text-muted)",
              marginBottom: 10,
              lineHeight: 1.5,
            }}
          >
            If a review contains any of these, the AI escalates and creates a ticket
            right away. Add the words and phrases that matter most to your business.
          </div>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 10,
            }}
          >
            {config.escalation.triggerWords.map((word) => (
              <span
                key={word}
                className="rv-kw-chip"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 14px",
                  background: "var(--bg-elevated)",
                  border: "1px solid var(--border)",
                  borderRadius: 100,
                  fontSize: 13,
                  fontWeight: 500,
                  color: "var(--text-primary)",
                }}
              >
                {word}
                <button
                  type="button"
                  onClick={() => removeKeyword(word)}
                  style={{
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    color: "var(--text-muted)",
                    padding: 0,
                    display: "flex",
                  }}
                  aria-label={`Remove ${word}`}
                >
                  <i className="ti ti-x" style={{ fontSize: 12 }} />
                </button>
              </span>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              value={keywordDraft}
              onChange={(e) => setKeywordDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addKeyword();
                }
              }}
              placeholder="e.g. refund, cancel, lawyer, complaint…"
              className="form-input"
              style={{ flex: 1, fontSize: 13 }}
            />
            <button
              type="button"
              className="btn-primary"
              onClick={addKeyword}
              style={{ fontSize: 13, whiteSpace: "nowrap" }}
            >
              <i className="ti ti-plus" style={{ fontSize: 13 }} /> Add
            </button>
          </div>
        </div>
      </div>

      {/* CARD 3: Approval Workflow */}
      <div className="biz-card" style={{ marginBottom: 14 }}>
        <div className="biz-card-heading">
          <div className="biz-card-num">3</div>
          <div>
            <div className="biz-card-title">Approval Workflow</div>
            <div className="biz-card-sub">
              Decide whether replies post automatically or wait for a human review.
            </div>
          </div>
        </div>
        <div
          style={{
            marginTop: 16,
            display: "grid",
            gridTemplateColumns: "1fr 1fr 1fr",
            gap: 8,
          }}
        >
          {APPROVAL_OPTIONS.map((option) => {
            const selected = config.approvalWorkflow === option.value;
            return (
              <button
                type="button"
                key={option.value}
                className={selected ? "rv-approval-card active" : "rv-approval-card"}
                onClick={() => onChange({ approvalWorkflow: option.value })}
                style={{
                  textAlign: "left",
                  padding: 12,
                  background: selected ? "var(--accent-soft)" : "var(--bg-elevated)",
                  border: selected
                    ? "2px solid var(--accent)"
                    : "2px solid var(--border)",
                  borderRadius: 10,
                  cursor: "pointer",
                  fontFamily: "'Open Sans',sans-serif",
                }}
              >
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: 13,
                    color: "var(--text-primary)",
                    marginBottom: 4,
                  }}
                >
                  {option.title}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                  {option.description}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* CARD 4: Reply Behaviour */}
      <div className="biz-card" style={{ marginBottom: 14 }}>
        <div className="biz-card-heading">
          <div className="biz-card-num">4</div>
          <div>
            <div className="biz-card-title">Reply Behaviour</div>
            <div className="biz-card-sub">
              Fine-tune timing, language, and tone settings for all replies.
            </div>
          </div>
        </div>
        <div
          style={{
            marginTop: 16,
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            padding: "4px 16px",
          }}
        >
          <ToggleRow
            title="Auto-translate replies"
            description="Reply in the same language as the original review (English, Arabic, French, etc)."
            checked={config.behaviour.autoTranslate}
            onCheckedChange={(v) =>
              onChange({ behaviour: { ...config.behaviour, autoTranslate: v } })
            }
          />
          <ToggleRow
            title="Skip if reviewer is anonymous"
            description="Don't reply to reviews without a name (often spam)."
            checked={config.behaviour.skipAnonymous}
            onCheckedChange={(v) =>
              onChange({ behaviour: { ...config.behaviour, skipAnonymous: v } })
            }
          />
          <ToggleRow
            title="Always include business name in reply"
            description="Adds a personal touch and improves brand recall."
            checked={config.behaviour.includeBusinessName}
            onCheckedChange={(v) =>
              onChange({
                behaviour: { ...config.behaviour, includeBusinessName: v },
              })
            }
            last
          />
        </div>
        <div
          style={{
            marginTop: 16,
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 12,
          }}
        >
          <div>
            <label className="form-label">Reply delay</label>
            <Select
              value={String(config.behaviour.replyDelayMinutes)}
              onValueChange={(v) =>
                onChange({
                  behaviour: {
                    ...config.behaviour,
                    replyDelayMinutes: Number(v),
                  },
                })
              }
            >
              <SelectTrigger
                className="form-input !h-auto w-full"
                style={{ fontSize: 13, padding: "7px 10px" }}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REPLY_DELAY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={String(option.value)}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div
              style={{
                marginTop: 6,
                fontSize: 12,
                color: "var(--text-muted)",
                lineHeight: 1.5,
              }}
            >
              Applies when scheduled posting is enabled.
            </div>
          </div>
          <div>
            <label className="form-label">Reply length</label>
            <Select
              value={config.behaviour.replyLength}
              onValueChange={(v) =>
                onChange({
                  behaviour: {
                    ...config.behaviour,
                    replyLength: v as ReviewReplyLength,
                  },
                })
              }
            >
              <SelectTrigger
                className="form-input !h-auto w-full"
                style={{ fontSize: 13, padding: "7px 10px" }}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REPLY_LENGTH_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
    </div>
  );
}

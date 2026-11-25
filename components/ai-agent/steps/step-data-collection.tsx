"use client";

import type { Dispatch, SetStateAction } from "react";

import {
  DEFAULT_FOLLOW_UP_NUDGE_MESSAGE,
  FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE,
  FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE,
  TICKET_CSAT_RATING_STYLES,
  type CsatRatingStyle,
  type DataCollectionConfig,
  type DataCollectionFieldType,
} from "@/lib/ai-setup/types";
import {
  csatScaleLine,
  RATING_STYLE_LABELS,
  ratingDisplay,
} from "@/lib/tickets/csat-display";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Standard data-collection field card (mockup #biz-data-collection). */
function StandardFieldCard({
  icon,
  iconColor,
  iconBg,
  label,
  enabled,
  required,
  onEnabledChange,
  onRequiredChange,
}: {
  icon: string;
  iconColor: string;
  iconBg: string;
  label: string;
  enabled: boolean;
  required: boolean;
  onEnabledChange: (value: boolean) => void;
  onRequiredChange: (value: boolean) => void;
}) {
  return (
    <div className="biz-field-card">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: iconBg,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <i
              className={cn("ti", icon)}
              style={{ fontSize: 15, color: iconColor }}
              aria-hidden
            />
          </div>
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 600,
              color: "var(--text-primary)",
            }}
          >
            {label}
          </span>
        </div>
        <label className="rc-toggle">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => onEnabledChange(event.target.checked)}
          />
          <span className="rc-toggle-slider" />
        </label>
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        <button
          type="button"
          className={cn("biz-sel-btn", required && "active")}
          style={{ fontSize: 13, padding: "6px 8px" }}
          disabled={!enabled}
          onClick={() => onRequiredChange(true)}
        >
          Required
        </button>
        <button
          type="button"
          className={cn("biz-sel-btn", !required && "active")}
          style={{ fontSize: 13, padding: "6px 8px" }}
          disabled={!enabled}
          onClick={() => onRequiredChange(false)}
        >
          Optional
        </button>
      </div>
    </div>
  );
}

/** Options for the custom-field "expected answer type" dropdown. */
const FIELD_TYPE_OPTIONS: {
  value: DataCollectionFieldType;
  label: string;
}[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
];

export type StepDataCollectionProps = {
  configError: string | null;
  dataCollectionEnabled: boolean;
  setDataCollectionEnabled: (value: boolean) => void;
  /* Standard fields */
  collectName: boolean;
  setCollectName: (value: boolean) => void;
  requireName: boolean;
  setRequireName: (value: boolean) => void;
  collectEmail: boolean;
  setCollectEmail: (value: boolean) => void;
  requireEmail: boolean;
  setRequireEmail: (value: boolean) => void;
  collectPhone: boolean;
  setCollectPhone: (value: boolean) => void;
  requirePhone: boolean;
  setRequirePhone: (value: boolean) => void;
  collectCompany: boolean;
  setCollectCompany: (value: boolean) => void;
  requireCompany: boolean;
  setRequireCompany: (value: boolean) => void;
  /* Custom fields */
  dataCollectionCustomFields: DataCollectionConfig["customFields"];
  setDataCollectionCustomFields: Dispatch<
    SetStateAction<DataCollectionConfig["customFields"]>
  >;
  /* Post-chat CSAT — independent of the data-collection toggle above. */
  csatEnabled: boolean;
  setCsatEnabled: (value: boolean) => void;
  csatPromptMessage: string;
  setCsatPromptMessage: (value: string) => void;
  csatRatingStyle: CsatRatingStyle;
  setCsatRatingStyle: (value: CsatRatingStyle) => void;
  /* After-chat follow-up — the nudge → end-session ladder. */
  followUpEnabled: boolean;
  setFollowUpEnabled: (value: boolean) => void;
  followUpNudgeMessage: string;
  setFollowUpNudgeMessage: (value: string) => void;
  followUpNudgeAfterSeconds: number;
  setFollowUpNudgeAfterSeconds: (value: number) => void;
  followUpEndAfterNudgeSeconds: number;
  setFollowUpEndAfterNudgeSeconds: (value: number) => void;
  /** appearance.messageFeedbackEnabled — like/dislike under the AI's replies. */
  messageFeedbackEnabled: boolean;
  setMessageFeedbackEnabled: (value: boolean) => void;
};

/** Wizard step 4 — customer data collection. */
export function StepDataCollection(props: StepDataCollectionProps) {
  const {
    configError,
    dataCollectionEnabled,
    setDataCollectionEnabled,
    collectName,
    setCollectName,
    requireName,
    setRequireName,
    collectEmail,
    setCollectEmail,
    requireEmail,
    setRequireEmail,
    collectPhone,
    setCollectPhone,
    requirePhone,
    setRequirePhone,
    collectCompany,
    setCollectCompany,
    requireCompany,
    setRequireCompany,
    dataCollectionCustomFields,
    setDataCollectionCustomFields,
    csatEnabled,
    setCsatEnabled,
    csatPromptMessage,
    setCsatPromptMessage,
    csatRatingStyle,
    setCsatRatingStyle,
    followUpEnabled,
    setFollowUpEnabled,
    followUpNudgeMessage,
    setFollowUpNudgeMessage,
    followUpNudgeAfterSeconds,
    setFollowUpNudgeAfterSeconds,
    followUpEndAfterNudgeSeconds,
    setFollowUpEndAfterNudgeSeconds,
    messageFeedbackEnabled,
    setMessageFeedbackEnabled,
  } = props;

  return (
          <>
            <div className="biz-step-title">Customer Data Collection</div>
            <p className="biz-step-desc">
              Capture customer information during conversations to create leads,
              and follow-up opportunities.
            </p>

            {configError ? (
              <p className="text-xs text-muted-foreground">{configError}</p>
            ) : null}

            {/* Enable toggle banner */}
            <div
              style={{
                background: "var(--accent-softest)",
                border: "1.5px solid var(--accent-border)",
                borderRadius: 14,
                padding: "18px 20px",
                marginBottom: 18,
                display: "flex",
                alignItems: "center",
                gap: 14,
              }}
            >
              <label className="rc-toggle">
                <input
                  type="checkbox"
                  checked={dataCollectionEnabled}
                  onChange={(event) =>
                    setDataCollectionEnabled(event.target.checked)
                  }
                />
                <span className="rc-toggle-slider" />
              </label>
              <div>
                <div
                  className="font-display"
                  style={{
                    fontSize: 14.5,
                    fontWeight: 700,
                    color: "var(--text-primary)",
                    marginBottom: 2,
                  }}
                >
                  Enable Customer Data Collection
                </div>
                <div
                  style={{
                    fontSize: 13.5,
                    color: "var(--text-muted)",
                    lineHeight: 1.5,
                  }}
                >
                  When enabled, the AI will ask visitors to share their contact
                  details during the conversation.
                </div>
              </div>
            </div>

            <div
              style={{
                opacity: dataCollectionEnabled ? 1 : 0.5,
                pointerEvents: dataCollectionEnabled ? undefined : "none",
              }}
            >
              {/* CARD 1: Standard Fields */}
              <div className="biz-card" style={{ marginBottom: 14 }}>
                <div className="biz-card-heading">
                  <div className="biz-card-num">1</div>
                  <div>
                    <div className="biz-card-title">Standard Fields</div>
                    <div className="biz-card-sub">
                      Choose which standard fields the AI should collect and
                      whether they&apos;re required or optional.
                    </div>
                  </div>
                </div>
                <div className="biz-field-grid" style={{ marginTop: 16 }}>
                  {/* Name */}
                  <StandardFieldCard
                    icon="ti-user"
                    iconColor="var(--accent)"
                    iconBg="var(--accent-soft)"
                    label="Name"
                    enabled={collectName}
                    required={requireName}
                    onEnabledChange={setCollectName}
                    onRequiredChange={setRequireName}
                  />
                  {/* Email */}
                  <StandardFieldCard
                    icon="ti-mail"
                    iconColor="#5C8DEE"
                    iconBg="rgba(92,141,238,0.12)"
                    label="Email"
                    enabled={collectEmail}
                    required={requireEmail}
                    onEnabledChange={setCollectEmail}
                    onRequiredChange={setRequireEmail}
                  />
                  {/* Phone */}
                  <StandardFieldCard
                    icon="ti-phone"
                    iconColor="#22C55E"
                    iconBg="#14532D30"
                    label="Phone"
                    enabled={collectPhone}
                    required={requirePhone}
                    onEnabledChange={setCollectPhone}
                    onRequiredChange={setRequirePhone}
                  />
                  {/* Company (persisted as a custom field, additive) */}
                  <StandardFieldCard
                    icon="ti-building"
                    iconColor="#9575CD"
                    iconBg="rgba(149,117,205,0.14)"
                    label="Company"
                    enabled={collectCompany}
                    required={requireCompany}
                    onEnabledChange={setCollectCompany}
                    onRequiredChange={setRequireCompany}
                  />
                </div>
              </div>

              {/* CARD 2: Custom Fields */}
              <div className="biz-card">
                <div className="biz-card-heading">
                  <div className="biz-card-num">2</div>
                  <div>
                    <div className="biz-card-title">Custom Fields</div>
                    <div className="biz-card-sub">
                      Add your own fields. The AI will ask customers using your
                      exact label.
                    </div>
                  </div>
                </div>
                <div
                  style={{
                    marginTop: 16,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  {dataCollectionCustomFields.length === 0 ? (
                    <div
                      style={{
                        fontSize: 13.5,
                        color: "var(--text-muted)",
                        fontStyle: "italic",
                        padding: "8px 0",
                      }}
                    >
                      No custom fields yet. Add one below.
                    </div>
                  ) : (
                    dataCollectionCustomFields.map((field, index) => (
                      <div key={index} className="dc-custom-field-row">
                        <input
                          type="text"
                          className="form-input dc-cf-input"
                          placeholder="Field label (e.g. Order Number)"
                          value={field.label}
                          onChange={(event) =>
                            setDataCollectionCustomFields((current) =>
                              current.map((entry, i) =>
                                i === index
                                  ? {
                                      ...entry,
                                      label: event.target.value,
                                      key:
                                        entry.key ||
                                        event.target.value
                                          .toLowerCase()
                                          .replace(/[^a-z0-9]+/g, "_")
                                          .replace(/^_+|_+$/g, ""),
                                    }
                                  : entry,
                              ),
                            )
                          }
                        />
                        <input
                          type="text"
                          className="form-input dc-cf-input"
                          placeholder="What should the AI ask to collect this?"
                          value={field.aiPrompt}
                          onChange={(event) =>
                            setDataCollectionCustomFields((current) =>
                              current.map((entry, i) =>
                                i === index
                                  ? { ...entry, aiPrompt: event.target.value }
                                  : entry,
                              ),
                            )
                          }
                        />
                        <Select
                          value={field.type ?? "text"}
                          onValueChange={(v) =>
                            setDataCollectionCustomFields((current) =>
                              current.map((entry, i) =>
                                i === index
                                  ? {
                                      ...entry,
                                      type: v as DataCollectionFieldType,
                                    }
                                  : entry,
                              ),
                            )
                          }
                        >
                          <SelectTrigger
                            className="form-input dc-cf-type"
                            aria-label="Expected answer type"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FIELD_TYPE_OPTIONS.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            fontSize: 13,
                            color: "var(--text-muted)",
                            whiteSpace: "nowrap",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={field.required}
                            onChange={(event) =>
                              setDataCollectionCustomFields((current) =>
                                current.map((entry, i) =>
                                  i === index
                                    ? {
                                        ...entry,
                                        required: event.target.checked,
                                      }
                                    : entry,
                                ),
                              )
                            }
                          />
                          Required
                        </label>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: "7px 10px" }}
                          onClick={() =>
                            setDataCollectionCustomFields((current) =>
                              current.filter((_, i) => i !== index),
                            )
                          }
                        >
                          <i className="ti ti-x" style={{ fontSize: 11 }} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ marginTop: 10, fontSize: 13 }}
                  onClick={() =>
                    setDataCollectionCustomFields((current) => [
                      ...current,
                      {
                        key: "",
                        label: "",
                        aiPrompt: "",
                        type: "text",
                        required: false,
                      },
                    ])
                  }
                >
                  <i className="ti ti-plus" style={{ fontSize: 13 }} /> Add Custom
                  Field
                </button>
              </div>

            </div>

            {/* CARD 3: Post-chat CSAT. Outside the block above on purpose — the
                rating request is asked when a chat is resolved, whether or not
                the AI collects contact details during the conversation. */}
            <div className="biz-card" style={{ marginTop: 14 }}>
              <div className="biz-card-heading">
                <div className="biz-card-num">3</div>
                <div>
                  <div className="biz-card-title">
                    Post-chat Satisfaction (CSAT)
                  </div>
                  <div className="biz-card-sub">
                    When a conversation ends, the AI automatically asks the
                    customer to rate it from 1 to 5. Their reply is captured
                    and shown in Reports.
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
                <div className="biz-toggle-row" style={{ borderBottom: "none" }}>
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                      }}
                    >
                      Send a CSAT request when the chat ends
                    </div>
                    <div
                      style={{
                        fontSize: 13.5,
                        color: "var(--text-muted)",
                        marginTop: 2,
                      }}
                    >
                      Sent when the customer says goodbye or has no further
                      questions, when the chat closes after going quiet, or
                      when a teammate resolves it. Only one request is sent
                      per conversation.
                    </div>
                  </div>
                  <label className="rc-toggle">
                    <input
                      type="checkbox"
                      checked={csatEnabled}
                      onChange={(event) => setCsatEnabled(event.target.checked)}
                    />
                    <span className="rc-toggle-slider" />
                  </label>
                </div>
              </div>

              <div
                className="form-group"
                style={{ marginTop: 16, marginBottom: 0 }}
              >
                <label className="form-label">Rating request message</label>
                <textarea
                  className="form-input"
                  rows={3}
                  value={csatPromptMessage}
                  disabled={!csatEnabled}
                  onChange={(event) => setCsatPromptMessage(event.target.value)}
                />
                <div
                  style={{
                    marginTop: 8,
                    fontSize: 13,
                    color: "var(--text-muted)",
                    lineHeight: 1.5,
                  }}
                >
                  The 1–5 scale is appended below your message — don&rsquo;t add
                  it yourself. The customer replies with a number or one of the
                  options; we accept formats like &ldquo;5&rdquo;,
                  &ldquo;5/5&rdquo; or &ldquo;I&rsquo;d say 4&rdquo;.
                </div>
              </div>

              <div
                className="form-group"
                style={{ marginTop: 16, marginBottom: 0 }}
              >
                <label className="form-label">Rating style</label>
                <Select
                  value={csatRatingStyle}
                  disabled={!csatEnabled}
                  onValueChange={(value) =>
                    setCsatRatingStyle(value as CsatRatingStyle)
                  }
                >
                  <SelectTrigger className="form-input">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TICKET_CSAT_RATING_STYLES.map((style) => (
                      <SelectItem key={style} value={style}>
                        {RATING_STYLE_LABELS[style]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div
                  style={{
                    marginTop: 10,
                    display: "flex",
                    gap: 8,
                    flexWrap: "wrap",
                    fontSize: 20,
                  }}
                >
                  {[1, 2, 3, 4, 5].map((score) => (
                    <span
                      key={score}
                      aria-hidden
                      style={{
                        minWidth: 34,
                        padding: "4px 8px",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        textAlign: "center",
                      }}
                    >
                      {ratingDisplay(csatRatingStyle, score)}
                    </span>
                  ))}
                </div>
                <div
                  style={{
                    marginTop: 8,
                    fontSize: 13,
                    color: "var(--text-muted)",
                    lineHeight: 1.5,
                  }}
                >
                  How the 1–5 options are written in the chat, on the line after
                  your message:{" "}
                  <span style={{ color: "var(--text-primary)" }}>
                    {csatScaleLine(csatRatingStyle)}
                  </span>
                  . The score saved to reports is always a number 1–5.
                </div>
              </div>
            </div>


            {/* CARD 4: After-chat follow-up. The wind-down for a chat the
                customer walked away from: one nudge, then the session ends.
                The CSAT request above goes out at the END of this ladder (or as
                soon as the customer declines the nudge), so the two are never
                sent together. */}
            <div className="biz-card" style={{ marginTop: 14 }}>
              <div className="biz-card-heading">
                <div className="biz-card-num">4</div>
                <div>
                  <div className="biz-card-title">After-chat Follow-up</div>
                  <div className="biz-card-sub">
                    When a customer stops replying, the AI checks in once. If
                    they say they have nothing else, or still say nothing, the
                    chat is closed and the rating request above goes out with
                    it.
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
                <div className="biz-toggle-row" style={{ borderBottom: "none" }}>
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                      }}
                    >
                      Check in before closing the chat
                    </div>
                    <div
                      style={{
                        fontSize: 13.5,
                        color: "var(--text-muted)",
                        marginTop: 2,
                      }}
                    >
                      Only for chats the AI is handling on its own. A chat a
                      teammate has claimed is never closed automatically.
                    </div>
                  </div>
                  <label className="rc-toggle">
                    <input
                      type="checkbox"
                      checked={followUpEnabled}
                      onChange={(event) =>
                        setFollowUpEnabled(event.target.checked)
                      }
                    />
                    <span className="rc-toggle-slider" />
                  </label>
                </div>
              </div>

              <div className="form-group" style={{ marginTop: 16 }}>
                <label className="form-label">Follow-up message</label>
                <textarea
                  className="form-input"
                  rows={2}
                  value={followUpNudgeMessage}
                  disabled={!followUpEnabled}
                  onChange={(event) =>
                    setFollowUpNudgeMessage(event.target.value)
                  }
                  placeholder={DEFAULT_FOLLOW_UP_NUDGE_MESSAGE}
                />
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: 14,
                }}
              >
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">
                    Send it after (seconds of silence)
                  </label>
                  <input
                    type="number"
                    className="form-input"
                    min={FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE.min}
                    max={FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE.max}
                    step={10}
                    value={followUpNudgeAfterSeconds}
                    disabled={!followUpEnabled}
                    onChange={(event) =>
                      setFollowUpNudgeAfterSeconds(
                        Number(event.target.value) || 0,
                      )
                    }
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">
                    Then end the chat after (seconds)
                  </label>
                  <input
                    type="number"
                    className="form-input"
                    min={FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE.min}
                    max={FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE.max}
                    step={10}
                    value={followUpEndAfterNudgeSeconds}
                    disabled={!followUpEnabled}
                    onChange={(event) =>
                      setFollowUpEndAfterNudgeSeconds(
                        Number(event.target.value) || 0,
                      )
                    }
                  />
                </div>
              </div>

              <div
                style={{
                  marginTop: 12,
                  fontSize: 13,
                  color: "var(--text-muted)",
                  lineHeight: 1.5,
                }}
              >
                {followUpEnabled
                  ? `Silence for ${followUpNudgeAfterSeconds}s → “${
                      followUpNudgeMessage.trim() ||
                      DEFAULT_FOLLOW_UP_NUDGE_MESSAGE
                    }” → silence for another ${followUpEndAfterNudgeSeconds}s → chat closed.`
                  : "Off: chats are left open until the customer returns or a teammate closes them."}
              </div>
            </div>

            {/* CARD 5: Per-message feedback on the AI's replies */}
            <div className="biz-card" style={{ marginTop: 14 }}>
              <div className="biz-card-heading">
                <div className="biz-card-num">5</div>
                <div>
                  <div className="biz-card-title">
                    Rate the AI&apos;s Replies
                  </div>
                  <div className="biz-card-sub">
                    Show a like / dislike button under every AI reply in the
                    chat widget, so customers can tell you which answers helped.
                    Independent of the post-chat rating above.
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
                <div className="biz-toggle-row" style={{ borderBottom: "none" }}>
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                      }}
                    >
                      Show like / dislike on AI replies
                    </div>
                    <div
                      style={{
                        fontSize: 13.5,
                        color: "var(--text-muted)",
                        marginTop: 2,
                      }}
                    >
                      Off by default. When on, each AI reply gets a 👍 / 👎 the
                      customer can tap once; their vote is shown to your agents
                      on that message in the inbox.
                    </div>
                  </div>
                  <label className="rc-toggle">
                    <input
                      type="checkbox"
                      checked={messageFeedbackEnabled}
                      onChange={(event) =>
                        setMessageFeedbackEnabled(event.target.checked)
                      }
                    />
                    <span className="rc-toggle-slider" />
                  </label>
                </div>
              </div>
            </div>
          </>
  );
}

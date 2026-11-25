"use client";

import {
  Info,
  Lock,
  MessageCircle,
  MessagesSquare,
  Mic,
  Play,
  Repeat,
  Rocket,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import { AgentTypeCard } from "@/components/ai-agent/agent-type-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import {
  OTHER_INDUSTRY_KEY,
  OTHER_INDUSTRY_LABEL,
  OTHER_INDUSTRY_MAX_LENGTH,
  type AgentType,
  type AiToneOption,
  type BusinessIndustry,
  type VoiceOption,
} from "@/lib/ai-agent/types";
import type { NoInformationBehaviour } from "@/lib/ai-setup/types";
import type { TicketFallbackReadiness } from "@/lib/customer-service/types";
import { cn } from "@/lib/utils";

/** Upgrade/pricing destination for plan-locked sections. */
const PRICING_URL = "https://replycleverly.com/#pricing";

/** Live description text for the AI Creativity slider (index = temp * 10). */
const BIZ_TEMP_DESCS = [
  "Highly precise and factual.",
  "Very precise, minimal variation.",
  "Precise and consistent.",
  "Mostly precise, lightly varied.",
  "Slightly creative, still reliable.",
  "Balanced, precise yet engaging.",
  "Noticeably creative responses.",
  "Creative and conversational.",
  "Highly creative and expressive.",
  "Very creative, more open-ended.",
  "Maximum creativity and variety.",
];

/**
 * Presentational icon per tone key. The tone CATALOG (labels + prompts) is
 * data-driven from system_ai_tones; this map only decorates known keys, and any
 * unlisted key falls back to a neutral icon.
 */
const TONE_ICON_BY_KEY: Record<string, string> = {
  professional: "ti-briefcase",
  friendly: "ti-heart",
  formal: "ti-tie",
  casual: "ti-confetti",
  empathetic: "ti-hand-heart",
  enthusiastic: "ti-rocket",
  custom: "ti-pencil",
};
const TONE_ICON_FALLBACK = "ti-message-2";

/**
 * Synthetic "Custom" tone chip. It is NOT a system_ai_tones catalog row — it's
 * appended client-side so owners can author their own tone. When selected, the
 * read-only prompt preview is replaced by an editable field whose text becomes
 * the tonePrompt snapshot (capped + sanitized on the runtime side).
 */
export const CUSTOM_TONE_KEY = "custom";
const CUSTOM_TONE_OPTION: AiToneOption = {
  value: CUSTOM_TONE_KEY,
  label: "Custom",
  aiPrompt: null,
};
/** Max length of an owner-authored custom tone description. */
export const CUSTOM_TONE_MAX_LENGTH = 600;

/** "When No Information is Available" fallback options — single-select. */
const BIZ_FALLBACK_OPTIONS: {
  key: NoInformationBehaviour;
  label: string;
  icon: string;
}[] = [
  { key: "escalate_to_human", label: "Escalate to Human", icon: "ti-user-check" },
  {
    key: "create_ticket",
    label: "Create a ticket",
    icon: "ti-ticket",
  },
  { key: "decline_politely", label: "Politely Decline", icon: "ti-message-off" },
  { key: "custom_response", label: "Custom Response", icon: "ti-pencil" },
];

/**
 * Helper line under the fallback chips, shown only for "Create a ticket". That
 * mode never routes to a human: it raises a ticket and confirms to the
 * customer, so the one thing the owner can silently get wrong is nobody being
 * alerted about the ticket. The copy states what will happen with the CURRENT
 * Customer Service settings rather than warning unconditionally.
 *
 * @param readiness - resolved Triggers & Alerts + SMTP state, or null while the
 *   config is still loading (then the line stays neutral).
 */
function ticketFallbackHint(readiness: TicketFallbackReadiness | null): string {
  if (!readiness) {
    return "Questions the AI can’t answer are raised as a ticket instead of going to an agent. Set up Customer Service under AI Setup so your team is alerted.";
  }
  if (!readiness.teamNotified) {
    return "Tickets will be raised, but nobody will be alerted — turn on ticket alerts under AI Setup → Customer Service → Triggers & Alerts.";
  }
  if (readiness.emailAlertsEnabled && !readiness.smtpConfigured) {
    return "Tickets will be raised and your team alerted in the dashboard. Email alerts need your SMTP — add it under Settings → Integrations → Email (SMTP).";
  }
  if (readiness.emailAlertsEnabled && !readiness.hasAlertRecipients) {
    return "Tickets will be raised and your team alerted in the dashboard. Email alerts have no recipients yet — add one under AI Setup → Customer Service → Triggers & Alerts.";
  }
  return "Questions the AI can’t answer are raised as a ticket instead of going to an agent, and your team is alerted.";
}

export type StepAgentSetupProps = {
  /* Agent type + identity */
  agentType: AgentType;
  setAgentType: (value: AgentType) => void;
  businessName: string;
  setBusinessName: (value: string) => void;
  isLoadingTeam: boolean;
  /**
   * Whether the current user may edit the business identity fields (Business
   * Name, Industry, Business Description). Requires the "settings.manage"
   * permission; otherwise these fields render read-only.
   */
  canEditBusiness: boolean;
  /* Business context */
  industry: BusinessIndustry | null;
  setIndustry: (value: BusinessIndustry | null) => void;
  industries: { key: string; displayName: string }[];
  isLoadingIndustries: boolean;
  industriesError: string | null;
  description: string;
  setDescription: (value: string) => void;
  /* Voice settings */
  showVoiceSettings: boolean;
  aiVoiceAllowed: boolean;
  selectedVoice: VoiceOption | null;
  voicePreviewLoading: boolean;
  voicePreviewNote: string | null;
  previewSelectedVoice: () => Promise<void>;
  setVoiceDialogOpen: (open: boolean) => void;
  autoDetectLanguage: boolean;
  setAutoDetectLanguage: (value: boolean) => void;
  allowInterruption: boolean;
  setAllowInterruption: (value: boolean) => void;
  advVoiceOpen: boolean;
  setAdvVoiceOpen: Dispatch<SetStateAction<boolean>>;
  voiceSpeed: number;
  setVoiceSpeed: (value: number) => void;
  voiceMinSilence: number;
  setVoiceMinSilence: (value: number) => void;
  voiceEndSilence: number;
  setVoiceEndSilence: (value: number) => void;
  voiceMaxDuration: number;
  setVoiceMaxDuration: (value: number) => void;
  voiceMinSpeech: number;
  setVoiceMinSpeech: (value: number) => void;
  voicePopupDelay: number;
  setVoicePopupDelay: (value: number) => void;
  /* Creativity, tone */
  temperature: number;
  setTemperature: (value: number) => void;
  tone: string;
  setTone: (value: string) => void;
  /** Tone-of-Voice catalog (system_ai_tones) — chips + read-only prompt. */
  tones: AiToneOption[];
  /** Owner-authored tone text, shown/edited when the "Custom" chip is active. */
  customTone: string;
  setCustomTone: (value: string) => void;
  /* Fallback */
  fallbackMode: NoInformationBehaviour;
  setFallbackMode: (value: NoInformationBehaviour) => void;
  fallbackResponse: string;
  setFallbackResponse: (value: string) => void;
  /** Ticket-alert readiness behind the "Create a ticket" hint; null until the
   *  wizard's config load resolves. */
  ticketFallback: TicketFallbackReadiness | null;
};

/** Wizard step 1 — AI Agent identity, context, voice, and behaviour. */
export function StepAgentSetup(props: StepAgentSetupProps) {
  const {
    agentType,
    setAgentType,
    businessName,
    setBusinessName,
    isLoadingTeam,
    canEditBusiness,
    industry,
    setIndustry,
    industries,
    isLoadingIndustries,
    industriesError,
    description,
    setDescription,
    showVoiceSettings,
    aiVoiceAllowed,
    selectedVoice,
    voicePreviewLoading,
    voicePreviewNote,
    previewSelectedVoice,
    setVoiceDialogOpen,
    autoDetectLanguage,
    setAutoDetectLanguage,
    allowInterruption,
    setAllowInterruption,
    advVoiceOpen,
    setAdvVoiceOpen,
    voiceSpeed,
    setVoiceSpeed,
    voiceMinSilence,
    setVoiceMinSilence,
    voiceEndSilence,
    setVoiceEndSilence,
    voiceMaxDuration,
    setVoiceMaxDuration,
    voiceMinSpeech,
    setVoiceMinSpeech,
    voicePopupDelay,
    setVoicePopupDelay,
    temperature,
    setTemperature,
    tone,
    setTone,
    tones,
    customTone,
    setCustomTone,
    fallbackMode,
    setFallbackMode,
    fallbackResponse,
    setFallbackResponse,
    ticketFallback,
  } = props;

  // Append the synthetic "Others" option after the catalog industries (guard
  // against a future catalog row with the same key so it never renders twice).
  const industryOptions: { key: string; displayName: string }[] = [
    ...industries.filter((entry) => entry.key !== OTHER_INDUSTRY_KEY),
    { key: OTHER_INDUSTRY_KEY, displayName: OTHER_INDUSTRY_LABEL },
  ];
  const isOtherIndustry = industry?.key === OTHER_INDUSTRY_KEY;

  const isCustomTone = tone === CUSTOM_TONE_KEY;

  // Only "Create a ticket" depends on Customer Service being set up; the other
  // three modes are self-contained.
  const fallbackHint =
    fallbackMode === "create_ticket" ? ticketFallbackHint(ticketFallback) : null;
  // Append the synthetic "Custom" chip after the catalog tones (guard against a
  // future catalog row with the same key so it never renders twice).
  const toneOptions: AiToneOption[] = [
    ...tones.filter((option) => option.value !== CUSTOM_TONE_KEY),
    CUSTOM_TONE_OPTION,
  ];
  return (
          <>
            <div className="biz-step-title">AI Agent</div>
            <p className="biz-step-desc">
              Configure your AI agent&apos;s identity, type, business context,
              and behaviour to deliver accurate, on-brand responses.
            </p>

            {/* CARD 1: Agent Type */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">1</div>
                <div>
                  <div className="biz-card-title">Agent Type</div>
                  <div className="biz-card-sub">
                    Choose whether your AI agent communicates via text, voice, or
                    both. You can change this at any time.
                  </div>
                </div>
              </div>
              <div className="mt-[18px] grid max-w-[560px] grid-cols-1 gap-3 sm:grid-cols-3">
                {/* Until the team loads, `agentType` still holds the "text"
                    default — rendering the cards would show Text Only as
                    selected and then visibly switch to the saved choice. The
                    skeletons match the card footprint so nothing shifts. */}
                {isLoadingTeam ? (
                  <>
                    <Skeleton className="h-[176px] w-full rounded-[10px]" />
                    <Skeleton className="h-[176px] w-full rounded-[10px]" />
                    <Skeleton className="h-[176px] w-full rounded-[10px]" />
                  </>
                ) : (
                  <>
                    <AgentTypeCard
                      title="Text Only"
                      description="Chat widget, WhatsApp, Instagram & more"
                      icon={MessageCircle}
                      iconColor="var(--accent)"
                      iconBg="var(--accent-soft)"
                      iconBorder="var(--accent-border)"
                      selected={agentType === "text"}
                      onSelect={() => setAgentType("text")}
                    />
                    <AgentTypeCard
                      title="Voice Only"
                      description="Phone calls & voice interactions"
                      icon={Mic}
                      iconColor="#5C8DEE"
                      iconBg="#1A2340"
                      iconBorder="var(--border)"
                      selected={agentType === "voice"}
                      onSelect={() => setAgentType("voice")}
                    />
                    <AgentTypeCard
                      title="Text + Voice"
                      description="Full omnichannel experience"
                      icon={MessagesSquare}
                      iconColor="#22C55E"
                      iconBg="#1A3020"
                      iconBorder="var(--border)"
                      selected={agentType === "hybrid"}
                      onSelect={() => setAgentType("hybrid")}
                    />
                  </>
                )}
              </div>
            </div>

            {/* CARD 2: Business Name */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">2</div>
                <div>
                  <div className="biz-card-title">Business Name</div>
                  <div className="biz-card-sub">
                    Used internally so your AI knows your business name. This is{" "}
                    <strong>not</strong> shown to customers.
                  </div>
                </div>
              </div>
              <div className="form-group mt-4 max-w-[440px]">
                <label className="form-label" htmlFor="business-name">
                  Business Name{" "}
                  <span style={{ color: "var(--danger)" }}>*</span>
                </label>
                {isLoadingTeam ? (
                  <Skeleton className="h-[42px] w-full rounded-[10px]" />
                ) : (
                  <input
                    id="business-name"
                    type="text"
                    className={cn(
                      "form-input",
                      !canEditBusiness && "cursor-default opacity-75",
                    )}
                    value={businessName}
                    onChange={(event) => setBusinessName(event.target.value)}
                    placeholder="e.g. Support Bot, Sales Assistant"
                    required
                    readOnly={!canEditBusiness}
                    aria-readonly={!canEditBusiness}
                  />
                )}
              </div>
            </div>

            {/* CARD 3: Business Context */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">3</div>
                <div>
                  <div className="biz-card-title">Business Context</div>
                  <div className="biz-card-sub">
                    Tell the AI about your industry and business so it can respond
                    accurately and on-brand for every customer.
                  </div>
                </div>
              </div>
              <div className="form-group mt-4 max-w-[500px]">
                <label className="form-label" htmlFor="industry">
                  Industry <span style={{ color: "var(--danger)" }}>*</span>
                </label>
                {isLoadingTeam ? (
                  <Skeleton className="h-[42px] w-[220px] rounded-[10px]" />
                ) : (
                  <Select
                    value={industry?.key ?? ""}
                    onValueChange={(value) => {
                      const entry = industryOptions.find(
                        (item) => item.key === value,
                      );
                      if (!entry) {
                        setIndustry(null);
                        return;
                      }
                      // Selecting "Others" opens a free-text field below; preserve
                      // any text already typed if it was previously selected.
                      setIndustry(
                        entry.key === OTHER_INDUSTRY_KEY
                          ? {
                              key: entry.key,
                              displayName: entry.displayName,
                              customLabel: industry?.customLabel ?? "",
                            }
                          : { key: entry.key, displayName: entry.displayName },
                      );
                    }}
                    disabled={isLoadingIndustries || !canEditBusiness}
                  >
                    <SelectTrigger id="industry" className="biz-industry-select">
                      <SelectValue
                        placeholder={
                          isLoadingIndustries
                            ? "Loading industries..."
                            : industriesError
                              ? "Unable to load industries"
                              : "Choose your industry..."
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {industryOptions.map((entry) => (
                        <SelectItem key={entry.key} value={entry.key}>
                          {entry.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {industriesError ? (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    {industriesError}
                  </p>
                ) : null}
                {isOtherIndustry ? (
                  <div className="form-group mt-3">
                    <label className="form-label" htmlFor="industry-other">
                      Please specify your industry{" "}
                      <span style={{ color: "var(--danger)" }}>*</span>
                    </label>
                    <input
                      id="industry-other"
                      type="text"
                      className={cn(
                        "form-input",
                        !canEditBusiness && "cursor-default opacity-75",
                      )}
                      value={industry?.customLabel ?? ""}
                      maxLength={OTHER_INDUSTRY_MAX_LENGTH}
                      onChange={(event) =>
                        setIndustry({
                          key: OTHER_INDUSTRY_KEY,
                          displayName: OTHER_INDUSTRY_LABEL,
                          customLabel: event.target.value,
                        })
                      }
                      placeholder="e.g. Pet grooming, Event planning, Solar installation"
                      required
                      readOnly={!canEditBusiness}
                      aria-readonly={!canEditBusiness}
                    />
                    <div className="mt-1 text-right text-[11px] text-[var(--text-dim)]">
                      {(industry?.customLabel ?? "").length}/
                      {OTHER_INDUSTRY_MAX_LENGTH}
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="form-group mt-1 max-w-[640px]">
                <label className="form-label" htmlFor="description">
                  Business Description{" "}
                  <span style={{ color: "var(--danger)" }}>*</span>
                </label>
                {isLoadingTeam ? (
                  <Skeleton className="h-[130px] w-full rounded-[10px]" />
                ) : (
                  <textarea
                    id="description"
                    className="form-input"
                    rows={6}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="Describe your business, what you do, your products or services, target customers, and communication style, or any information, so the AI can better understand your business and respond accurately based on your industry and operations."
                    style={{
                      resize: "vertical",
                      minHeight: 130,
                      lineHeight: 1.7,
                      fontSize: 13,
                      ...(!canEditBusiness
                        ? { opacity: 0.75, cursor: "default" }
                        : {}),
                    }}
                    required
                    readOnly={!canEditBusiness}
                    aria-readonly={!canEditBusiness}
                  />
                )}
                <div
                  className="mt-2.5 flex max-w-[640px] items-start gap-2.5 rounded-[10px] px-[15px] py-3"
                  style={{
                    background: "var(--accent-softest)",
                    border: "1px solid var(--accent-border)",
                  }}
                >
                  <Info
                    className="mt-px size-[15px] shrink-0"
                    style={{ color: "var(--accent)" }}
                    aria-hidden
                  />
                  <span className="text-[13px] leading-[1.6] text-[var(--text-body)]">
                    The more specific you are, the better your AI will understand
                    your business and serve your customers.
                  </span>
                </div>
              </div>
            </div>

            {/* CARD 4: Voice Settings (Voice / Text+Voice only) */}
            {showVoiceSettings ? (
              <div className="biz-card">
                <div className="biz-card-heading">
                  <div
                    className="biz-card-num"
                    style={{
                      background: "#1A2340",
                      borderColor: "#2A3560",
                      color: "#5C8DEE",
                    }}
                  >
                    <Mic className="size-[13px]" aria-hidden />
                  </div>
                  <div>
                    <div className="biz-card-title">Voice Settings</div>
                    <div className="biz-card-sub">
                      Select your agent&apos;s voice, language detection
                      behaviour, and call interruption settings.
                    </div>
                  </div>
                </div>

                {!aiVoiceAllowed ? (
                  <div
                    className="mt-[18px] flex max-w-[600px] flex-col gap-2.5 rounded-[12px] px-4 py-3.5"
                    style={{
                      background: "var(--accent-softest)",
                      border: "1px solid var(--accent-border)",
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <Lock
                        className="size-[15px] shrink-0"
                        style={{ color: "var(--accent)" }}
                        aria-hidden
                      />
                      <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                        AI Voice is available on the Starter plan and above
                      </span>
                    </div>
                    <p className="text-[13px] leading-[1.6] text-[var(--text-muted)]">
                      Upgrade your plan to configure a voice agent: select a
                      voice, tune language detection, interruption, and advanced
                      call behaviour.
                    </p>
                    <a
                      href={PRICING_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex w-fit items-center gap-1.5 rounded-[9px] px-3.5 py-2 text-[13px] font-semibold no-underline"
                      style={{
                        background: "var(--accent)",
                        color: "var(--accent-fg)",
                      }}
                    >
                      <Rocket className="size-[14px]" aria-hidden /> Upgrade plan
                    </a>
                  </div>
                ) : null}

                <fieldset
                  disabled={!aiVoiceAllowed}
                  className="m-0 border-0 p-0"
                  style={
                    aiVoiceAllowed
                      ? undefined
                      : { opacity: 0.55, pointerEvents: "none" }
                  }
                >
                <div className="mt-[18px] max-w-[600px]">
                  <label className="form-label mb-2 block">Selected Voice</label>
                  <div
                    className="flex items-center gap-3 rounded-[12px] px-4 py-3.5"
                    style={{
                      background: "var(--bg-input)",
                      border: "1.5px solid var(--border)",
                    }}
                  >
                    <div
                      className="flex size-[42px] shrink-0 items-center justify-center rounded-full"
                      style={{
                        background:
                          "linear-gradient(135deg,#3B82F6,#9575CD)",
                      }}
                    >
                      <Mic className="size-[18px] text-white" aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-display text-[15px] font-bold leading-[1.2] text-[var(--text-primary)]">
                        {selectedVoice?.name ?? "No voice selected"}
                      </div>
                      <div className="mt-[3px] text-[13px] text-[var(--text-muted)]">
                        {selectedVoice ? selectedVoice.description : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button
                        type="button"
                        className="btn-accent"
                        style={{ fontSize: 13.5, padding: "8px 16px" }}
                        aria-label="Preview voice"
                        onClick={previewSelectedVoice}
                        disabled={voicePreviewLoading || !selectedVoice}
                      >
                        <Play className="size-[13px]" aria-hidden />{" "}
                        {voicePreviewLoading ? "Playing…" : "Play"}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ fontSize: 13.5, padding: "8px 14px" }}
                        onClick={() => setVoiceDialogOpen(true)}
                      >
                        <Repeat className="size-[13px]" aria-hidden /> Change
                      </button>
                    </div>
                  </div>
                  {voicePreviewNote ? (
                    <div className="mt-2 text-[12.5px] text-[var(--text-muted)]">
                      {voicePreviewNote}
                    </div>
                  ) : null}
                </div>

                <div
                  className="mt-3.5 max-w-[600px] rounded-[12px] px-4 py-1"
                  style={{
                    background: "var(--bg-panel)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div className="biz-toggle-row">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Auto Detect Language
                      </div>
                      <div className="mt-0.5 text-[13.5px] text-[var(--text-muted)]">
                        The agent detects the customer&apos;s language
                        automatically and responds accordingly.
                      </div>
                    </div>
                    <label className="rc-toggle">
                      <input
                        type="checkbox"
                        checked={autoDetectLanguage}
                        onChange={(event) =>
                          setAutoDetectLanguage(event.target.checked)
                        }
                      />
                      <span className="rc-toggle-slider" />
                    </label>
                  </div>
                  <div className="biz-toggle-row">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Allow Interruption
                      </div>
                      <div className="mt-0.5 text-[13.5px] text-[var(--text-muted)]">
                        Customers can interrupt the agent&apos;s speech at any
                        time during the call.
                      </div>
                    </div>
                    <label className="rc-toggle">
                      <input
                        type="checkbox"
                        checked={allowInterruption}
                        onChange={(event) =>
                          setAllowInterruption(event.target.checked)
                        }
                      />
                      <span className="rc-toggle-slider" />
                    </label>
                  </div>
                  {/* Advanced Voice Settings (mockup #bizAdvVoicePanel) */}
                  <div
                    className="biz-toggle-row"
                    style={{ borderBottom: "none", paddingBottom: 0 }}
                  >
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Advanced Voice Settings
                      </div>
                      <div className="mt-0.5 text-[13.5px] text-[var(--text-muted)]">
                        Fine-tune your AI agent&apos;s voice behaviour for better
                        conversations.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 13,
                        padding: "8px 14px",
                      }}
                      aria-expanded={advVoiceOpen}
                      onClick={() => setAdvVoiceOpen((open) => !open)}
                    >
                      <i className="ti ti-settings-2" aria-hidden /> Configure
                      <i
                        className="ti ti-chevron-down"
                        aria-hidden
                        style={{
                          transition: "transform 0.22s",
                          transform: advVoiceOpen
                            ? "rotate(180deg)"
                            : "rotate(0deg)",
                        }}
                      />
                    </button>
                  </div>

                  {advVoiceOpen ? (
                    <div className="biz-adv-voice-panel" style={{ paddingBottom: 14 }}>
                      <div
                        className="mt-3 mb-[18px] flex items-start gap-2 rounded-[9px] px-3.5 py-2.5 text-[13.5px] leading-[1.6] text-[var(--text-muted)]"
                        style={{
                          background: "var(--accent-softest)",
                          border: "1px solid var(--accent-border)",
                        }}
                      >
                        <Info
                          className="mt-px size-[14px] shrink-0"
                          style={{ color: "var(--accent)" }}
                          aria-hidden
                        />
                        Adjust speech parameters to get the best call experience.
                        Defaults work well for most setups.
                      </div>
                      <div className="biz-adv-voice-grid">
                        <div className="biz-adv-voice-field">
                          <label>Speaking Speed</label>
                          <input
                            type="number"
                            className="form-input"
                            value={voiceSpeed}
                            min={0.5}
                            max={2}
                            step={0.1}
                            onChange={(event) =>
                              setVoiceSpeed(Number(event.target.value) || 1)
                            }
                          />
                        </div>
                        <div className="biz-adv-voice-field">
                          <label>Min Silence Duration (s)</label>
                          <input
                            type="number"
                            className="form-input"
                            value={voiceMinSilence}
                            min={0.1}
                            max={5}
                            step={0.1}
                            onChange={(event) =>
                              setVoiceMinSilence(
                                Number(event.target.value) || 0.5,
                              )
                            }
                          />
                        </div>
                        <div className="biz-adv-voice-field">
                          <label>End Call on Silence (s)</label>
                          <input
                            type="number"
                            className="form-input"
                            value={voiceEndSilence}
                            min={5}
                            max={300}
                            step={5}
                            onChange={(event) =>
                              setVoiceEndSilence(
                                Number(event.target.value) || 60,
                              )
                            }
                          />
                        </div>
                        <div className="biz-adv-voice-field">
                          <label>Max Call Duration (min)</label>
                          <input
                            type="number"
                            className="form-input"
                            value={voiceMaxDuration}
                            min={1}
                            max={60}
                            step={1}
                            onChange={(event) =>
                              setVoiceMaxDuration(
                                Number(event.target.value) || 10,
                              )
                            }
                          />
                        </div>
                        <div className="biz-adv-voice-field">
                          <label>Min Speech Duration (s)</label>
                          <input
                            type="number"
                            className="form-input"
                            value={voiceMinSpeech}
                            min={0.05}
                            max={2}
                            step={0.05}
                            onChange={(event) =>
                              setVoiceMinSpeech(
                                Number(event.target.value) || 0.35,
                              )
                            }
                          />
                        </div>
                        <div className="biz-adv-voice-field">
                          <label>Widget Popup Delay (s)</label>
                          <input
                            type="number"
                            className="form-input"
                            value={voicePopupDelay}
                            min={0}
                            max={30}
                            step={0.1}
                            onChange={(event) =>
                              setVoicePopupDelay(
                                Number(event.target.value) || 0,
                              )
                            }
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
                </fieldset>
              </div>
            ) : null}

            {/* CARD 5: AI Creativity Level */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">{showVoiceSettings ? 5 : 4}</div>
                <div>
                  <div className="biz-card-title">AI Creativity Level</div>
                  <div className="biz-card-sub">
                    Control how precise or creative your AI&apos;s responses are.
                    Precise is better for factual support; creative for engaging
                    sales conversations.
                  </div>
                </div>
              </div>
              <div className="mt-5 max-w-[560px]">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[13.5px] font-medium text-[var(--text-muted)]">
                    Precise
                  </span>
                  <div
                    className="min-w-[48px] rounded-[8px] px-3.5 py-1 text-center text-[13px] font-bold"
                    style={{
                      background: "var(--accent)",
                      color: "var(--accent-fg)",
                    }}
                  >
                    {temperature.toFixed(1)}
                  </div>
                  <span className="text-[13.5px] font-medium text-[var(--text-muted)]">
                    Creative
                  </span>
                </div>
                <Slider
                  value={[temperature]}
                  min={0}
                  max={1}
                  step={0.1}
                  onValueChange={([value]) => setTemperature(value ?? 0.7)}
                />
                <div
                  className="mt-3 rounded-[8px] p-2 text-center text-[13.5px] italic text-[var(--text-muted)]"
                  style={{ background: "var(--bg-input)" }}
                >
                  {BIZ_TEMP_DESCS[Math.round(temperature * 10)] ??
                    "Balanced, precise yet engaging."}
                </div>
              </div>
            </div>

            {/* CARD 6: Tone of Voice */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">{showVoiceSettings ? 6 : 5}</div>
                <div>
                  <div className="biz-card-title">Tone of Voice</div>
                  <div className="biz-card-sub">
                    Choose the overall personality and communication style of your
                    AI agent.
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {toneOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={cn(
                      "biz-tone-btn",
                      tone === option.value && "active",
                    )}
                    onClick={() => setTone(option.value)}
                  >
                    <i
                      className={cn(
                        "ti",
                        TONE_ICON_BY_KEY[option.value] ?? TONE_ICON_FALLBACK,
                      )}
                      style={{ fontSize: 13 }}
                      aria-hidden
                    />{" "}
                    {option.label}
                  </button>
                ))}
              </div>
              {/* Preset tones are self-descriptive (the chip says it all), so no
                  extra box is shown for them. Only the "Custom" tone needs a
                  free-text field: the owner's text becomes the tonePrompt the AI
                  receives, so it is length-capped here and sanitized against
                  prompt injection on the runtime side. */}
              {isCustomTone ? (
                <div className="form-group mt-3.5 max-w-[600px]">
                  <label className="form-label" htmlFor="custom-tone">
                    Describe your tone
                  </label>
                  <textarea
                    id="custom-tone"
                    className="form-input"
                    rows={3}
                    value={customTone}
                    maxLength={CUSTOM_TONE_MAX_LENGTH}
                    onChange={(event) => setCustomTone(event.target.value)}
                    placeholder="e.g. Speak like a calm, witty concierge with dry humour, never pushy, and always one step ahead of what the customer needs."
                    style={{
                      resize: "vertical",
                      minHeight: 72,
                      lineHeight: 1.7,
                      fontSize: 13,
                    }}
                  />
                  <div className="mt-1 text-right text-[11px] text-[var(--text-dim)]">
                    {customTone.length}/{CUSTOM_TONE_MAX_LENGTH}
                  </div>
                </div>
              ) : null}
            </div>

            {/* CARD 7: When No Information is Available */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">{showVoiceSettings ? 7 : 6}</div>
                <div>
                  <div className="biz-card-title">
                    When No Information is Available
                  </div>
                  <div className="biz-card-sub">
                    Choose how your AI agent should respond when it doesn&apos;t
                    have a confident answer, so no customer ever feels ignored.
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {BIZ_FALLBACK_OPTIONS.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    className={cn(
                      "biz-tone-btn",
                      fallbackMode === option.key && "active",
                    )}
                    onClick={() => setFallbackMode(option.key)}
                  >
                    <i
                      className={cn("ti", option.icon)}
                      style={{ fontSize: 13 }}
                      aria-hidden
                    />{" "}
                    {option.label}
                  </button>
                ))}
              </div>
              {fallbackHint ? (
                <div className="mt-2.5 max-w-[680px] text-[12.5px] italic leading-relaxed text-[var(--text-muted)]">
                  {fallbackHint}
                </div>
              ) : null}
              <div className="form-group mt-3.5 max-w-[680px]">
                <label className="form-label" htmlFor="fallback-response">
                  Fallback message shown to the customer
                </label>
                <textarea
                  id="fallback-response"
                  className="form-input"
                  rows={4}
                  value={fallbackResponse}
                  onChange={(event) => setFallbackResponse(event.target.value)}
                  disabled={fallbackMode !== "custom_response"}
                  placeholder={
                    fallbackMode === "custom_response"
                      ? "e.g. That's a great question! I want to make sure you get the right answer. Could I take your name, email, and mobile number? One of our team members will get back to you as soon as possible."
                      : "Select “Custom Response” above to write your own fallback message."
                  }
                  style={{
                    resize: "vertical",
                    minHeight: 90,
                    lineHeight: 1.7,
                    fontSize: 13,
                    opacity: fallbackMode === "custom_response" ? 1 : 0.55,
                    cursor:
                      fallbackMode === "custom_response" ? "text" : "not-allowed",
                  }}
                />
              </div>
            </div>
          </>
  );
}

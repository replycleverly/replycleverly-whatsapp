/**
 * ReplyCleverly — AI Setup configuration contracts.
 *
 * These describe the jsonb config columns on `teams`:
 *   - agent_runtime_config    → AgentRuntimeConfig
 *   - customer_service_config → CustomerServiceConfig
 *   - reviews_config          → ReviewsConfig
 *   - data_collection_config  → DataCollectionConfig
 *
 * All config is PER-BUSINESS (one team = one business/workspace).
 * The runtime engine treats these as STRICT instructions: whatever the
 * business owner configures here is followed without compromise.
 */

/* ────────────────────────────────────────────────────────────────────────
   AI Agent — runtime behaviour
   ──────────────────────────────────────────────────────────────────────── */

export type AgentChannelKey = "website" | "voice" | "sms";

export type VoiceProvider =
  | "twilio"
  | "telnyx"
  | "exotel"
  | "sip" // generic SIP / FreePBX
  | "none";

/**
 * How the agent behaves when it has no confident answer (wizard card 6). Stored
 * as agent_behaviour_config.behaviour_on_no_information; the widget worker reads
 * it directly to drive real behaviour (chat-room.ts + fallback-mode.ts).
 *  - "escalate_to_human" : escalate to a live agent (ticket on wait-timeout)
 *  - "create_ticket"     : open a support ticket directly for team follow-up
 *  - "decline_politely"  : politely decline, no handoff
 *  - "custom_response"   : reply with the owner's message (teams.fallback_response)
 */
export const NO_INFORMATION_BEHAVIOURS = [
  "escalate_to_human",
  "create_ticket",
  "decline_politely",
  "custom_response",
] as const;

export type NoInformationBehaviour = (typeof NO_INFORMATION_BEHAVIOURS)[number];

/**
 * Advanced voice (speech) tuning surfaced in the wizard's "Advanced Voice
 * Settings" panel. Additive — all fields have sensible defaults so existing
 * stored configs without this object continue to work unchanged.
 */
export interface AdvancedVoiceSettings {
  /** Speaking speed multiplier. 1.0 = normal, 0.5 = slower, 2.0 = faster. */
  speed: number;
  /** Minimum seconds of silence before the AI begins its reply. */
  minSilenceSeconds: number;
  /** Auto-end the call after this many seconds of no detected speech. */
  endSilenceSeconds: number;
  /** Maximum call length in minutes before it is automatically ended. */
  maxDurationMinutes: number;
  /** Minimum speech length (seconds) before the AI starts processing a reply. */
  minSpeechSeconds: number;
  /** Seconds to wait before the voice widget appears after page load. */
  popupDelaySeconds: number;
}

export interface AgentRuntimeConfig {
  // NOTE: the AI persona name ("Agent Display Name") is NOT here — it lives in
  // chatbot_scripts.appearance.agentDisplayName (the widget embed config), so the
  // whole Appearance step saves to one target. The company name is teams.name.
  /** Optional admin-set generation tuning (no wizard UI). */
  topP?: number;
  topK?: number;
  maxOutputTokens?: number;
  /** Free-text "AI Assist" rules layered on top of the Master Prompt + industry profile. */
  aiAssist: string;
  /** Always reply in the customer's own language (100+ languages). */
  replyInCustomerLanguage: boolean;
  /** Channels this business has enabled. Website is always available. */
  channels: Record<AgentChannelKey, boolean>;
  voice: {
    enabled: boolean;
    provider: VoiceProvider;
    /** Per-business greeting spoken/sent at the start of a session. */
    greeting: string;
    /** Inbound only (no outbound dialling) per product policy. */
    inboundOnly: boolean;
    /**
     * Selected Google Gemini prebuilt voice name (e.g. "Kore", "Puck").
     * Used by the Gemini TTS preview now and the future Gemini Live
     * audio-to-audio build. Must be one of the published prebuilt names.
     */
    voiceName: string;
    /** Auto-detect the caller's spoken language and reply in it. */
    autoDetectLanguage: boolean;
    /** Allow the caller to interrupt (barge in on) the AI while it speaks. */
    allowInterruption: boolean;
    /** Ask the caller for feedback at the end of the call. */
    askForFeedback: boolean;
    /** Advanced speech tuning (wizard "Advanced Voice Settings" panel). */
    advanced: AdvancedVoiceSettings;
  };
  /** Cache-first: serve FAQ / semantic cache hits before calling the model. */
  cacheEnabled: boolean;
  /**
   * Ring the waiting-customer alert on this business's agent dashboards.
   *
   * The alert repeats until the conversation is claimed (or falls back to a
   * ticket), so a business that works in a quiet room can switch the sound off
   * entirely from Settings → Live Agents. False silences the ALERT only — the
   * toast and the Unassigned inbox are unaffected, so nothing is hidden.
   *
   * Per business, and separate from the per-browser mute in the dashboard
   * header: an agent may silence their own machine, but this switches it off
   * for everyone in the business.
   */
  queueAlertSoundEnabled: boolean;
  /**
   * Per-channel "AI responding" toggles surfaced in the Deployment step.
   * Key = channel id (website, whatsapp, instagram, facebook, telegram, line,
   * twitter, sms, voice). When true the AI responds on that channel; false
   * stops it. Channels are connected under Settings → Integrations.
   */
  deploymentChannels: Record<string, boolean>;
  /**
   * Per-channel "AI replies to comments" toggles (instagram, facebook, tiktok).
   * Off unless a channel is set true: comments are public posts, so the AI stays
   * out of them until the business switches it on. Stories are never AI-answered.
   * Read by the chat worker (utils/team-metadata.ts isCommentAiEnabled).
   */
  commentAiChannels: Record<string, boolean>;
  /**
   * Safe test mode: until real AI provider keys are added, the engine returns a
   * clearly-labelled canned reply that still respects the configured rules.
   * Flips to false automatically once keys are present.
   */
  testMode: boolean;
}

export function defaultAdvancedVoiceSettings(): AdvancedVoiceSettings {
  return {
    speed: 1,
    minSilenceSeconds: 0.5,
    endSilenceSeconds: 60,
    maxDurationMinutes: 10,
    minSpeechSeconds: 0.35,
    popupDelaySeconds: 0.1,
  };
}

export function defaultAgentRuntimeConfig(): AgentRuntimeConfig {
  return {
    aiAssist: "",
    replyInCustomerLanguage: true,
    channels: { website: true, voice: false, sms: false },
    voice: {
      enabled: false,
      provider: "none",
      greeting: "",
      inboundOnly: true,
      voiceName: "Kore",
      autoDetectLanguage: true,
      allowInterruption: true,
      askForFeedback: false,
      advanced: defaultAdvancedVoiceSettings(),
    },
    cacheEnabled: true,
    queueAlertSoundEnabled: true,
    deploymentChannels: { website: true },
    commentAiChannels: {},
    testMode: true,
  };
}

/* ────────────────────────────────────────────────────────────────────────
   AI Agent — behaviour config (teams.agent_behaviour_config)

   The three "core behaviour" cards of the wizard, split out of
   agent_runtime_config to keep that column focused. Keys are snake_case to
   match the stored jsonb exactly (the widget worker reads them raw).
   ──────────────────────────────────────────────────────────────────────── */

export interface AgentToneOfVoice {
  /** Tone key from system_ai_tones (e.g. 'professional'), or 'custom'. */
  mode: string;
  /**
   * Snapshot of the tone's prompt text (system_ai_tones.ai_prompt), frozen when
   * the wizard is saved — what the runtime engines inject (they never query
   * system_ai_tones). For a custom tone this is the owner's own text.
   */
  prompt: string;
  /** Free-text additional tone notes (optional). */
  additional_note: string;
}

export interface AgentBehaviourConfig {
  /** AI temperature (0–1) from the wizard's Creativity slider. */
  ai_temp: number;
  tone_of_voice: AgentToneOfVoice;
  /** What the agent does when it has no confident answer. */
  behaviour_on_no_information: NoInformationBehaviour;
}

export function defaultAgentBehaviourConfig(): AgentBehaviourConfig {
  return {
    ai_temp: 0.5,
    tone_of_voice: { mode: "professional", prompt: "", additional_note: "" },
    behaviour_on_no_information: "escalate_to_human",
  };
}

/* ────────────────────────────────────────────────────────────────────────
   Customer Service — escalation, tickets, SLA, email templates
   ──────────────────────────────────────────────────────────────────────── */

export type TicketPriorityKey = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

/**
 * Expected answer type of a ticket field. Drives the wizard's type dropdown and
 * tells consumers what shape of value to expect on the ticket.
 *
 * Deliberately its own vocabulary rather than a re-export of
 * DATA_COLLECTION_FIELD_TYPES: the two configs answer different questions
 * (what the AI asks mid-chat vs. what a ticket carries) and should be free to
 * diverge.
 */
export const TICKET_FIELD_TYPES = [
  "text",
  "number",
  "email",
  "phone",
  "date",
] as const;

export type TicketFieldType = (typeof TICKET_FIELD_TYPES)[number];

/** One field carried on a ticket — standard or business-defined. */
export interface TicketFieldDefinition {
  key: string;
  label: string;
  type: TicketFieldType;
  required: boolean;
}

/**
 * What every ticket collects. Stored in its own `teams.ticket_fields` column
 * (drizzle/teams_ticket_fields_column.sql), NOT in customer_service_config.
 *
 * There is no per-field "what the AI asks" prompt here on purpose — these
 * describe the ticket's shape, not a conversation script.
 */
export interface TicketFieldsConfig {
  /** The four core fields: always collected, always required, never editable. */
  standard: TicketFieldDefinition[];
  /** Business-defined extras: label + type + required. */
  additional: TicketFieldDefinition[];
}

/**
 * Canonical standard fields. Persisted alongside the additional ones so the
 * column fully describes a ticket, but always re-derived from this list on read
 * (see mergeTicketFields) so a stale row can never change them.
 */
export const STANDARD_TICKET_FIELDS: readonly TicketFieldDefinition[] = [
  { key: "name", label: "Name", type: "text", required: true },
  { key: "email", label: "Email", type: "email", required: true },
  { key: "phone", label: "Phone", type: "phone", required: true },
  { key: "complaint", label: "Complaint", type: "text", required: true },
] as const;

export function defaultTicketFields(): TicketFieldsConfig {
  return {
    standard: STANDARD_TICKET_FIELDS.map((field) => ({ ...field })),
    additional: [],
  };
}

/**
 * SLA target pair per priority, stored as whole minutes so the values are
 * measurable against real ticket timestamps (first_response_at / resolved_at).
 * `0` means "no target" for that leg. Rendered for humans via
 * lib/customer-service/sla.ts → formatSlaMinutes.
 */
export interface SlaTarget {
  firstResponseMinutes: number;
  resolutionMinutes: number;
}

/** A business-defined custom email template. */
export interface CustomEmailTemplate {
  name: string;
  subject: string;
  body: string;
  enabled: boolean;
}

export interface CustomerServiceConfig {
  triggersAlerts: {
    /** Escalate when the customer is detected as frustrated/angry. */
    frustrationEscalation: boolean;
    /** Words/phrases that force immediate escalation + ticket. */
    triggerWords: string[];
    /** Internal recipients alerted (alerts always sent from alert@replycleverly.com). */
    alertRecipients: string[];
    /** All sentiments may trigger alerts when matched (per spec). */
    alertOnAllSentiments: boolean;
    /** Send an instant email alert to the recipients when a ticket is raised. */
    emailAlertsEnabled: boolean;
    /** Pop a dashboard/bell notification when a ticket is raised. */
    dashboardAlertsEnabled: boolean;
  };
  general: {
    /**
     * Human-friendly ticket numbering, e.g. prefix 'RC-' start 1000. The
     * actual sequence lives in team_ticket_counters (seeded from ticketStart
     * on the first ticket); once numbering starts, ticketStart is locked.
     */
    ticketPrefix: string;
    ticketStart: number;
    /** SLA targets in minutes (first response + resolution) per priority. */
    slaTargets: Record<TicketPriorityKey, SlaTarget>;
    /**
     * Only a human can close a ticket by default. Admin may opt-in to allow
     * the AI to close resolved tickets.
     */
    aiCanCloseTickets: boolean;
  };
  /** Own column since drizzle/teams_ticket_fields_column.sql. */
  ticketFields: TicketFieldsConfig;
  /**
   * Ticket-level settings (currently ticket CSAT email). Own column
   * `teams.ticket_config`; surfaced in the wizard alongside the rest so the
   * single Save button persists it too.
   */
  ticketConfig: TicketConfig;
  /**
   * Email templates use the business's OWN SMTP. If no SMTP is configured,
   * ReplyCleverly sends NO customer-facing email. Variables:
   * {ticket_id} {customer_name} {support_team_name} {resolution_note}
   */
  emailTemplates: {
    ticketCreated: { enabled: boolean; subject: string; body: string };
    ticketResolved: { enabled: boolean; subject: string; body: string };
    couldNotReach: { enabled: boolean; subject: string; body: string };
    /** Business-defined custom templates added in the wizard. */
    customTemplates: CustomEmailTemplate[];
  };
  /**
   * Post-chat CSAT (customer satisfaction). When enabled, the AI sends the
   * customer a 1–5 rating request after a conversation is resolved, and the
   * customer's reply is captured and stored on the conversation metadata.
   */
  csat: {
    /** Send a CSAT rating request automatically when a chat is resolved. */
    enabled: boolean;
    /** The message the customer receives asking them to rate (1–5). */
    promptMessage: string;
    /** How the 1–5 scale is written under the request in the chat. The captured
     *  rating is always a number 1–5, whichever glyphs the customer sees. */
    ratingStyle: CsatRatingStyle;
  };
  /**
   * After-chat follow-up: the two-step wind-down the chat worker runs when a
   * customer goes quiet. First a nudge ("Do you have any further questions?"),
   * then — if they still say nothing — the session ends.
   *
   * Read by ChatRoom.maybeSendFollowUpNudge in workers/rc-widget-websocket;
   * the CSAT request (above) is considered at the END of this ladder, so a
   * customer never receives the nudge and the rating request together.
   */
  followUp: {
    /** Run the nudge → end-session ladder at all. Off = today's behaviour:
     *  the CSAT check runs on its own idle window and the session closes on
     *  the worker's 15-minute idle timeout. */
    enabled: boolean;
    /** Silence before the nudge is sent, in seconds. */
    nudgeAfterSeconds: number;
    /** The nudge the customer receives. */
    nudgeMessage: string;
    /** Silence AFTER the nudge before the session ends, in seconds. */
    endAfterNudgeSeconds: number;
  };
}

/** The email-template half of the config, stored in its own column. */
export type CustomerServiceEmailTemplates =
  CustomerServiceConfig["emailTemplates"];

/**
 * Canonical default templates. Persisted in `teams.email_templates` (see
 * drizzle/teams_email_templates_column.sql); all three ship DISABLED so a
 * business opts in to customer-facing mail rather than out of it.
 */
export function defaultEmailTemplates(): CustomerServiceEmailTemplates {
  return {
    ticketCreated: {
      enabled: false,
      subject: "Your support ticket has been received — {ticket_id}",
      body: "Hi {customer_name},\n\nThank you for reaching out. We have received your request and created ticket {ticket_id}.\n\nOur team will be in touch within the target response time. You can reply to this email to add more information.\n\nBest regards,\n{support_team_name}",
    },
    ticketResolved: {
      enabled: false,
      subject: "Your ticket {ticket_id} has been resolved",
      body: "Hi {customer_name},\n\nWe are pleased to let you know that ticket {ticket_id} has been resolved.\n\n{resolution_note}\n\nIf you have any further questions, please do not hesitate to reach out.\n\nBest regards,\n{support_team_name}",
    },
    couldNotReach: {
      enabled: false,
      subject: "We tried to reach you about ticket {ticket_id}",
      body: "Hi {customer_name},\n\nWe tried to contact you regarding ticket {ticket_id} but were unable to reach you.\n\n{resolution_note}\n\nWe will be closing this ticket for now — simply reply to this email if you still need help and we will reopen it right away.\n\nBest regards,\n{support_team_name}",
    },
    customTemplates: [],
  };
}

export const DEFAULT_CSAT_PROMPT_MESSAGE =
  "Thanks for chatting with us! How would you rate this conversation? Please reply with a number from 1 to 5 (5 = excellent).";

/* ── After-chat follow-up (CustomerServiceConfig.followUp) ──────────────── */

/** The nudge sent once a customer has gone quiet mid-chat. */
export const DEFAULT_FOLLOW_UP_NUDGE_MESSAGE =
  "Do you have any further questions?";

/** Default silence before the nudge goes out. */
export const DEFAULT_FOLLOW_UP_NUDGE_AFTER_SECONDS = 180;

/** Default silence after the nudge before the session ends. */
export const DEFAULT_FOLLOW_UP_END_AFTER_NUDGE_SECONDS = 60;

/**
 * Bounds for the two follow-up delays, enforced by both the save schema and
 * the merge so a hand-edited config can never park a conversation open for a
 * day (or nudge a customer who paused for ten seconds).
 */
export const FOLLOW_UP_NUDGE_AFTER_SECONDS_RANGE = { min: 30, max: 3600 };
export const FOLLOW_UP_END_AFTER_NUDGE_SECONDS_RANGE = { min: 15, max: 3600 };

/**
 * Per-business TICKET configuration, persisted in its OWN column
 * (`teams.ticket_config`, see drizzle/tickets_csat.sql). Kept separate from the
 * conversation-level Customer Service config on purpose: ticket CSAT is a
 * distinct flow (fires on ticket resolve/close, delivered by EMAIL with a
 * tokenized 1–5 rating link, status tracked on the ticket row) from the
 * conversation CSAT (fires on chat resolve, delivered in-chat).
 */
/**
 * How the 1–5 rating options are presented in the CSAT email + confirmation
 * page. The stored/reported value is always a 1–5 number; this only changes the
 * glyphs the customer sees. Tenant-configurable.
 */
export const TICKET_CSAT_RATING_STYLES = [
  "emoji",
  "numbers",
  "stars",
  "emoji_number",
] as const;
export type TicketCsatRatingStyle = (typeof TICKET_CSAT_RATING_STYLES)[number];

/**
 * The same four styles drive the post-chat (conversation) CSAT scale, so the
 * two surfaces can never drift apart. Aliased rather than duplicated because
 * the union is not ticket-specific despite the constant's name.
 */
export type CsatRatingStyle = TicketCsatRatingStyle;

export interface TicketConfig {
  csat: {
    /** Email the customer a 1–5 rating request when a ticket is resolved/closed. */
    enabled: boolean;
    /** Subject line. Supports {ticket_id} {customer_name} {support_team_name}. */
    emailSubject: string;
    /**
     * Intro copy above the rating buttons. Same {variables}. The five rating
     * buttons (1–5) are appended automatically — the business writes the lead-in
     * only, never the mechanics.
     */
    emailBody: string;
    /** How the 1–5 options are rendered (emoji / numbers / stars / emoji+number). */
    ratingStyle: TicketCsatRatingStyle;
  };
}

export const DEFAULT_TICKET_CSAT_EMAIL_SUBJECT =
  "How did we do? — Ticket {ticket_id}";
export const DEFAULT_TICKET_CSAT_EMAIL_BODY =
  "Hi {customer_name},\n\nYour support ticket {ticket_id} has been resolved. We'd really appreciate a moment of your time — how would you rate the support you received?\n\nJust tap a rating below.\n\nThank you,\n{support_team_name}";

export function defaultTicketConfig(): TicketConfig {
  return {
    csat: {
      enabled: true,
      emailSubject: DEFAULT_TICKET_CSAT_EMAIL_SUBJECT,
      emailBody: DEFAULT_TICKET_CSAT_EMAIL_BODY,
      ratingStyle: "emoji",
    },
  };
}

export function defaultCustomerServiceConfig(): CustomerServiceConfig {
  return {
    triggersAlerts: {
      frustrationEscalation: true,
      triggerWords: ["refund", "cancel", "lawyer", "complaint"],
      alertRecipients: [],
      alertOnAllSentiments: true,
      emailAlertsEnabled: true,
      dashboardAlertsEnabled: true,
    },
    general: {
      ticketPrefix: "TKT",
      ticketStart: 1000,
      slaTargets: {
        URGENT: { firstResponseMinutes: 15, resolutionMinutes: 120 },
        HIGH: { firstResponseMinutes: 60, resolutionMinutes: 480 },
        MEDIUM: { firstResponseMinutes: 240, resolutionMinutes: 1440 },
        LOW: { firstResponseMinutes: 480, resolutionMinutes: 4320 },
      },
      aiCanCloseTickets: false,
    },
    ticketFields: defaultTicketFields(),
    ticketConfig: defaultTicketConfig(),
    emailTemplates: defaultEmailTemplates(),
    csat: {
      enabled: true,
      promptMessage: DEFAULT_CSAT_PROMPT_MESSAGE,
      ratingStyle: "emoji",
    },
    followUp: {
      enabled: true,
      nudgeAfterSeconds: DEFAULT_FOLLOW_UP_NUDGE_AFTER_SECONDS,
      nudgeMessage: DEFAULT_FOLLOW_UP_NUDGE_MESSAGE,
      endAfterNudgeSeconds: DEFAULT_FOLLOW_UP_END_AFTER_NUDGE_SECONDS,
    },
  };
}

/* ────────────────────────────────────────────────────────────────────────
   Customer Reviews — reply mode, escalation, approval, behaviour, templates
   ──────────────────────────────────────────────────────────────────────── */

export type ReviewReplyMode = "ai" | "saved";
export type ReviewApprovalWorkflow = "auto" | "below3" | "all";
export type ReviewReplyLength = "short" | "medium" | "long";

export interface ReviewStarTemplate {
  /** AI tone/structure guide (used when replyMode = 'ai'). */
  aiGuide: string;
  /** Fixed text (used when replyMode = 'saved'). */
  savedReply: string;
}

export interface ReviewsConfig {
  /** 'ai' = AI drafts using guides; 'saved' = AI only ever uses fixed saved replies. */
  replyMode: ReviewReplyMode;
  escalation: {
    ticketFor1Star: boolean;
    ticketFor2Star: boolean;
    triggerWords: string[];
  };
  /**
   * Approval applies to AI-generated replies only. Saved Replies post directly.
   *  - 'auto'   : AI replies post instantly
   *  - 'below3' : AI replies under 3★ need approval
   *  - 'all'    : all AI replies need approval
   */
  approvalWorkflow: ReviewApprovalWorkflow;
  behaviour: {
    autoTranslate: boolean;
    skipAnonymous: boolean;
    includeBusinessName: boolean;
    replyDelayMinutes: number;
    replyLength: ReviewReplyLength;
  };
  /** AI review replies may draw on the business Knowledge Base for accuracy. */
  useKnowledgeBase: boolean;
  /** Per-star (1..5) guide + saved reply. */
  templates: Record<"1" | "2" | "3" | "4" | "5", ReviewStarTemplate>;
}

export function defaultReviewsConfig(): ReviewsConfig {
  return {
    replyMode: "ai",
    escalation: {
      ticketFor1Star: true,
      ticketFor2Star: false,
      triggerWords: ["refund", "lawsuit", "scam", "fraud", "terrible"],
    },
    approvalWorkflow: "below3",
    behaviour: {
      autoTranslate: true,
      skipAnonymous: false,
      includeBusinessName: true,
      replyDelayMinutes: 5,
      replyLength: "medium",
    },
    useKnowledgeBase: true,
    templates: {
      "5": {
        aiGuide:
          "Be warm and personal. Mention the specific things the customer praised. Keep it under 3 sentences. End with an invitation to return.",
        savedReply: "",
      },
      "4": {
        aiGuide:
          "Be appreciative but subtly invite them to share what could have made it a 5-star experience. Keep it friendly and concise.",
        savedReply: "",
      },
      "3": {
        aiGuide:
          "Acknowledge their experience empathetically. Address the specific concern mentioned. Invite them to contact us directly.",
        savedReply: "",
      },
      "2": {
        aiGuide:
          "Sincerely apologise. Acknowledge the specific issue. Provide a direct contact email. Show genuine desire to resolve the issue.",
        savedReply: "",
      },
      "1": {
        aiGuide:
          "Show deep empathy. Never be defensive. Directly address their specific complaint. Provide a contact email. Keep a professional but warm tone.",
        savedReply: "",
      },
    },
  };
}

/* ────────────────────────────────────────────────────────────────────────
   Data collection — pre-chat / in-chat form (flows to Contacts)
   ──────────────────────────────────────────────────────────────────────── */

/**
 * Expected answer type of a custom data-collection field. Drives the wizard's
 * type dropdown and tells the AI what shape of answer to expect/validate.
 */
export const DATA_COLLECTION_FIELD_TYPES = [
  "text",
  "number",
  "email",
  "phone",
  "date",
] as const;

export type DataCollectionFieldType =
  (typeof DATA_COLLECTION_FIELD_TYPES)[number];

export interface DataCollectionCustomField {
  key: string;
  label: string;
  /** What the AI asks to collect this field. */
  aiPrompt: string;
  /** Expected answer type; older stored configs without one default to "text". */
  type: DataCollectionFieldType;
  required: boolean;
}

export type DataCollectionTiming = "before" | "after" | "smart";

export interface DataCollectionConfig {
  enabled: boolean;
  /** 'before' = pre-chat form before AI responds; 'smart' = collect contextually. */
  timing: DataCollectionTiming;
  standardFields: {
    fullName: { enabled: boolean; required: boolean };
    email: { enabled: boolean; required: boolean };
    mobile: { enabled: boolean; required: boolean };
  };
  customFields: DataCollectionCustomField[];
  /**
   * Apply collection across ALL channels. Collected details flow to Contacts.
   * The AI must NEVER re-ask for details already known on the contact record
   * (deduped across ANY of the contact's prior conversations).
   */
  applyAcrossChannels: boolean;
}

export function defaultDataCollectionConfig(): DataCollectionConfig {
  return {
    enabled: false,
    timing: "before",
    standardFields: {
      fullName: { enabled: true, required: true },
      email: { enabled: true, required: true },
      mobile: { enabled: true, required: true },
    },
    customFields: [],
    applyAcrossChannels: true,
  };
}

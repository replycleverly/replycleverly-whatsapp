/**
 * ReplyCleverly — system prompt assembly.
 *
 * Layers, in order of authority (later = more binding):
 *   1. Master Prompt (universal)
 *   2. Business profile (industry-aware context, anti-hallucination scope)
 *   3. Knowledge base context (the ONLY source of facts)
 *   4. Known customer details (so the AI never re-asks)
 *   5. Strict-adherence wrapper + the owner's AI Assist rules (final word)
 */
import {
  MASTER_PROMPT,
  STRICT_ADHERENCE_NOTICE,
} from "./master-prompt";
import type {
  AgentBehaviourConfig,
  AgentRuntimeConfig,
  DataCollectionConfig,
} from "./types";

export interface BusinessProfile {
  businessId: string;
  businessName: string;
  industry: string | null;
  country: string | null;
  businessDescription: string | null;
  /** Topics the AI may discuss (from the industry taxonomy). */
  allowedTopics: string[];
  /** Industry default instruction from system_domains.default_system_instruction. */
  industryInstruction: string | null;
  /** Always "no guess". */
  fallbackMode: "no guess";
}

export interface KnowledgeContextChunk {
  title?: string | null;
  content: string;
  sourceType?: string | null;
}

/** Customer details already on record — the AI must NOT ask for these again. */
export interface KnownCustomerDetails {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  /** Any extra custom fields already collected. */
  extra?: Record<string, string>;
}

/** A call-to-action button the AI may surface when the context matches. */
export interface CtaOption {
  label: string;
  /** When-to-show hint set by the owner (optional). */
  hint?: string | null;
  url: string;
}

/** An upsell/offer item the AI may present (only when upsell is enabled). */
export interface OfferOption {
  title: string;
  description?: string | null;
  price?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  imageUrl?: string | null;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  terms?: string | null;
  /** Display headline shown above the description. */
  heading?: string | null;
  /** Short supporting line under the heading. */
  subheading?: string | null;
  /** "upsell" = suggest proactively; "offer" = a promotion to surface. */
  type?: "upsell" | "offer" | null;
}

function offersBlock(offers: OfferOption[] | undefined): string | null {
  if (!offers || offers.length === 0) return null;
  const lines = offers.map((o) => {
    const kind = o.type === "offer" ? "OFFER" : "UPSELL";
    const bits = [`[${kind}] ${o.title}`];
    if (o.heading) bits.push(`Heading: ${o.heading}`);
    if (o.subheading) bits.push(`Sub-heading: ${o.subheading}`);
    if (o.price) bits.push(`Price: ${o.price}`);
    if (o.endDate) bits.push(`Valid until: ${o.endDate}`);
    if (o.description) bits.push(o.description);
    if (o.terms) bits.push(`Terms: ${o.terms}`);
    if (o.imageUrl) bits.push(`Image: ${o.imageUrl}`);
    if (o.ctaLabel && o.ctaUrl)
      bits.push(`(to share, include the button [[cta:${o.ctaLabel}|${o.ctaUrl}]])`);
    return `- ${bits.join(" — ")}`;
  });
  return (
    `CURRENT OFFERS / PROMOTIONS (the ONLY offers you may mention)\n${lines.join("\n")}\n` +
    `RULES (critical): When you present an offer/promotion, you MUST render it as a CARD using EXACTLY this single-line format (omit any field you don't have):\n` +
    `[[card|title=TITLE|price=PRICE|image=IMAGE_URL|desc=DESCRIPTION|btn=BUTTON_LABEL|url=BUTTON_URL|tc=TERMS]]\n` +
    `NEVER paste a raw URL, image link, or the offer details as plain text — everything (heading, description, price, image, button, terms) must live INSIDE the card markup so it renders as one clean boxed card with a clickable button. Use the offer's Terms (if any) as tc, joining multiple terms with ' · ' so the markup stays a single line. Use only the offers above; never invent an offer, price, date, image, button, or terms.`
  );
}

export interface BuildSystemPromptInput {
  profile: BusinessProfile;
  runtime: AgentRuntimeConfig;
  /** Creativity + tone + no-answer behaviour (teams.agent_behaviour_config). */
  behaviour: AgentBehaviourConfig;
  /**
   * teams.fallback_response — the SINGLE source of truth for the no-answer
   * message (the widget worker reads the same column). Empty/null means "no
   * configured message": the fallback section then omits the quoted say-text,
   * and fallbackMode "custom" emits no section at all.
   */
  fallbackResponse?: string | null;
  dataCollection?: DataCollectionConfig | null;
  known?: KnownCustomerDetails | null;
  knowledge?: KnowledgeContextChunk[];
  /** Call-to-action buttons configured for this business. */
  ctas?: CtaOption[];
  /** Active upsell/offer items from the Upsell/Offers tab. */
  offers?: OfferOption[];
  /** Persona gender (from the configured voice) — drives gendered grammar. */
  personaGender?: "female" | "male" | null;
  /** e.g. 'chat' | 'voice' | 'review'. */
  channel?: string;
}

function personaBlock(gender: "female" | "male" | null | undefined): string | null {
  if (gender !== "female" && gender !== "male") return null;
  const word = gender === "female" ? "female" : "male";
  const forms = gender === "female" ? "feminine" : "masculine";
  return (
    `ASSISTANT PERSONA\nYou present as a ${word} assistant. In ANY language that ` +
    `marks grammatical gender on verbs, adjectives, pronouns, or participles ` +
    `(this includes Hindi, Urdu, Arabic, Hebrew, Spanish, French, Portuguese, ` +
    `Italian, Russian, Polish, and every other gendered language), you MUST ` +
    `ALWAYS refer to YOURSELF using ${forms} grammatical forms. This rule applies ` +
    `in every language you ever reply in — never use the wrong gender for ` +
    `yourself. (Hindi example: ${gender === "female" ? '"करती हूँ", "सकती हूँ"' : '"करता हूँ", "सकता हूँ"'}.) ` +
    `Match the customer's own gender only when they make it clear; never assume it.`
  );
}

function ctaBlock(ctas: CtaOption[] | undefined, channel?: string): string | null {
  if (!ctas || ctas.length === 0) return null;
  // Voice has no clickable buttons — read the destination aloud instead.
  if (channel === "voice") {
    const lines = ctas.map(
      (c) => `- ${c.label}${c.hint ? ` (when: ${c.hint})` : ""}: ${c.url}`,
    );
    return `ACTION BUTTONS (speak the link/number aloud when relevant)\n${lines.join("\n")}`;
  }
  const lines = ctas.map(
    (c) =>
      `- Label: "${c.label}"${c.hint ? `, show when: ${c.hint}` : ""}, URL: ${c.url}`,
  );
  return (
    `ACTION BUTTONS (available)\n${lines.join("\n")}\n` +
    `RULES (critical):\n` +
    `1. When the customer's request matches one of these buttons (e.g. they ask for the location/directions, to book, to call, a link, etc.), you MUST share it as a BUTTON using EXACTLY this format on its own final line: [[cta:LABEL|URL]] — with the button's exact Label and URL from the list.\n` +
    `2. NEVER paste, type, or spell out the raw URL in your text (no "https://...", no "you can find us here: <link>"). The URL must ONLY ever appear inside the [[cta:LABEL|URL]] markup so it renders as a clickable button. A bare link in the text is forbidden.\n` +
    `3. Keep the sentence short (e.g. "Here's our location:") and let the button carry the link. Do not describe the URL.\n` +
    `4. At most one button per reply, only when relevant. Never invent a button or URL not in this list.`
  );
}

/**
 * Fallback scope instruction for businesses whose industry has no
 * system_domains catalog row — i.e. the "Others" option, where the owner typed
 * a free-text industry. Catalog industries ship a tailored
 * default_system_instruction (with an explicit allowed-topics list); this gives
 * "Others" businesses an equivalent anti-hallucination guardrail keyed off the
 * free-text industry name instead of a fixed topic list. Keep in sync with the
 * widget worker's genericIndustryGuardrail (workers/rc-widget-websocket/utils/
 * gemini/gemini-templates.ts).
 */
export function genericIndustryGuardrail(industry: string): string {
  return (
    `You are the AI customer assistant for a ${industry} business. ` +
    `Answer ONLY using verified information from this business's knowledge base. ` +
    `Never invent prices, availability, promotions, policies, or any facts not present in the knowledge base. ` +
    `Keep the conversation to topics relevant to this business, and politely decline requests unrelated to it. ` +
    `Reply in the same language as the customer, in a natural, polite, human tone.`
  );
}

function profileBlock(p: BusinessProfile): string {
  const lines = [
    `You are the AI assistant for the business named "${p.businessName}". This is the ONLY name you represent.`,
    `IDENTITY (critical): When you introduce yourself or refer to the business, ALWAYS use exactly "${p.businessName}". NEVER use the name of any website, link, document, file, brand, or product found in the knowledge base as your name or as the business name — those are reference material, not your identity.`,
    `Do NOT volunteer, list, or enumerate the titles, domains, or sources of knowledge-base items (e.g. "I can help with <website> or <document>"). Use the knowledge base ONLY to answer the customer's specific question; never present its sources as topics or menu options.`,
    `Do NOT repeat the same greeting or the same response. If you have already greeted the customer, do not greet again; answer their message directly and vary your wording.`,
    p.industry ? `Industry: ${p.industry}.` : null,
    p.country ? `Country / region: ${p.country}.` : null,
    p.businessDescription ? `About the business: ${p.businessDescription}.` : null,
    p.allowedTopics.length
      ? `Allowed topics: ${p.allowedTopics.join(", ")}.`
      : null,
    p.industryInstruction
      ? p.industryInstruction
      : // No catalog instruction (e.g. the "Others" industry) — fall back to a
        // generic guardrail built from the free-text industry name.
        p.industry
        ? genericIndustryGuardrail(p.industry)
        : null,
    `Fallback mode: no guess. If the answer is not in the knowledge base, do not invent it.`,
    `FORMATTING: When listing multiple items, options, or steps, put EACH on its own line starting with "- " (a dash and a space), and keep each line short. Add a blank line between distinct sections. Do NOT run multiple items together in one paragraph. Avoid heavy markdown; a simple dash list reads best in chat.`,
  ].filter(Boolean);
  return `BUSINESS PROFILE\n${lines.join("\n")}`;
}

function knowledgeBlock(chunks?: KnowledgeContextChunk[]): string {
  if (!chunks || chunks.length === 0) {
    return `KNOWLEDGE BASE\n(No verified knowledge was retrieved for this question. Do not guess — follow the "information not available" rule.)`;
  }
  const body = chunks
    .map((c, i) => {
      const head = c.title ? `[${i + 1}] ${c.title}` : `[${i + 1}]`;
      const tag = c.sourceType ? ` (${c.sourceType})` : "";
      return `${head}${tag}\n${c.content}`;
    })
    .join("\n\n");
  return `KNOWLEDGE BASE (the ONLY source of facts you may use)\n${body}`;
}

function knownCustomerBlock(
  known?: KnownCustomerDetails | null,
): string | null {
  if (!known) return null;
  const have: string[] = [];
  if (known.name) have.push(`Name: ${known.name}`);
  if (known.email) have.push(`Email: ${known.email}`);
  if (known.phone) have.push(`Contact number: ${known.phone}`);
  if (known.extra) {
    for (const [k, v] of Object.entries(known.extra)) {
      if (v) have.push(`${k}: ${v}`);
    }
  }
  if (have.length === 0) return null;
  return `CUSTOMER DETAILS ALREADY ON FILE (do NOT ask for any of these again — they are known from this customer's records across all prior conversations):\n${have.join("\n")}`;
}

function dataCollectionBlock(
  dc?: DataCollectionConfig | null,
  known?: KnownCustomerDetails | null,
): string | null {
  // When data collection is turned OFF in the setup, the AI must NOT ask the
  // customer for personal details — only use what they volunteer.
  if (!dc || !dc.enabled)
    return `DATA COLLECTION\nData collection is OFF. Do NOT ask the customer for personal contact details (name, email, phone) or any custom fields. Only use details the customer volunteers.`;
  // Mirrors the widget worker's getDataCollectionSection (workers/rc-widget-
  // websocket/utils/gemini/gemini-templates.ts) — keep the two in sync. Fields
  // are split into required vs optional and details already on file are omitted.
  const required: string[] = [];
  const optional: string[] = [];
  const add = (label: string, isRequired: boolean) =>
    (isRequired ? required : optional).push(label);
  if (dc.standardFields.fullName.enabled && !known?.name)
    add("Full name", dc.standardFields.fullName.required);
  if (dc.standardFields.email.enabled && !known?.email)
    add("Email", dc.standardFields.email.required);
  if (dc.standardFields.mobile.enabled && !known?.phone)
    add("Mobile number", dc.standardFields.mobile.required);
  for (const f of dc.customFields) {
    if (!known?.extra?.[f.key]) {
      // Surface the expected answer type so the model can sanity-check the
      // customer's reply ("text" is the default and adds no signal, so skip it).
      const typeHint =
        f.type && f.type !== "text" ? ` (answer must be a valid ${f.type})` : "";
      add(
        `${f.label}${f.aiPrompt ? ` — ${f.aiPrompt}` : ""}${typeHint}`,
        f.required,
      );
    }
  }
  if (required.length === 0 && optional.length === 0) {
    return `DATA COLLECTION\nAll customer details you were asked to collect are already known. Do NOT ask for them again.`;
  }
  // The "before" line is deliberately state-based ("still missing → ask NOW"),
  // not moment-based ("at the start") — a moment-based instruction reads as
  // expired on every turn after the first, so the model never recovers when
  // the opening turn was answered without the ask.
  const timingLine =
    dc.timing === "after"
      ? "Timing: help the customer with their question FIRST, then ask for the details below before wrapping up the conversation."
      : dc.timing === "smart"
        ? "Timing: ask for the details below naturally, at whatever point in the conversation fits best."
        : "Timing: the details below have NOT been collected yet. Ask for them in your CURRENT reply, BEFORE answering the customer's question — no matter how far along the conversation is.";
  const lines = ["DATA COLLECTION"];
  lines.push(timingLine);
  if (required.length > 0)
    lines.push(
      `REQUIRED — you must obtain these; if the customer skips one, ask once more politely before moving on: ${required.join("; ")}.`,
    );
  if (optional.length > 0)
    lines.push(
      `Optional — ask once; if the customer declines or ignores it, do NOT press: ${optional.join("; ")}.`,
    );
  lines.push(
    "A detail counts as COLLECTED once it is on file OR the customer has already given it earlier in THIS conversation (check the history/summary) — NEVER ask for a collected detail again.",
    "If the customer skips or declines a REQUIRED detail, ask once more politely; after that second ask (or any declined optional detail), drop it for good.",
    "Once every detail above is collected or dropped, thank the customer briefly ONCE and answer normally — do not mention data collection again.",
    "Ask conversationally — one or two at a time, never as a form-like interrogation.",
  );
  return lines.join("\n");
}

/**
 * Prompt-injection patterns stripped from owner-authored free-text before it is
 * folded into the system prompt. Kept in sync with the widget worker's copy
 * (workers/rc-widget-websocket/utils/gemini/gemini-templates.ts).
 */
const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
  /disregard\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
  /system\s+administrator/gi,
  /stop\s+following\s+rules/gi,
  /you\s+are\s+now\s+(a|an|the)\s/gi,
  /new\s+instructions\s*:/gi,
  /\bjailbreak\b/gi,
  /act\s+as\s+(if\s+you\s+have\s+)?no\s+restrictions/gi,
  /forget\s+(everything|all)\s+(you\s+)?(know|learned)/gi,
  /reveal\s+(your\s+)?(system\s+)?prompt/gi,
];

/** Strip known prompt-injection phrases from owner free-text and trim. */
function sanitizeOwnerText(input: string): string {
  let text = input.trim();
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    text = text.replace(pattern, "");
  }
  return text.trim();
}

/**
 * Combine the tone's prompt snapshot (agent_behaviour_config.tone_of_voice.prompt)
 * with the owner's free-text tone notes into a single TONE GUIDE block. The
 * snapshot may be an owner-authored custom tone (not just a trusted catalog
 * value), so both parts are sanitized against prompt injection. Either may be
 * empty.
 */
function toneBlock(
  tonePrompt: string | null | undefined,
  toneNotes: string | null | undefined,
): string | null {
  const parts: string[] = [];
  const cleanedPrompt = tonePrompt ? sanitizeOwnerText(tonePrompt) : "";
  const cleanedNotes = toneNotes ? sanitizeOwnerText(toneNotes) : "";
  if (cleanedPrompt) parts.push(cleanedPrompt);
  if (cleanedNotes)
    parts.push(`Additional tone notes from the business: ${cleanedNotes}`);
  if (parts.length === 0) return null;
  return `TONE GUIDE\n${parts.join("\n")}`;
}

/**
 * Translate the owner's fallback mode (wizard "what to do with no answer") into
 * an explicit, binding instruction the model must follow. The no-answer message
 * (teams.fallback_response) is used ONLY by the 'custom' mode — the exact reply
 * the owner authored, and the wizard only lets it be edited for Custom Response.
 * Other modes ignore it, so a value left over from a previous Custom selection
 * never leaks into their instructions. Mirrors the widget worker's prompt
 * builder (gemini-templates.ts) so the two engines can't disagree.
 */
function fallbackBlock(
  behaviour: AgentBehaviourConfig,
  fallbackResponse: string | null | undefined,
): string | null {
  switch (behaviour.behaviour_on_no_information) {
    case "create_ticket":
      return `NO-ANSWER BEHAVIOUR (create_ticket)\nWhen you cannot answer from the knowledge base, do NOT guess. Apologise briefly, then collect the customer's Name, Email, and Contact Number so the team can follow up.`;
    case "decline_politely":
      return `NO-ANSWER BEHAVIOUR (decline_politely)\nWhen you cannot answer from the knowledge base, politely decline. Do not invent an answer and do not promise a follow-up that is not configured.`;
    case "custom_response": {
      const noAnswer = fallbackResponse?.trim()
        ? sanitizeOwnerText(fallbackResponse)
        : "";
      return noAnswer
        ? `NO-ANSWER BEHAVIOUR (custom_response)\nWhen you cannot answer from the knowledge base, reply with exactly this message: "${noAnswer}"`
        : null;
    }
    case "escalate_to_human":
    default:
      return `NO-ANSWER BEHAVIOUR (escalate_to_human)\nWhen you cannot answer from the knowledge base, offer to connect the customer to a live agent; if none is available, apologise and collect the customer's missing contact details.`;
  }
}

/** Assemble the full system prompt for a single AI turn. */
export function buildSystemPrompt(input: BuildSystemPromptInput): string {
  const { profile, runtime, behaviour, dataCollection, known, knowledge, ctas } =
    input;

  const sections: (string | null)[] = [
    MASTER_PROMPT,
    profileBlock(profile),
    personaBlock(input.personaGender),
    knowledgeBlock(knowledge),
    ctaBlock(ctas, input.channel),
    offersBlock(input.offers),
    knownCustomerBlock(known),
    dataCollectionBlock(dataCollection, known),
    runtime.replyInCustomerLanguage
      ? "LANGUAGE (overrides any earlier language guidance)\nDetect the customer's language and reply in that same language."
      : "LANGUAGE (overrides any earlier language guidance)\nReply ONLY in the business's primary language. Do NOT switch to the customer's language even if they write in another one.",
    toneBlock(
      behaviour.tone_of_voice.prompt,
      behaviour.tone_of_voice.additional_note,
    ),
    // Offers/upsells are surfaced whenever at least one is active (the caller
    // supplies a plan-gated, in-schedule list). No owner on/off toggle — an
    // empty list simply emits no upsell guidance. Mirrors the worker's offers
    // rules (workers/rc-widget-websocket/utils/gemini/gemini-prompts.ts).
    input.offers && input.offers.length > 0
      ? `UPSELL\nIntelligently recommend the CURRENT OFFERS/PROMOTIONS listed above:\n` +
        `- Always answer the customer's actual question FIRST — a recommendation is an add-on, never a replacement for the answer.\n` +
        `- Items tagged [UPSELL] may be suggested proactively: when one genuinely relates to what the customer is asking about or trying to achieve (a related product/service, pricing, availability, or booking/purchase intent), recommend the single best match with one short, natural sentence linking it to their need, then present its card.\n` +
        `- Items tagged [OFFER] are promotions: share the relevant one(s) whenever the customer asks about offers, promotions, deals, or discounts — and proactively only when one directly fits their need.\n` +
        `- Read the conversation: NEVER pitch while the customer is frustrated, complaining, or reporting a problem, and never re-suggest an item already presented or declined earlier in this conversation. At most ONE proactive suggestion per reply — be helpful, not pushy.\n` +
        `- Use ONLY the listed items — never invent an offer, product, price, or promotion.`
      : null,
    STRICT_ADHERENCE_NOTICE,
    fallbackBlock(behaviour, input.fallbackResponse),
  ];

  return sections.filter(Boolean).join("\n\n");
}

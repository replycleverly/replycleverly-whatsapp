/**
 * WhatsApp message-template form model, validation and Meta payload builders.
 *
 * PURE: no imports, no I/O - it runs in the browser (live validation + preview)
 * and on the server (the same checks again before anything goes to Meta), and
 * `template-schema.test.ts` runs it under plain node.
 *
 * Every limit below comes from Meta's template-components reference
 * (developers.facebook.com/docs/whatsapp/business-management-api/message-templates/components,
 * read 2026-11-24). Where the docs were silent the rule is a WARNING, never an
 * error - Meta stays the final judge, and its rejection reason is shown to the user.
 */

import type { WaCategory, WaTemplateType } from "./template-types";

export type { WaCategory, WaTemplateType } from "./template-types";

export const TEMPLATE_LIMITS = {
  name: 512,
  headerText: 60,
  body: 1024,
  footer: 60,
  buttonText: 25,
  urlLength: 2000,
  phoneDigitsMin: 5,
  phoneDigitsMax: 20,
  copyCodeExample: 20,
  buttonsTotal: 10,
  urlButtons: 2,
  phoneButtons: 1,
  copyCodeButtons: 1,
  quickReplyButtons: 10,
  sampleLength: 200,
  /** Limited-time offer headline (Meta: 16 characters). */
  ltoText: 16,
  /** Limited-time offer body is shorter than a normal one (Meta: 600), and its offer code at most 15. */
  ltoBody: 600,
  ltoCode: 15,
  /** Carousel: 2 to 10 cards, each with at most 2 buttons and a 160-character optional body. */
  carouselMinCards: 2,
  carouselMaxCards: 10,
  carouselCardBody: 160,
  carouselCardButtons: 2,
  /** Authentication: how long the code is valid, in minutes. */
  otpMinMinutes: 1,
  otpMaxMinutes: 90,
} as const;

/**
 * Every language Meta supports for Cloud API templates (111, from Meta's "Supported
 * languages" page, read 2026-11-24). Meta does not translate - the text is written in the
 * chosen language. Codes are used exactly as listed.
 */
export const TEMPLATE_LANGUAGES = [
  { code: "af", label: "Afrikaans" },
  { code: "sq", label: "Albanian" },
  { code: "ar", label: "Arabic" },
  { code: "ar_EG", label: "Arabic (EGY)" },
  { code: "ar_AE", label: "Arabic (UAE)" },
  { code: "ar_LB", label: "Arabic (LBN)" },
  { code: "ar_MA", label: "Arabic (MAR)" },
  { code: "ar_QA", label: "Arabic (QAT)" },
  { code: "az", label: "Azerbaijani" },
  { code: "be_BY", label: "Belarusian" },
  { code: "bn", label: "Bengali" },
  { code: "bn_IN", label: "Bengali (IND)" },
  { code: "bg", label: "Bulgarian" },
  { code: "ca", label: "Catalan" },
  { code: "zh_CN", label: "Chinese (CHN)" },
  { code: "zh_HK", label: "Chinese (HKG)" },
  { code: "zh_TW", label: "Chinese (TAI)" },
  { code: "hr", label: "Croatian" },
  { code: "cs", label: "Czech" },
  { code: "da", label: "Danish" },
  { code: "prs_AF", label: "Dari" },
  { code: "nl", label: "Dutch" },
  { code: "nl_BE", label: "Dutch (BEL)" },
  { code: "en", label: "English" },
  { code: "en_GB", label: "English (UK)" },
  { code: "en_US", label: "English (US)" },
  { code: "en_AE", label: "English (UAE)" },
  { code: "en_AU", label: "English (AUS)" },
  { code: "en_CA", label: "English (CAN)" },
  { code: "en_GH", label: "English (GHA)" },
  { code: "en_IE", label: "English (IRL)" },
  { code: "en_IN", label: "English (IND)" },
  { code: "en_JM", label: "English (JAM)" },
  { code: "en_MY", label: "English (MYS)" },
  { code: "en_NZ", label: "English (NZL)" },
  { code: "en_QA", label: "English (QAT)" },
  { code: "en_SG", label: "English (SGP)" },
  { code: "en_UG", label: "English (UGA)" },
  { code: "en_ZA", label: "English (ZAF)" },
  { code: "et", label: "Estonian" },
  { code: "fil", label: "Filipino" },
  { code: "fi", label: "Finnish" },
  { code: "fr", label: "French" },
  { code: "fr_BE", label: "French (BEL)" },
  { code: "fr_CA", label: "French (CAN)" },
  { code: "fr_CH", label: "French (CHE)" },
  { code: "fr_CI", label: "French (CIV)" },
  { code: "fr_MA", label: "French (MAR)" },
  { code: "ka", label: "Georgian" },
  { code: "de", label: "German" },
  { code: "de_AT", label: "German (AUT)" },
  { code: "de_CH", label: "German (CHE)" },
  { code: "el", label: "Greek" },
  { code: "gu", label: "Gujarati" },
  { code: "ha", label: "Hausa" },
  { code: "he", label: "Hebrew" },
  { code: "hi", label: "Hindi" },
  { code: "hu", label: "Hungarian" },
  { code: "id", label: "Indonesian" },
  { code: "ga", label: "Irish" },
  { code: "it", label: "Italian" },
  { code: "ja", label: "Japanese" },
  { code: "kn", label: "Kannada" },
  { code: "kk", label: "Kazakh" },
  { code: "rw_RW", label: "Kinyarwanda" },
  { code: "ko", label: "Korean" },
  { code: "ky_KG", label: "Kyrgyz (Kyrgyzstan)" },
  { code: "lo", label: "Lao" },
  { code: "lv", label: "Latvian" },
  { code: "lt", label: "Lithuanian" },
  { code: "mk", label: "Macedonian" },
  { code: "ms", label: "Malay" },
  { code: "ml", label: "Malayalam" },
  { code: "mr", label: "Marathi" },
  { code: "nb", label: "Norwegian" },
  { code: "ps_AF", label: "Pashto" },
  { code: "fa", label: "Persian" },
  { code: "pl", label: "Polish" },
  { code: "pt_BR", label: "Portuguese (BR)" },
  { code: "pt_PT", label: "Portuguese (POR)" },
  { code: "pa", label: "Punjabi" },
  { code: "ro", label: "Romanian" },
  { code: "ru", label: "Russian" },
  { code: "sr", label: "Serbian" },
  { code: "si_LK", label: "Sinhala" },
  { code: "sk", label: "Slovak" },
  { code: "sl", label: "Slovenian" },
  { code: "es", label: "Spanish" },
  { code: "es_AR", label: "Spanish (ARG)" },
  { code: "es_CL", label: "Spanish (CHL)" },
  { code: "es_CO", label: "Spanish (COL)" },
  { code: "es_CR", label: "Spanish (CRI)" },
  { code: "es_DO", label: "Spanish (DOM)" },
  { code: "es_EC", label: "Spanish (ECU)" },
  { code: "es_HN", label: "Spanish (HND)" },
  { code: "es_MX", label: "Spanish (MEX)" },
  { code: "es_PA", label: "Spanish (PAN)" },
  { code: "es_PE", label: "Spanish (PER)" },
  { code: "es_ES", label: "Spanish (SPA)" },
  { code: "es_UY", label: "Spanish (URY)" },
  { code: "sw", label: "Swahili" },
  { code: "sv", label: "Swedish" },
  { code: "ta", label: "Tamil" },
  { code: "te", label: "Telugu" },
  { code: "th", label: "Thai" },
  { code: "tr", label: "Turkish" },
  { code: "uk", label: "Ukrainian" },
  { code: "ur", label: "Urdu" },
  { code: "uz", label: "Uzbek" },
  { code: "vi", label: "Vietnamese" },
  { code: "zu", label: "Zulu" },
] as const;

export const TEMPLATE_CATEGORIES = [
  {
    value: "MARKETING",
    label: "Marketing",
    hint: "Promotions, offers, announcements. Meta bills each message to your WhatsApp account.",
  },
  {
    value: "UTILITY",
    label: "Utility",
    hint: "Order, booking and account updates the customer asked for.",
  },
] as const;

/** Path of the click-tracking redirect. A template URL ending in this + {{1}} is a tracked link. */
export const TRACKED_LINK_MARKER = "/public/r/";

export function isTrackedLinkUrl(url: string): boolean {
  return /^https?:\/\/[^\s/]+\/public\/r\/\{\{1\}\}$/.test(url.trim());
}

/** The template URL for a tracked button on this app's origin. */
export function trackedLinkTemplateUrl(linkBase: string): string {
  return `${linkBase.replace(/\/+$/, "")}${TRACKED_LINK_MARKER}{{1}}`;
}

export type WaHeaderType = "none" | "text" | "image" | "video" | "document" | "location";
export type WaButtonType = "url" | "phone" | "quick_reply" | "copy_code";

export type WaFormButton = {
  type: WaButtonType;
  /** Label. Not used by copy_code (WhatsApp draws its own "Copy code" label). */
  text: string;
  /** url: the link. A trailing {{1}} makes it dynamic. */
  url?: string;
  /** url with {{1}}: example value for {{1}}. */
  urlSample?: string;
  /**
   * "Track clicks": the button points at ReplyCleverly's redirect
   * (<app>/public/r/{{1}}) and the real destination is chosen per campaign.
   */
  track?: boolean;
  /**
   * track: the page the button should open. Stored with the template so the campaign step can
   * pre-fill it (the template itself only holds ReplyCleverly's redirect link).
   */
  destination?: string;
  /** phone: international number. */
  phone?: string;
  /** copy_code: example offer code. */
  code?: string;
};

/** One card of a carousel template. */
export type WaCarouselCard = {
  headerType: "image" | "video";
  /** header_handle from the Resumable Upload API. */
  mediaHandle: string;
  mediaFileName: string;
  /** Object URL used only for the on-screen preview. */
  mediaPreview: string;
  /** Optional card text (all cards or none). */
  body: string;
  bodySamples: string[];
  /** quick_reply / url / phone only, at most two. */
  buttons: WaFormButton[];
};

export type WaTemplateForm = {
  /** Which kind of template this is. Older saved forms have none: they are "custom". */
  type: WaTemplateType;
  name: string;
  category: WaCategory;
  language: string;
  /** Limited time offer: the headline and whether it shows an expiry countdown. */
  lto: { text: string; hasExpiration: boolean };
  /** Authentication: the Copy code button label and how long the code lasts. */
  auth: { buttonText: string; expiryMinutes: number; securityNote: boolean };
  /** Flows: the published Flow's ID, the button label and an optional first screen. */
  flow: { flowId: string; buttonText: string; screen: string };
  /** Carousel cards (carousel type only). */
  carousel: { cards: WaCarouselCard[] };
  /** Payment request: which payment the button offers and an example value for Meta's review. */
  payment: { method: "pix_dynamic_code" | "boleto" | "payment_link"; sample: string };
  header: {
    type: WaHeaderType;
    text: string;
    textSample: string;
    /** header_handle from the Resumable Upload API (image/video/document). */
    mediaHandle: string;
    mediaFileName: string;
    /** Data URL or object URL used only for the on-screen preview. */
    mediaPreview: string;
  };
  body: string;
  /** bodySamples[0] is the example for {{1}}, and so on. */
  bodySamples: string[];
  footer: string;
  buttons: WaFormButton[];
};

export function emptyCarouselCard(): WaCarouselCard {
  return { headerType: "image", mediaHandle: "", mediaFileName: "", mediaPreview: "", body: "", bodySamples: [], buttons: [] };
}

export function emptyTemplateForm(type: WaTemplateType = "custom"): WaTemplateForm {
  return {
    type,
    name: "",
    category: ALLOWED_CATEGORIES[type]?.[0] ?? "MARKETING",
    language: "en",
    lto: { text: "", hasExpiration: true },
    auth: { buttonText: "Copy code", expiryMinutes: 10, securityNote: true },
    flow: { flowId: "", buttonText: "Open form", screen: "" },
    carousel: { cards: [emptyCarouselCard(), emptyCarouselCard()] },
    payment: { method: "pix_dynamic_code", sample: "" },
    header: {
      type: type === "mpm" ? "text" : "none",
      text: "",
      textSample: "",
      mediaHandle: "",
      mediaFileName: "",
      mediaPreview: "",
    },
    body: "",
    bodySamples: [],
    footer: "",
    buttons: [],
  };
}

/* ───────────────────────────── variables ───────────────────────────── */

/** Variable numbers used in `text`, in order of appearance ({{1}} -> 1). */
export function extractVariables(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) out.push(Number(m[1]));
  return out;
}

/** Highest variable number in the text, 0 when there are none. */
export function variableCount(text: string): number {
  const vars = extractVariables(text);
  return vars.length ? Math.max(...vars) : 0;
}

/** Replace {{n}} with values[n-1] (or leave the placeholder when blank). */
export function renderWithValues(text: string, values: string[]): string {
  return text.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => {
    const v = values[Number(n) - 1];
    return v && v.trim() ? v : whole;
  });
}

/** True when the text is predominantly right-to-left script (Arabic/Hebrew). */
export function isRtlText(text: string): boolean {
  const rtl = (text.match(/[֐-ࣿיִ-﷿ﹰ-\uFEFF]/g) ?? [])
    .length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return rtl > 0 && rtl >= latin;
}

/** Keep the samples array exactly as long as the body's highest variable. */
export function syncBodySamples(body: string, samples: string[]): string[] {
  const n = variableCount(body);
  return Array.from({ length: n }, (_, i) => samples[i] ?? "");
}

/* ───────────────────────────── ordering ───────────────────────────── */

/**
 * The order buttons are submitted and shown in. Meta requires quick replies to
 * be grouped together at the start or the end of the list, so they always lead;
 * everything else keeps the order the user chose.
 */
export function orderedButtons(buttons: WaFormButton[]): WaFormButton[] {
  const quick = buttons.filter((b) => b.type === "quick_reply");
  const rest = buttons.filter((b) => b.type !== "quick_reply");
  return [...quick, ...rest];
}

/* ───────────────────────────── validation ───────────────────────────── */

export type TemplateValidation = {
  /** field path -> plain-English message. Empty = ready to submit. */
  errors: Record<string, string>;
  /** Things Meta may reject that the docs do not spell out. Never block. */
  warnings: string[];
};

/** Which wizard step (1-4) owns a field path. */
export function stepForField(path: string): 1 | 2 | 3 {
  if (path === "name" || path === "category" || path === "language") return 1;
  if (path.startsWith("buttons")) return 3;
  return 2;
}

export function isValidTemplateName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= TEMPLATE_LIMITS.name &&
    /^[a-z0-9_]+$/.test(name)
  );
}

/** Turn "Summer Sale 2026!" into "summer_sale_2026" - used as the user types. */
export function suggestTemplateName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+/, "")
    .slice(0, TEMPLATE_LIMITS.name);
}

/**
 * For a saved form: the pre-filled campaign value of every click-tracked button, keyed like the
 * campaign mapping (`link_<button index>`, indexes in the order the buttons are sent).
 */
export function defaultLinkMapping(form: Pick<WaTemplateForm, "buttons"> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const list = Array.isArray(form?.buttons) ? orderedButtons(form!.buttons) : [];
  list.forEach((b, i) => {
    if (b.type === "url" && b.track && (b.destination ?? "").trim()) out[`link_${i}`] = b.destination!.trim();
  });
  return out;
}

export function normalizePhoneDigits(raw: string): string {
  return raw.replace(/[^\d]/g, "");
}

function sequentialError(vars: number[], where: string): string | null {
  if (vars.length === 0) return null;
  const unique = [...new Set(vars)].sort((a, b) => a - b);
  for (let i = 0; i < unique.length; i++) {
    if (unique[i] !== i + 1) {
      return `${where} variables must be numbered in order: {{1}}, {{2}}, {{3}} with none skipped.`;
    }
  }
  return null;
}

/** Categories each type may use (Meta's rules). */
export const ALLOWED_CATEGORIES: Record<WaTemplateType, WaCategory[]> = {
  custom: ["MARKETING", "UTILITY"],
  flows: ["MARKETING", "UTILITY"],
  auth: ["AUTHENTICATION"],
  lto: ["MARKETING"],
  carousel: ["MARKETING"],
  catalog: ["MARKETING"],
  mpm: ["MARKETING"],
  call_permission: ["MARKETING", "UTILITY"],
  order_status: ["UTILITY"],
  order_details: ["UTILITY", "MARKETING"],
  checkout: ["MARKETING"],
  payment_request: ["UTILITY", "MARKETING"],
};

/** Header formats each type may use. */
export const HEADER_TYPES_BY_TYPE: Record<WaTemplateType, WaHeaderType[]> = {
  custom: ["none", "text", "image", "video", "document", "location"],
  flows: ["none", "text", "image", "video", "document", "location"],
  auth: ["none"],
  lto: ["none", "image", "video"],
  carousel: ["none"],
  catalog: ["none"],
  mpm: ["text"], // Meta lists a text header as required for multi-product templates
  call_permission: ["none"],
  order_status: ["none"],
  order_details: ["none", "text", "image", "video", "document", "location"],
  checkout: ["none", "text", "image", "video", "document", "location"],
  payment_request: ["none", "text", "image", "video", "document", "location"],
};

/** Types whose only button is the one WhatsApp draws itself (no custom buttons). */
const FIXED_BUTTON_TYPES: WaTemplateType[] = ["flows", "catalog", "mpm", "call_permission", "order_status", "order_details", "checkout", "payment_request"];

function nameAndLanguageErrors(form: WaTemplateForm, errors: Record<string, string>) {
  const L = TEMPLATE_LIMITS;
  if (!form.name) {
    errors.name = "Give the template a name.";
  } else if (!/^[a-z0-9_]+$/.test(form.name)) {
    errors.name =
      "Use only lowercase letters, numbers and underscores - no spaces or capitals (e.g. summer_sale_2026).";
  } else if (form.name.length > L.name) {
    errors.name = `The name can be at most ${L.name} characters.`;
  }
  if (!form.language) errors.language = "Choose a language.";
}

/** Authentication / OTP: Meta writes the message; we only choose the button label and expiry. */
function validateAuthForm(form: WaTemplateForm): TemplateValidation {
  const errors: Record<string, string> = {};
  const L = TEMPLATE_LIMITS;
  nameAndLanguageErrors(form, errors);
  if (form.category !== "AUTHENTICATION") errors.category = "An OTP template uses the Authentication category.";
  const label = (form.auth?.buttonText ?? "").trim();
  if (!label) errors["auth.buttonText"] = "Enter the button label, e.g. Copy code.";
  else if (label.length > L.buttonText) errors["auth.buttonText"] = `The button label can be at most ${L.buttonText} characters.`;
  const mins = Number(form.auth?.expiryMinutes);
  if (!Number.isInteger(mins) || mins < L.otpMinMinutes || mins > L.otpMaxMinutes) {
    errors["auth.expiryMinutes"] = `Choose a whole number of minutes between ${L.otpMinMinutes} and ${L.otpMaxMinutes}.`;
  }
  return { errors, warnings: [] };
}

/** Carousel: a message body plus 2 to 10 identical-shaped cards. */
function validateCarouselForm(form: WaTemplateForm): TemplateValidation {
  const errors: Record<string, string> = {};
  const warnings: string[] = [];
  const L = TEMPLATE_LIMITS;
  nameAndLanguageErrors(form, errors);
  if (form.category !== "MARKETING") errors.category = "Carousel templates are Marketing templates.";

  const body = form.body;
  if (!body.trim()) {
    errors.body = "Write the message that appears above the cards.";
  } else {
    if (body.length > L.body) errors.body = `The message can be at most ${L.body} characters (it is ${body.length}).`;
    const seq = sequentialError(extractVariables(body), "Body");
    if (seq) errors.body = seq;
    for (let i = 0; i < variableCount(body); i++) {
      if (!(form.bodySamples[i] ?? "").trim()) errors[`bodySamples.${i + 1}`] = `Meta requires an example value for {{${i + 1}}}.`;
    }
  }

  const cards = form.carousel?.cards ?? [];
  if (cards.length < L.carouselMinCards || cards.length > L.carouselMaxCards) {
    errors.cards = `A carousel needs ${L.carouselMinCards} to ${L.carouselMaxCards} cards.`;
  }
  const format = cards[0]?.headerType;
  const anyBody = cards.some((c) => c.body.trim());
  const shape = (c: WaCarouselCard) => c.buttons.map((b) => b.type).join(",");
  cards.forEach((c, i) => {
    const key = `cards.${i}`;
    if (c.headerType !== format) errors[`${key}.header`] = "Every card must use the same kind of picture or video.";
    if (!c.mediaHandle) errors[`${key}.media`] = `Card ${i + 1}: upload an example ${c.headerType}.`;
    if (anyBody && !c.body.trim()) errors[`${key}.body`] = `Card ${i + 1}: if one card has text, every card needs text.`;
    if (c.body.length > L.carouselCardBody) errors[`${key}.body`] = `Card text can be at most ${L.carouselCardBody} characters.`;
    const cv = variableCount(c.body);
    for (let v = 0; v < cv; v++) {
      if (!(c.bodySamples[v] ?? "").trim()) errors[`${key}.bodySamples.${v + 1}`] = `Card ${i + 1}: add an example for {{${v + 1}}}.`;
    }
    if (c.buttons.length > L.carouselCardButtons) errors[`${key}.buttons`] = `A card can have at most ${L.carouselCardButtons} buttons.`;
    if (shape(c) !== shape(cards[0])) errors[`${key}.buttons`] = "Every card must have the same buttons in the same order.";
    c.buttons.forEach((b, j) => {
      const bk = `${key}.buttons.${j}`;
      if (!["quick_reply", "url", "phone"].includes(b.type)) errors[`${bk}.text`] = "Cards support quick reply, website and phone buttons.";
      if (!b.text.trim()) errors[`${bk}.text`] = "Enter the button label.";
      else if (b.text.length > L.buttonText) errors[`${bk}.text`] = `Button labels can be at most ${L.buttonText} characters.`;
      if (b.type === "url") {
        const url = (b.url ?? "").trim();
        if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(url)) errors[`${bk}.url`] = "Enter a full address starting with https://";
        else if (extractVariables(url).length > 0) {
          if (!/\{\{1\}\}$/.test(url)) errors[`${bk}.url`] = "The variable {{1}} must be at the very end of the address.";
          else if (!(b.urlSample ?? "").trim()) errors[`${bk}.urlSample`] = "Enter an example value for {{1}}.";
        }
      }
      if (b.type === "phone") {
        const digits = normalizePhoneDigits(b.phone ?? "");
        if (digits.length < L.phoneDigitsMin || digits.length > L.phoneDigitsMax) errors[`${bk}.phone`] = "Enter the phone number with country code.";
      }
    });
  });
  if (cards.length >= L.carouselMinCards) warnings.push(`The number of cards is fixed once the template is approved: you will always send exactly ${cards.length}.`);
  return { errors, warnings };
}

export function validateTemplateForm(form: WaTemplateForm): TemplateValidation {
  const errors: Record<string, string> = {};
  const warnings: string[] = [];
  const L = TEMPLATE_LIMITS;
  const type: WaTemplateType = form.type ?? "custom";
  if (type === "auth") return validateAuthForm(form);
  if (type === "carousel") return validateCarouselForm(form);

  /* Step 1 - basics */
  nameAndLanguageErrors(form, errors);
  if (!(ALLOWED_CATEGORIES[type] ?? ALLOWED_CATEGORIES.custom).includes(form.category)) {
    errors.category = (ALLOWED_CATEGORIES[type] ?? []).length === 1 ? "This template type uses a fixed category." : "Choose Marketing or Utility.";
  }

  /* Type-specific fields */
  if (type === "lto") {
    const t = (form.lto?.text ?? "").trim();
    if (!t) errors["lto.text"] = "Enter the offer headline, e.g. Expiring offer!";
    else if (t.length > L.ltoText) errors["lto.text"] = `The offer headline can be at most ${L.ltoText} characters.`;
  }
  if (type === "payment_request") {
    const v = (form.payment?.sample ?? "").trim();
    if (!v) errors["payment.sample"] = "Enter an example for Meta's review (the real code or link is supplied for each message).";
    else if (form.payment.method === "payment_link" && !/^https:\/\/\S+\.\S+/i.test(v)) errors["payment.sample"] = "Enter an example link starting with https://";
  }
  if (type === "flows") {
    if (!/^\d{5,25}$/.test((form.flow?.flowId ?? "").trim())) errors["flow.flowId"] = "Choose one of your published forms, or enter a Flow ID (digits only).";
    const t = (form.flow?.buttonText ?? "").trim();
    if (!t) errors["flow.buttonText"] = "Enter the button label, e.g. Open form.";
    else if (t.length > L.buttonText) errors["flow.buttonText"] = `The button label can be at most ${L.buttonText} characters.`;
  }

  /* Step 2 - header */
  const h = form.header;
  if (!(HEADER_TYPES_BY_TYPE[type] ?? HEADER_TYPES_BY_TYPE.custom).includes(h.type)) {
    errors["header.type"] = "This template type doesn't support that kind of header.";
  }
  if (h.type === "text") {
    if (!h.text.trim()) {
      errors["header.text"] = type === "mpm" ? "Enter the header text, e.g. Today's menu. Multi-product templates need one." : "Enter the header text, or choose no header.";
    } else {
      if (h.text.length > L.headerText) {
        errors["header.text"] = `The header can be at most ${L.headerText} characters.`;
      }
      const hv = extractVariables(h.text);
      if (hv.length > 1 || hv.some((n) => n !== 1)) {
        errors["header.text"] =
          "A header can contain only one variable, written {{1}}.";
      } else if (hv.length === 1 && !h.textSample.trim()) {
        errors["header.sample"] =
          "Meta requires an example value for the header variable {{1}}.";
      }
    }
  } else if (type === "mpm") {
    errors["header.text"] = "Multi-product templates need a text header, e.g. Today's menu.";
  } else if (h.type !== "none" && h.type !== "location") {
    if (!h.mediaHandle) {
      errors["header.media"] = `Upload an example ${h.type} - Meta requires a sample for media headers.`;
    }
  }

  /* Step 2 - body */
  const body = form.body;
  if (!body.trim()) {
    if (type !== "call_permission") errors.body = "Write the message body.";
  } else {
    const bodyMax = type === "lto" ? L.ltoBody : L.body;
    if (body.length > bodyMax) {
      errors.body = `The body can be at most ${bodyMax} characters (it is ${body.length}).`;
    }
    const seq = sequentialError(extractVariables(body), "Body");
    if (seq) errors.body = seq;
    const n = variableCount(body);
    for (let i = 0; i < n; i++) {
      if (!(form.bodySamples[i] ?? "").trim()) {
        errors[`bodySamples.${i + 1}`] =
          `Meta requires an example value for {{${i + 1}}}.`;
      } else if ((form.bodySamples[i] ?? "").length > L.sampleLength) {
        errors[`bodySamples.${i + 1}`] =
          `Keep the example for {{${i + 1}}} under ${L.sampleLength} characters.`;
      }
    }
    // Docs are silent on these - warn only.
    if (/^\s*\{\{\s*\d+\s*\}\}/.test(body) || /\{\{\s*\d+\s*\}\}[\s.!?,]*$/.test(body)) {
      warnings.push(
        "The body starts or ends with a variable. Meta often rejects that - add some text before the first and after the last variable.",
      );
    }
    if (n > 0 && body.replace(/\{\{\s*\d+\s*\}\}/g, "").trim().split(/\s+/).length < n * 3) {
      warnings.push(
        "There are many variables for the amount of text. Meta may reject templates that are mostly variables.",
      );
    }
  }

  /* Step 2 - footer */
  if (form.footer) {
    if (form.footer.length > L.footer) {
      errors.footer = `The footer can be at most ${L.footer} characters.`;
    } else if (extractVariables(form.footer).length > 0) {
      errors.footer = "The footer cannot contain variables.";
    }
  }

  if (type === "lto" && form.footer.trim()) {
    errors.footer = "Offer templates can't have a footer.";
  }

  /* Step 3 - buttons */
  const btns = form.buttons;
  if (FIXED_BUTTON_TYPES.includes(type) && btns.length > 0) {
    errors.buttons = "This template type has its own button, so extra buttons aren't allowed.";
  }
  if (type === "lto" && btns.some((b) => b.type === "phone" || b.type === "quick_reply")) {
    errors.buttons = "Offer templates support only Visit website and Copy offer code buttons.";
  }
  if (btns.length > L.buttonsTotal) {
    errors.buttons = `You can add at most ${L.buttonsTotal} buttons.`;
  }
  const count = (t: WaButtonType) => btns.filter((b) => b.type === t).length;
  if (count("url") > L.urlButtons) {
    errors.buttons = `You can add at most ${L.urlButtons} Visit website buttons.`;
  }
  if (count("phone") > L.phoneButtons) {
    errors.buttons = `You can add only ${L.phoneButtons} Call phone number button.`;
  }
  if (count("copy_code") > L.copyCodeButtons) {
    errors.buttons = `You can add only ${L.copyCodeButtons} Copy offer code button.`;
  }
  if (count("quick_reply") > L.quickReplyButtons) {
    errors.buttons = `You can add at most ${L.quickReplyButtons} quick replies.`;
  }
  const hasQuick = count("quick_reply") > 0;
  const hasOther = btns.some((b) => b.type !== "quick_reply");
  if (btns.length >= 4 || (hasQuick && hasOther)) {
    warnings.push(
      "With 4 or more buttons, or quick replies mixed with other buttons, the template can't be viewed on WhatsApp Desktop.",
    );
  }

  btns.forEach((b, i) => {
    const key = `buttons.${i}`;
    if (b.type !== "copy_code") {
      if (!b.text.trim()) {
        errors[`${key}.text`] = "Enter the button label.";
      } else if (b.text.length > L.buttonText) {
        errors[`${key}.text`] = `Button labels can be at most ${L.buttonText} characters.`;
      }
    }
    if (b.type === "url" && b.track) {
      // The template holds ReplyCleverly's redirect; what matters here is where it leads.
      const dest = (b.destination ?? "").trim();
      if (!dest) errors[`${key}.url`] = "Enter the website this button should open.";
      else if (!/^https:\/\/[^\s]+\.[^\s]+/i.test(dest)) errors[`${key}.url`] = "Enter a full address starting with https://";
    } else if (b.type === "url") {
      const url = (b.url ?? "").trim();
      if (!url) {
        errors[`${key}.url`] = "Enter the website address.";
      } else if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(url)) {
        errors[`${key}.url`] = "Enter a full address starting with https://";
      } else if (url.length > L.urlLength) {
        errors[`${key}.url`] = `The address can be at most ${L.urlLength} characters.`;
      } else {
        const uv = extractVariables(url);
        if (uv.length > 1 || uv.some((n) => n !== 1)) {
          errors[`${key}.url`] = "A button link can contain only one variable, {{1}}.";
        } else if (uv.length === 1) {
          if (!/\{\{1\}\}$/.test(url)) {
            errors[`${key}.url`] = "The variable {{1}} must be at the very end of the address.";
          } else if (!(b.urlSample ?? "").trim()) {
            errors[`${key}.urlSample`] = "Enter an example value for {{1}}.";
          }
        }
      }
    } else if (b.type === "phone") {
      const digits = normalizePhoneDigits(b.phone ?? "");
      if (digits.length < L.phoneDigitsMin || digits.length > L.phoneDigitsMax) {
        errors[`${key}.phone`] =
          "Enter the phone number with country code, e.g. +97455123456.";
      }
    } else if (b.type === "copy_code") {
      const code = (b.code ?? "").trim();
      if (!code) {
        errors[`${key}.code`] = "Enter an example offer code, e.g. SAVE20.";
      } else if (code.length > (type === "lto" ? L.ltoCode : L.copyCodeExample)) {
        errors[`${key}.code`] = `The example code can be at most ${type === "lto" ? L.ltoCode : L.copyCodeExample} characters.`;
      }
    }
  });

  return { errors, warnings };
}

/* ───────────────────────────── Meta payload ───────────────────────────── */

export type MetaComponent = Record<string, unknown>;

/** The `components` array for POST /{waba-id}/message_templates. */
/** Authentication / OTP template (Meta writes the text; we send only these settings). */
function buildAuthComponents(form: WaTemplateForm): MetaComponent[] {
  return [
    { type: "BODY", add_security_recommendation: !!form.auth.securityNote },
    { type: "FOOTER", code_expiration_minutes: Number(form.auth.expiryMinutes) },
    {
      type: "BUTTONS",
      buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: form.auth.buttonText.trim() }],
    },
  ];
}

/** Media card carousel (Meta: body + a `carousel` component with identical-shaped cards). */
function buildCarouselComponents(form: WaTemplateForm): MetaComponent[] {
  const n = variableCount(form.body);
  const out: MetaComponent[] = [
    {
      type: "BODY",
      text: form.body,
      ...(n > 0 ? { example: { body_text: [form.bodySamples.slice(0, n)] } } : {}),
    },
  ];
  const cards = form.carousel.cards.map((c) => {
    const comps: MetaComponent[] = [
      { type: "HEADER", format: c.headerType.toUpperCase(), example: { header_handle: [c.mediaHandle] } },
    ];
    if (c.body.trim()) {
      const cn = variableCount(c.body);
      comps.push({
        type: "BODY",
        text: c.body,
        ...(cn > 0 ? { example: { body_text: [c.bodySamples.slice(0, cn)] } } : {}),
      });
    }
    const buttons = c.buttons.map(metaButton);
    if (buttons.length) comps.push({ type: "BUTTONS", buttons });
    return { components: comps };
  });
  out.push({ type: "CAROUSEL", cards });
  return out;
}

function metaButton(b: WaFormButton): MetaComponent {
  switch (b.type) {
    case "quick_reply":
      return { type: "QUICK_REPLY", text: b.text };
    case "phone":
      return { type: "PHONE_NUMBER", text: b.text, phone_number: normalizePhoneDigits(b.phone ?? "") };
    case "copy_code":
      return { type: "COPY_CODE", example: (b.code ?? "").trim() };
    case "url": {
      const url = (b.url ?? "").trim();
      const dynamic = extractVariables(url).length > 0;
      return { type: "URL", text: b.text, url, ...(dynamic ? { example: [(b.urlSample ?? "").trim()] } : {}) };
    }
  }
}

export function buildMetaComponents(form: WaTemplateForm): MetaComponent[] {
  const type: WaTemplateType = form.type ?? "custom";
  if (type === "auth") return buildAuthComponents(form);
  if (type === "carousel") return buildCarouselComponents(form);

  const out: MetaComponent[] = [];
  const h = form.header;

  if (h.type === "text") {
    const hasVar = extractVariables(h.text).length > 0;
    out.push({
      type: "HEADER",
      format: "TEXT",
      text: h.text,
      ...(hasVar ? { example: { header_text: [h.textSample] } } : {}),
    });
  } else if (h.type === "location") {
    out.push({ type: "HEADER", format: "LOCATION" });
  } else if (h.type !== "none") {
    out.push({
      type: "HEADER",
      format: h.type.toUpperCase(),
      example: { header_handle: [h.mediaHandle] },
    });
  }

  if (type === "lto") {
    out.push({
      type: "LIMITED_TIME_OFFER",
      limited_time_offer: { text: form.lto.text.trim(), has_expiration: !!form.lto.hasExpiration },
    });
  }

  const n = variableCount(form.body);
  if (form.body.trim() || type !== "call_permission") {
    out.push({
      type: "BODY",
      text: form.body,
      ...(n > 0
        ? { example: { body_text: [form.bodySamples.slice(0, n)] } }
        : {}),
    });
  }

  if (form.footer.trim() && type !== "lto") out.push({ type: "FOOTER", text: form.footer });

  // Types with a button WhatsApp draws itself.
  if (type === "flows") {
    const screen = (form.flow.screen ?? "").trim();
    out.push({
      type: "BUTTONS",
      buttons: [
        {
          type: "FLOW",
          text: form.flow.buttonText.trim(),
          flow_id: form.flow.flowId.trim(),
          flow_action: "navigate",
          ...(screen ? { navigate_screen: screen } : {}),
        },
      ],
    });
    return out;
  }
  if (type === "catalog") {
    out.push({ type: "BUTTONS", buttons: [{ type: "CATALOG", text: "View catalog" }] });
    return out;
  }
  if (type === "mpm") {
    out.push({ type: "BUTTONS", buttons: [{ type: "MPM", text: "View items" }] });
    return out;
  }
  if (type === "call_permission") {
    out.push({ type: "call_permission_request" });
    return out;
  }
  if (type === "order_status") return out; // body + footer only; the status is supplied when sending
  if (type === "order_details") {
    out.push({ type: "BUTTONS", buttons: [{ type: "ORDER_DETAILS", text: "Review and Pay" }] });
    return out;
  }
  if (type === "checkout") {
    out.push({ type: "BUTTONS", buttons: [{ type: "order_details", text: "Buy now" }] });
    return out;
  }
  if (type === "payment_request") {
    const sample = (form.payment.sample ?? "").trim();
    const m = form.payment.method;
    out.push({
      type: "BUTTONS",
      buttons: [
        {
          type: "PAYMENT_REQUEST",
          text: m === "boleto" ? "Copy Boleto code" : m === "pix_dynamic_code" ? "Copy Pix code" : "Open payment link",
          payment_setting:
            m === "boleto"
              ? { type: "boleto", boleto: { digitable_line: sample } }
              : m === "pix_dynamic_code"
                ? { type: "pix_dynamic_code", pix_dynamic_code: { code: sample } }
                : { type: "payment_link", payment_link: { uri: sample } },
        },
      ],
    });
    return out;
  }

  const buttons = orderedButtons(form.buttons).map((b) => {
    switch (b.type) {
      case "quick_reply":
        return { type: "QUICK_REPLY", text: b.text };
      case "phone":
        return {
          type: "PHONE_NUMBER",
          text: b.text,
          phone_number: normalizePhoneDigits(b.phone ?? ""),
        };
      case "copy_code":
        return { type: "COPY_CODE", example: (b.code ?? "").trim() };
      case "url": {
        const url = (b.url ?? "").trim();
        const dynamic = extractVariables(url).length > 0;
        return {
          type: "URL",
          text: b.text,
          url,
          ...(dynamic ? { example: [(b.urlSample ?? "").trim()] } : {}),
        };
      }
    }
  });
  if (buttons.length) out.push({ type: "BUTTONS", buttons });

  return out;
}

export function buildCreateTemplateBody(form: WaTemplateForm) {
  const type: WaTemplateType = form.type ?? "custom";
  return {
    name: form.name,
    language: form.language,
    category: form.category,
    // Order status is a Utility sub-category; order details can sit under Marketing with a display format.
    ...(type === "order_status" ? { sub_category: "ORDER_STATUS" } : {}),
    ...(type === "order_details" && form.category === "MARKETING" ? { display_format: "order_details" } : {}),
    components: buildMetaComponents(form),
  };
}

/* ───────────────────── reading components back (campaigns) ───────────────────── */

export type SummaryButton = {
  index: number;
  type: "URL" | "PHONE_NUMBER" | "QUICK_REPLY" | "COPY_CODE" | "FLOW" | "CATALOG" | "MPM" | "OTHER";
  text: string;
  url: string;
  dynamicUrl: boolean;
  /** Points at the click-tracking redirect; the campaign supplies the destination. */
  tracked: boolean;
};

export type ComponentsSummary = {
  headerFormat: "NONE" | "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT" | "LOCATION" | "OTHER";
  headerText: string;
  headerVariable: boolean;
  bodyText: string;
  bodyVariableCount: number;
  footerText: string;
  buttons: SummaryButton[];
  /** Limited-time offer: the headline and whether it carries an expiry countdown. null = not an offer. */
  lto: { text: string; hasExpiration: boolean } | null;
  /** Carousel cards (identical shape each). null = not a carousel. */
  carousel: {
    cards: {
      headerFormat: "IMAGE" | "VIDEO";
      bodyVariableCount: number;
      buttons: SummaryButton[];
    }[];
  } | null;
  /** The template asks the customer for permission to call. */
  callPermission: boolean;
  /**
   * Why a campaign cannot send this template today (authentication, catalog, multi-product,
   * flows, order / payment types need per-message data a campaign doesn't collect). null = OK.
   */
  unsupportedReason: string | null;
};

const KNOWN_BUTTONS = ["URL", "PHONE_NUMBER", "QUICK_REPLY", "COPY_CODE", "FLOW", "CATALOG", "MPM"] as const;

function summarizeButtonList(raw: MetaComponent[]): SummaryButton[] {
  return raw.map((b, index) => {
    const t = String(b.type ?? "").toUpperCase();
    const url = String(b.url ?? "");
    return {
      index,
      type: (KNOWN_BUTTONS as readonly string[]).includes(t) ? (t as (typeof KNOWN_BUTTONS)[number]) : "OTHER",
      text: String(b.text ?? ""),
      url,
      dynamicUrl: t === "URL" && extractVariables(url).length > 0,
      tracked: t === "URL" && isTrackedLinkUrl(url),
    };
  });
}

const UNSUPPORTED_BUTTONS: Record<string, string> = {
  OTP: "Authentication (OTP) templates carry a one-time code per customer, so they aren't used in campaigns.",
  SPM: "Single-product templates need a product chosen per message, so a campaign can't send them yet.",
  ORDER_DETAILS: "Order, checkout and payment templates need order data per message, so a campaign can't send them. Send them from your order system.",
  PAYMENT_REQUEST: "Payment request templates need a payment code or link per message, so a campaign can't send them.",
  VOICE_CALL: "Call-button templates aren't supported in campaigns yet.",
};

/**
 * Read a Meta `components` array (as stored on a template, whether we created
 * it or synced it from Meta) into the parts a campaign needs: how many body
 * variables to map, whether the header needs media, which buttons take a value.
 */
export function summarizeComponents(components: unknown): ComponentsSummary {
  const list = Array.isArray(components) ? (components as MetaComponent[]) : [];
  const get = (t: string) =>
    list.find((c) => String(c.type ?? "").toUpperCase() === t);
  const header = get("HEADER");
  const body = get("BODY");
  const footer = get("FOOTER");
  const buttonsComp = get("BUTTONS");
  const offer = get("LIMITED_TIME_OFFER");
  const carouselComp = get("CAROUSEL");

  const fmt = String(header?.format ?? "").toUpperCase();
  const headerFormat: ComponentsSummary["headerFormat"] = !header
    ? "NONE"
    : fmt === "TEXT" || fmt === "IMAGE" || fmt === "VIDEO" || fmt === "DOCUMENT" || fmt === "LOCATION"
      ? fmt
      : "OTHER";
  const headerText = String(header?.text ?? "");
  const bodyText = String(body?.text ?? "");

  const rawButtons = Array.isArray(buttonsComp?.buttons)
    ? (buttonsComp!.buttons as MetaComponent[])
    : [];
  const buttons = summarizeButtonList(rawButtons);

  const ltoRaw = (offer?.limited_time_offer ?? null) as { text?: string; has_expiration?: boolean } | null;
  const lto = offer ? { text: String(ltoRaw?.text ?? ""), hasExpiration: ltoRaw?.has_expiration !== false } : null;

  let carousel: ComponentsSummary["carousel"] = null;
  if (carouselComp && Array.isArray(carouselComp.cards)) {
    carousel = {
      cards: (carouselComp.cards as { components?: MetaComponent[] }[]).map((card) => {
        const comps = Array.isArray(card.components) ? card.components : [];
        const ch = comps.find((c) => String(c.type ?? "").toUpperCase() === "HEADER");
        const cb = comps.find((c) => String(c.type ?? "").toUpperCase() === "BODY");
        const cbtn = comps.find((c) => String(c.type ?? "").toUpperCase() === "BUTTONS");
        return {
          headerFormat: String(ch?.format ?? "").toUpperCase() === "VIDEO" ? ("VIDEO" as const) : ("IMAGE" as const),
          bodyVariableCount: variableCount(String(cb?.text ?? "")),
          buttons: summarizeButtonList(Array.isArray(cbtn?.buttons) ? (cbtn!.buttons as MetaComponent[]) : []),
        };
      }),
    };
  }

  const callPermission = list.some((c) => String(c.type ?? "").toUpperCase() === "CALL_PERMISSION_REQUEST");

  let unsupportedReason: string | null = null;
  for (const b of rawButtons) {
    const reason = UNSUPPORTED_BUTTONS[String(b.type ?? "").toUpperCase()];
    if (reason) {
      unsupportedReason = reason;
      break;
    }
  }
  if (!unsupportedReason && fmt === "PRODUCT") unsupportedReason = "Product headers aren't supported in campaigns yet.";

  return {
    headerFormat,
    headerText,
    headerVariable: headerFormat === "TEXT" && extractVariables(headerText).length > 0,
    bodyText,
    bodyVariableCount: variableCount(bodyText),
    footerText: String(footer?.text ?? ""),
    buttons,
    lto,
    carousel,
    callPermission,
    unsupportedReason,
  };
}

/* ───────────────────────── message send payload ───────────────────────── */

export type SendCarouselCard = {
  /** https link to this card's image or video. */
  mediaUrl: string;
  body?: string[];
  /** Value appended to each dynamic URL button on the card, keyed by button index. */
  urlSuffix?: Record<number, string>;
  /** Payload returned when a quick-reply button on the card is tapped, keyed by button index. */
  quickReplyPayload?: Record<number, string>;
};

export type SendParams = {
  /** Values for body {{1}}..{{n}}. */
  body: string[];
  /** Value for header {{1}} when the header is text with a variable. */
  headerText?: string;
  /** https link to the header image/video/document. */
  headerMediaUrl?: string;
  /** Location header: where the business (or event) is. */
  headerLocation?: { latitude: string; longitude: string; name?: string; address?: string };
  /** Limited-time offer: when the offer ends, Unix time in milliseconds. */
  ltoExpiresAtMs?: number;
  /** Value appended to each dynamic URL button, keyed by button index. */
  urlSuffix?: Record<number, string>;
  /** Offer code for the copy-code button. */
  couponCode?: string;
  /** Carousel: one entry per card, in order. */
  cards?: SendCarouselCard[];
  /**
   * Flows: echoed back with the customer's answers. We set it to the campaign recipient's id so each
   * submission can be matched to the person it was sent to (Meta defaults it to "unused").
   */
  flowToken?: string;
  /** Catalog and multi-product templates: the product (retailer id) whose picture is the thumbnail. */
  thumbnailProductId?: string;
  /** Multi-product templates: sections of products (retailer ids), up to 10 sections and 30 products in all. */
  productSections?: { title: string; productIds: string[] }[];
};

/**
 * Body for POST /{phone-number-id}/messages sending an approved template.
 *
 * Verified against Meta's documentation (read 2026-11-25): the overall shape, body / URL-button
 * parameters, the media header link, the location header, the limited-time-offer expiry
 * (`limited_time_offer.expiration_time_ms`, Unix milliseconds), the copy-code `coupon_code`
 * parameter and the carousel `cards[].card_index` structure. Omitting the parameters of a quick-reply
 * button follows Meta's format but still deserves a check on a real send to your test number.
 */
export function buildTemplateSendPayload(args: {
  to: string;
  name: string;
  language: string;
  summary: ComponentsSummary;
  params: SendParams;
}) {
  const { summary, params } = args;
  const components: MetaComponent[] = [];

  if (summary.headerFormat === "TEXT" && summary.headerVariable) {
    components.push({
      type: "header",
      parameters: [{ type: "text", text: params.headerText ?? "" }],
    });
  } else if (summary.headerFormat === "LOCATION") {
    const loc = params.headerLocation;
    components.push({
      type: "header",
      parameters: [
        {
          type: "location",
          location: {
            latitude: loc?.latitude ?? "",
            longitude: loc?.longitude ?? "",
            ...(loc?.name ? { name: loc.name } : {}),
            ...(loc?.address ? { address: loc.address } : {}),
          },
        },
      ],
    });
  } else if (
    summary.headerFormat === "IMAGE" ||
    summary.headerFormat === "VIDEO" ||
    summary.headerFormat === "DOCUMENT"
  ) {
    const kind = summary.headerFormat.toLowerCase();
    components.push({
      type: "header",
      parameters: [{ type: kind, [kind]: { link: params.headerMediaUrl ?? "" } }],
    });
  }

  if (summary.bodyVariableCount > 0) {
    components.push({
      type: "body",
      parameters: Array.from({ length: summary.bodyVariableCount }, (_, i) => ({
        type: "text",
        text: params.body[i] ?? "",
      })),
    });
  }

  if (summary.lto && summary.lto.hasExpiration) {
    components.push({
      type: "limited_time_offer",
      parameters: [
        { type: "limited_time_offer", limited_time_offer: { expiration_time_ms: params.ltoExpiresAtMs ?? 0 } },
      ],
    });
  }

  for (const b of summary.buttons) {
    if (b.type === "URL" && b.dynamicUrl) {
      components.push({
        type: "button",
        sub_type: "url",
        index: String(b.index),
        parameters: [{ type: "text", text: params.urlSuffix?.[b.index] ?? "" }],
      });
    } else if (b.type === "COPY_CODE") {
      components.push({
        type: "button",
        sub_type: "copy_code",
        index: String(b.index),
        parameters: [{ type: "coupon_code", coupon_code: params.couponCode ?? "" }],
      });
    } else if (b.type === "CATALOG") {
      // Documented (catalog templates): sub_type "CATALOG", index 0, action.thumbnail_product_retailer_id.
      components.push({
        type: "button",
        sub_type: "CATALOG",
        index: b.index,
        parameters: [{ type: "action", action: { thumbnail_product_retailer_id: params.thumbnailProductId ?? "" } }],
      });
    } else if (b.type === "MPM") {
      // Documented (multi-product templates): sub_type "mpm", index 0, thumbnail + sections of product_items.
      components.push({
        type: "button",
        sub_type: "mpm",
        index: b.index,
        parameters: [
          {
            type: "action",
            action: {
              thumbnail_product_retailer_id: params.thumbnailProductId ?? "",
              sections: (params.productSections ?? []).map((sec) => ({
                title: sec.title,
                product_items: sec.productIds.map((id) => ({ product_retailer_id: id })),
              })),
            },
          },
        ],
      });
    } else if (b.type === "FLOW") {
      // Documented (Flows templates): sub_type "flow", index "0", action.flow_token optional (default "unused").
      components.push({
        type: "button",
        sub_type: "flow",
        index: String(b.index),
        parameters: [{ type: "action", action: { flow_token: params.flowToken || "unused" } }],
      });
    }
  }

  if (summary.carousel) {
    components.push({
      type: "carousel",
      cards: summary.carousel.cards.map((card, i) => {
        const p = params.cards?.[i];
        const comps: MetaComponent[] = [
          {
            type: "header",
            parameters: [
              card.headerFormat === "VIDEO"
                ? { type: "video", video: { link: p?.mediaUrl ?? "" } }
                : { type: "image", image: { link: p?.mediaUrl ?? "" } },
            ],
          },
        ];
        if (card.bodyVariableCount > 0) {
          comps.push({
            type: "body",
            parameters: Array.from({ length: card.bodyVariableCount }, (_, v) => ({ type: "text", text: p?.body?.[v] ?? "" })),
          });
        }
        for (const b of card.buttons) {
          if (b.type === "QUICK_REPLY") {
            comps.push({
              type: "button",
              sub_type: "quick_reply",
              index: String(b.index),
              parameters: [{ type: "payload", payload: p?.quickReplyPayload?.[b.index] ?? b.text }],
            });
          } else if (b.type === "URL" && b.dynamicUrl) {
            comps.push({
              type: "button",
              sub_type: "url",
              index: String(b.index),
              parameters: [{ type: "text", text: p?.urlSuffix?.[b.index] ?? "" }],
            });
          }
        }
        return { card_index: i, components: comps };
      }),
    });
  }

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: args.to,
    type: "template",
    template: {
      name: args.name,
      language: { code: args.language },
      ...(components.length ? { components } : {}),
    },
  };
}

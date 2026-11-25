/**
 * Meta's Template Library (pre-written UTILITY templates): normalising what the API
 * returns, and building the request to create one. PURE (no imports).
 *
 * Facts from Meta's "Template Library" documentation (read 2026-11-24):
 *  - The library holds pre-written UTILITY and AUTHENTICATION templates. It does NOT
 *    contain marketing templates - those always go through Meta's review.
 *  - Library content is fixed (it cannot be edited); you only fill in the parameters.
 *  - Create with POST /{waba}/message_templates { name, category: "UTILITY", language,
 *    library_template_name, library_template_body_inputs?, library_template_button_inputs? }.
 *    The docs' example response shows status APPROVED.
 *  - Browse: GET /message_template_library with optional search, topic, usecase,
 *    industry, language, name.
 * NOT VERIFIED in the docs: paging, the exact response envelope (an array vs. one object
 * vs. {data}), the permission required, and the exact shape of button inputs for types
 * other than URL. This module therefore accepts any of those envelopes and only supports
 * the button types the docs show (URL, PHONE_NUMBER, QUICK_REPLY).
 */

export const LIBRARY_TOPICS = [
  { value: "ACCOUNT_UPDATE", label: "Account update" },
  { value: "CUSTOMER_FEEDBACK", label: "Customer feedback" },
  { value: "ORDER_MANAGEMENT", label: "Order management" },
  { value: "PAYMENTS", label: "Payments" },
] as const;

export const LIBRARY_INDUSTRIES = [
  { value: "E_COMMERCE", label: "E-commerce" },
  { value: "FINANCIAL_SERVICES", label: "Financial services" },
] as const;

export const LIBRARY_USECASES = [
  "ACCOUNT_CREATION_CONFIRMATION", "AUTO_PAY_REMINDER", "DELIVERY_CONFIRMATION", "DELIVERY_FAILED",
  "DELIVERY_UPDATE", "FEEDBACK_SURVEY", "FRAUD_ALERT", "LOW_BALANCE_WARNING", "ORDER_ACTION_NEEDED",
  "ORDER_CONFIRMATION", "ORDER_DELAY", "ORDER_OR_TRANSACTION_CANCEL", "ORDER_PICK_UP",
  "PAYMENT_ACTION_REQUIRED", "PAYMENT_CONFIRMATION", "PAYMENT_DUE_REMINDER", "PAYMENT_OVERDUE",
  "PAYMENT_REJECT_FAIL", "PAYMENT_SCHEDULED", "RECEIPT_ATTACHMENT", "RETURN_CONFIRMATION",
  "SHIPMENT_CONFIRMATION", "STATEMENT_ATTACHMENT", "STATEMENT_AVAILABLE", "TRANSACTION_ALERT",
] as const;

export const humanizeEnum = (v: string) =>
  v.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export type LibraryButton = {
  type: string;
  text: string;
  url: string;
  phoneNumber: string;
};

export type LibraryTemplate = {
  /** The library template's exact name - what library_template_name must be. */
  name: string;
  language: string;
  category: string;
  topic: string;
  usecase: string;
  industry: string[];
  header: string;
  body: string;
  bodyParams: string[];
  buttons: LibraryButton[];
};

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function normalizeOne(raw: unknown): LibraryTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = str(r.name);
  const body = str(r.body);
  if (!name || !body) return null;
  const buttons = Array.isArray(r.buttons) ? r.buttons : [];
  return {
    name,
    language: str(r.language) || "en_US",
    category: str(r.category) || "UTILITY",
    topic: str(r.topic),
    usecase: str(r.usecase),
    industry: Array.isArray(r.industry) ? r.industry.map(String) : [],
    header: str(r.header),
    body,
    bodyParams: Array.isArray(r.body_params) ? r.body_params.map(String) : [],
    buttons: buttons.map((b) => {
      const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
      return {
        type: str(o.type).toUpperCase(),
        text: str(o.text),
        url: typeof o.url === "string" ? o.url : str((o.url as Record<string, unknown> | undefined)?.base_url),
        phoneNumber: str(o.phone_number),
      };
    }),
  };
}

/** Accepts a bare array, `{data: [...]}`, `{templates: [...]}` or a single template object. */
export function normalizeLibraryResponse(body: unknown): LibraryTemplate[] {
  const list: unknown[] = Array.isArray(body)
    ? body
    : body && typeof body === "object" && Array.isArray((body as Record<string, unknown>).data)
      ? ((body as Record<string, unknown>).data as unknown[])
      : body && typeof body === "object" && Array.isArray((body as Record<string, unknown>).templates)
        ? ((body as Record<string, unknown>).templates as unknown[])
        : [body];
  return list.map(normalizeOne).filter((t): t is LibraryTemplate => t !== null);
}

const SUPPORTED_BUTTONS = ["URL", "PHONE_NUMBER", "QUICK_REPLY"];

/** What the user must supply before this library template can be created. */
export type LibraryNeeds = {
  supported: boolean;
  /** Plain-English reason when unsupported. */
  reason: string | null;
  /** Indexes of URL buttons that need a website address. */
  urlButtons: number[];
  /** Indexes of phone buttons that need a phone number. */
  phoneButtons: number[];
};

export function libraryNeeds(t: LibraryTemplate): LibraryNeeds {
  if (t.category.toUpperCase() !== "UTILITY") {
    return { supported: false, reason: "Only utility library templates are supported here.", urlButtons: [], phoneButtons: [] };
  }
  const bad = t.buttons.find((b) => !SUPPORTED_BUTTONS.includes(b.type));
  if (bad) {
    return { supported: false, reason: `This template uses a "${humanizeEnum(bad.type)}" button, which isn't supported yet. Use WhatsApp Manager for it.`, urlButtons: [], phoneButtons: [] };
  }
  return {
    supported: true,
    reason: null,
    urlButtons: t.buttons.flatMap((b, i) => (b.type === "URL" ? [i] : [])),
    phoneButtons: t.buttons.flatMap((b, i) => (b.type === "PHONE_NUMBER" ? [i] : [])),
  };
}

export type LibraryInputs = {
  /** base website address per URL button index - may or may not contain {{1}} */
  urls: Record<number, string>;
  phones: Record<number, string>;
};

export type LibraryInputsResult =
  | { ok: true; buttonInputs: Record<string, unknown>[] | undefined }
  | { ok: false; error: string };

/**
 * `library_template_button_inputs` - per the docs' example a URL button input is
 * `{type:"URL", url:{base_url:"https://shop.com/{{1}}", url_suffix_example:"https://shop.com/order_update"}}`.
 * The docs mark this property as REQUIRED for templates that have buttons.
 */
export function buildLibraryButtonInputs(t: LibraryTemplate, inputs: LibraryInputs): LibraryInputsResult {
  if (t.buttons.length === 0) return { ok: true, buttonInputs: undefined };
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < t.buttons.length; i++) {
    const b = t.buttons[i];
    if (b.type === "URL") {
      const raw = (inputs.urls[i] ?? "").trim();
      if (!/^https:\/\/[^\s]+\.[^\s]+/i.test(raw)) {
        return { ok: false, error: `Enter the full website address for the “${b.text || "website"}” button, starting with https://` };
      }
      const base = raw.includes("{{1}}") ? raw : `${raw.replace(/\/+$/, "")}/{{1}}`;
      out.push({ type: "URL", url: { base_url: base, url_suffix_example: base.replace("{{1}}", "order_update") } });
    } else if (b.type === "PHONE_NUMBER") {
      const digits = (inputs.phones[i] ?? "").replace(/[^\d]/g, "");
      if (digits.length < 5 || digits.length > 20) {
        return { ok: false, error: `Enter the phone number for the “${b.text || "call"}” button with its country code.` };
      }
      out.push({ type: "PHONE_NUMBER", phone_number: `+${digits}` });
    } else {
      out.push({ type: b.type });
    }
  }
  return { ok: true, buttonInputs: out };
}

export function buildLibraryCreateBody(args: {
  name: string;
  language: string;
  libraryName: string;
  buttonInputs?: Record<string, unknown>[];
}) {
  return {
    name: args.name,
    category: "UTILITY",
    language: args.language,
    library_template_name: args.libraryName,
    ...(args.buttonInputs ? { library_template_button_inputs: args.buttonInputs } : {}),
  };
}

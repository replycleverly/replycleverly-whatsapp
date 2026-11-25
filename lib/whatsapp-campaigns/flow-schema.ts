/**
 * WhatsApp Flows: the simple "form" a business builds in ReplyCleverly and the Flow JSON it becomes.
 * PURE (no imports): used by the builder screens, the server actions, the webhook handler and the tests.
 *
 * What was read in Meta's documentation (2026-11-25): a Flow is created with
 * POST /{WABA-ID}/flows { name, categories, flow_json (a STRING), publish }; Flow JSON is
 * { version, screens: [ { id, title, terminal, success, layout: { type: "SingleColumnLayout", children } } ] };
 * a terminal screen needs a Footer; a Form holds the inputs and the Footer's
 * on-click-action { name: "complete", payload: { key: "${form.field}" } } hands the answers back.
 * Components used: TextHeading, TextBody, Form, TextInput (input-type text|number|email|phone), TextArea,
 * Dropdown, RadioButtonsGroup, CheckboxGroup (data-source [{ id, title }]), DatePicker, Footer.
 * Meta's own validator has the last word: its errors are shown to the person as they come back.
 */

export type FlowCategory =
  | "SIGN_UP"
  | "SIGN_IN"
  | "APPOINTMENT_BOOKING"
  | "LEAD_GENERATION"
  | "CONTACT_US"
  | "CUSTOMER_SUPPORT"
  | "SURVEY"
  | "OTHER";

export const FLOW_CATEGORIES: { value: FlowCategory; label: string }[] = [
  { value: "LEAD_GENERATION", label: "Lead generation" },
  { value: "SIGN_UP", label: "Sign up" },
  { value: "APPOINTMENT_BOOKING", label: "Appointment booking" },
  { value: "CONTACT_US", label: "Contact us" },
  { value: "CUSTOMER_SUPPORT", label: "Customer support" },
  { value: "SURVEY", label: "Survey" },
  { value: "SIGN_IN", label: "Sign in" },
  { value: "OTHER", label: "Other" },
];

export type FlowFieldType = "text" | "email" | "phone" | "number" | "textarea" | "dropdown" | "radio" | "checkbox" | "date";

export const FLOW_FIELD_TYPES: { value: FlowFieldType; label: string; hint: string; choices: boolean }[] = [
  { value: "text", label: "Short answer", hint: "A name, a city, anything short", choices: false },
  { value: "email", label: "Email", hint: "Checks it looks like an email", choices: false },
  { value: "phone", label: "Phone number", hint: "A phone number", choices: false },
  { value: "number", label: "Number", hint: "Digits only, e.g. group size", choices: false },
  { value: "textarea", label: "Long answer", hint: "A few sentences", choices: false },
  { value: "dropdown", label: "Dropdown", hint: "Pick one from a list", choices: true },
  { value: "radio", label: "Choose one", hint: "Pick one option", choices: true },
  { value: "checkbox", label: "Choose several", hint: "Tick any that apply", choices: true },
  { value: "date", label: "Date", hint: "Pick a date", choices: false },
];

export type FlowField = {
  /** Stable id for the editor (never sent to Meta). */
  id: string;
  type: FlowFieldType;
  label: string;
  required: boolean;
  helper: string;
  /** Options for dropdown / radio / checkbox. */
  options: string[];
};

export type WaFlowForm = {
  /** What the business calls it (shown in ReplyCleverly and in WhatsApp Manager). */
  name: string;
  category: FlowCategory;
  /** The title bar of the form. */
  title: string;
  /** Big heading above the questions (optional). */
  heading: string;
  /** A line or two under the heading (optional). */
  intro: string;
  fields: FlowField[];
  /** Text of the button that sends the answers. */
  submitLabel: string;
};

/** Meta's documented Flow JSON version used here. */
export const FLOW_JSON_VERSION = "5.0";
export const FLOW_SCREEN_ID = "FORM";

export const FLOW_LIMITS = {
  name: 100,
  title: 30,
  heading: 80,
  intro: 600,
  inputLabel: 20,
  choiceLabel: 30,
  helper: 80,
  optionTitle: 30,
  maxOptions: 20,
  maxFields: 12,
  submit: 35,
} as const;

let counter = 0;
export function newFieldId(): string {
  counter += 1;
  return `f${Date.now().toString(36)}${counter}`;
}

export function emptyField(type: FlowFieldType = "text"): FlowField {
  return {
    id: newFieldId(),
    type,
    label: "",
    required: true,
    helper: "",
    options: type === "dropdown" || type === "radio" || type === "checkbox" ? ["", ""] : [],
  };
}

export function emptyFlowForm(): WaFlowForm {
  return {
    name: "",
    category: "LEAD_GENERATION",
    title: "Your details",
    heading: "",
    intro: "",
    fields: [
      { ...emptyField("text"), label: "Full name" },
      { ...emptyField("email"), label: "Email" },
      { ...emptyField("phone"), label: "Phone number", required: false },
    ],
    submitLabel: "Submit",
  };
}

export function isChoiceField(t: FlowFieldType): boolean {
  return t === "dropdown" || t === "radio" || t === "checkbox";
}

/** "Full name" -> "full_name". Letters, digits, underscore; starts with a letter. */
export function slug(text: string, fallback: string): string {
  const s = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!s) return fallback;
  return /^[a-z]/.test(s) ? s : `${fallback}_${s}`;
}

/** Unique, readable answer keys for the fields, in order (the same label twice gets _2, _3 ...). */
export function fieldKeys(fields: FlowField[]): string[] {
  const used = new Set<string>();
  return fields.map((f, i) => {
    const base = slug(f.label, `field_${i + 1}`);
    let key = base;
    let n = 2;
    while (used.has(key)) key = `${base}_${n++}`;
    used.add(key);
    return key;
  });
}

function optionIds(options: string[]): string[] {
  const used = new Set<string>();
  return options.map((o, i) => {
    const base = slug(o, `option_${i + 1}`);
    let id = base;
    let n = 2;
    while (used.has(id)) id = `${base}_${n++}`;
    used.add(id);
    return id;
  });
}

/* ───────────────────────────── validation ───────────────────────────── */

export type FlowFormErrors = Record<string, string>;

export function validateFlowForm(form: WaFlowForm): { errors: FlowFormErrors } {
  const errors: FlowFormErrors = {};
  const L = FLOW_LIMITS;
  if (!form.name.trim()) errors.name = "Give the form a name so you can find it later.";
  else if (form.name.trim().length > L.name) errors.name = `The name can be at most ${L.name} characters.`;
  if (!form.title.trim()) errors.title = "Enter the title shown at the top of the form.";
  else if (form.title.trim().length > L.title) errors.title = `The title can be at most ${L.title} characters.`;
  if (form.heading.length > L.heading) errors.heading = `The heading can be at most ${L.heading} characters.`;
  if (form.intro.length > L.intro) errors.intro = `The introduction can be at most ${L.intro} characters.`;
  if (!form.submitLabel.trim()) errors.submitLabel = "Enter the text of the button that sends the answers, e.g. Submit.";
  else if (form.submitLabel.trim().length > L.submit) errors.submitLabel = `The button text can be at most ${L.submit} characters.`;

  if (form.fields.length === 0) errors.fields = "Add at least one question.";
  else if (form.fields.length > L.maxFields) errors.fields = `A form can have at most ${L.maxFields} questions.`;

  form.fields.forEach((f, i) => {
    const max = isChoiceField(f.type) && f.type !== "dropdown" ? L.choiceLabel : L.inputLabel;
    const label = f.label.trim();
    if (!label) errors[`field.${i}.label`] = "Write the question.";
    else if (label.length > max) errors[`field.${i}.label`] = `At most ${max} characters for this kind of question.`;
    if (f.helper.length > L.helper) errors[`field.${i}.helper`] = `The hint can be at most ${L.helper} characters.`;
    if (isChoiceField(f.type)) {
      const opts = f.options.map((o) => o.trim());
      if (opts.length < 2) errors[`field.${i}.options`] = "Add at least two options.";
      else if (opts.some((o) => !o)) errors[`field.${i}.options`] = "Fill in every option, or remove the empty ones.";
      else if (opts.length > L.maxOptions) errors[`field.${i}.options`] = `At most ${L.maxOptions} options.`;
      else if (opts.some((o) => o.length > L.optionTitle)) errors[`field.${i}.options`] = `Each option can be at most ${L.optionTitle} characters.`;
      else if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) errors[`field.${i}.options`] = "Each option must be different.";
    }
  });
  return { errors };
}

/* ───────────────────────────── Flow JSON ───────────────────────────── */

type Json = Record<string, unknown>;

function buildField(f: FlowField, key: string): Json {
  const label = f.label.trim();
  const helper = f.helper.trim();
  const base: Json = { label, name: key, required: f.required };
  if (helper) base["helper-text"] = helper;
  switch (f.type) {
    case "text":
    case "email":
    case "phone":
    case "number":
      return { type: "TextInput", "input-type": f.type, ...base };
    case "textarea":
      return { type: "TextArea", ...base };
    case "date":
      return { type: "DatePicker", label, name: key, required: f.required, ...(helper ? { "helper-text": helper } : {}) };
    case "dropdown":
    case "radio":
    case "checkbox": {
      const titles = f.options.map((o) => o.trim());
      const ids = optionIds(titles);
      return {
        type: f.type === "dropdown" ? "Dropdown" : f.type === "radio" ? "RadioButtonsGroup" : "CheckboxGroup",
        label,
        name: key,
        required: f.required,
        "data-source": titles.map((title, i) => ({ id: ids[i], title })),
      };
    }
  }
}

/** The Flow JSON object (Meta wants it as a string: JSON.stringify it for the API). */
export function buildFlowJson(form: WaFlowForm): Json {
  const keys = fieldKeys(form.fields);
  const payload: Record<string, string> = {};
  keys.forEach((k) => {
    payload[k] = "${form." + k + "}";
  });
  const formChildren: Json[] = form.fields.map((f, i) => buildField(f, keys[i]));
  formChildren.push({
    type: "Footer",
    label: form.submitLabel.trim(),
    "on-click-action": { name: "complete", payload },
  });

  const children: Json[] = [];
  if (form.heading.trim()) children.push({ type: "TextHeading", text: form.heading.trim() });
  if (form.intro.trim()) children.push({ type: "TextBody", text: form.intro.trim() });
  children.push({ type: "Form", name: "form", children: formChildren });

  return {
    version: FLOW_JSON_VERSION,
    screens: [
      {
        id: FLOW_SCREEN_ID,
        title: form.title.trim(),
        terminal: true,
        success: true,
        data: {},
        layout: { type: "SingleColumnLayout", children },
      },
    ],
  };
}

/* ───────────────────────────── answers coming back ───────────────────────────── */

export type FlowAnswer = { key: string; label: string; value: string };

export type ParsedFlowResponse = {
  /** The token we sent with the message (the campaign recipient's id), if it came back. */
  flowToken: string | null;
  answers: FlowAnswer[];
};

function valueText(v: unknown): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(valueText).filter(Boolean).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/**
 * Turn the `response_json` a customer's submitted form comes back as into readable answers.
 * `form` (when we built the Flow) maps answer keys back to the questions and option ids back to the
 * option text; without it the raw keys are shown. Never throws: bad input gives no answers.
 */
export function parseFlowResponse(responseJson: unknown, form?: WaFlowForm | null): ParsedFlowResponse {
  let obj: Record<string, unknown> = {};
  if (typeof responseJson === "string") {
    try {
      const p = JSON.parse(responseJson);
      if (p && typeof p === "object" && !Array.isArray(p)) obj = p as Record<string, unknown>;
    } catch {
      /* keep empty */
    }
  } else if (responseJson && typeof responseJson === "object" && !Array.isArray(responseJson)) {
    obj = responseJson as Record<string, unknown>;
  }

  const flowToken = typeof obj.flow_token === "string" && obj.flow_token ? obj.flow_token : null;
  const keys = form ? fieldKeys(form.fields) : [];
  const answers: FlowAnswer[] = [];
  const seen = new Set<string>();

  const pushKnown = (key: string) => {
    const idx = keys.indexOf(key);
    const f = idx >= 0 ? form!.fields[idx] : null;
    if (!(key in obj)) return;
    seen.add(key);
    let value = obj[key];
    if (f && isChoiceField(f.type)) {
      const titles = f.options.map((o) => o.trim());
      const ids = optionIds(titles);
      const toTitle = (id: unknown) => {
        const at = ids.indexOf(String(id));
        return at >= 0 ? titles[at] : String(id);
      };
      value = Array.isArray(value) ? value.map(toTitle) : toTitle(value);
    }
    answers.push({ key, label: f ? f.label.trim() : key, value: valueText(value) });
  };

  keys.forEach(pushKnown);
  for (const key of Object.keys(obj)) {
    if (key === "flow_token" || seen.has(key)) continue;
    answers.push({ key, label: key.replace(/_/g, " "), value: valueText(obj[key]) });
  }
  return { flowToken, answers };
}

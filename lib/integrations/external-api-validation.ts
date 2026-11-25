/**
 * Save-time validation for External API connections and operations.
 *
 * Dependency-free so it runs under
 * `node --experimental-strip-types lib/integrations/external-api-validation.test.ts`.
 *
 * The chat worker re-checks everything on every call
 * (workers/rc-widget-websocket/utils/external-api-request.ts): the URL rules,
 * the reserved-header list and the parameter shape here MUST stay in sync with
 * that file. This side exists so a mistake is reported to the person typing it,
 * in their words, instead of surfacing as an AI that quietly never calls the
 * API.
 */

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export const PARAM_LOCATIONS = ["path", "query", "body"] as const;
export const PARAM_TYPES = [
  "string",
  "number",
  "integer",
  "boolean",
  "date",
  "datetime",
  "email",
] as const;
export const PARAM_SOURCES = [
  "customer",
  "contact_name",
  "contact_email",
  "contact_phone",
  "conversation_id",
  "fixed",
] as const;
export const BODY_TYPES = ["none", "json", "form"] as const;

export type HeaderInput = { name: string; value: string };

export type ParameterInput = {
  name: string;
  label: string | null;
  location: (typeof PARAM_LOCATIONS)[number];
  type: (typeof PARAM_TYPES)[number];
  required: boolean;
  description: string | null;
  source: (typeof PARAM_SOURCES)[number];
  value: string | null;
  options: string[];
  pattern: string | null;
};

export type OperationInput = {
  name: string;
  description: string;
  method: HttpMethod;
  path: string;
  interactionType: "read" | "action";
  parameters: ParameterInput[];
  headers: HeaderInput[];
  bodyType: (typeof BODY_TYPES)[number];
  bodyTemplate: string | null;
  responseFields: string[];
  responseInstructions: string | null;
  requiresConfirmation: boolean;
  sendIdempotencyKey: boolean;
  timeoutMs: number;
};

export const MAX_OPERATIONS_PER_CONNECTION = 25;
const MAX_PARAMETERS = 30;
const MAX_HEADERS = 20;
const MAX_RESPONSE_FIELDS = 30;
const MAX_TEMPLATE_CHARS = 20_000;

const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.\-[\]]{0,63}$/;
const PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_.\-[\]]{0,63})\}/g;
const TEMPLATE_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_.\-[\]]{0,63})\s*\}\}/g;
const PATH_CHARS_RE = /^[A-Za-z0-9\-._~!$&'()*+,;=:@%/{}[\]]*$/;
const RESPONSE_FIELD_RE = /^[A-Za-z0-9_$\-.[\]]{1,120}$/;
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

// ─── URL safety (mirror of urlSafetyProblem in the worker) ─────────────────

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".corp",
  ".home.arpa",
  ".localdomain",
];

function isNonPublicIpv4([a, b, c]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/** Why this URL may not be used as an API base URL, or null when it may. */
export function urlSafetyProblem(raw: string | URL): string | null {
  let url: URL;
  try {
    url = typeof raw === "string" ? new URL(raw) : raw;
  } catch {
    return "not a valid URL";
  }
  if (url.protocol !== "https:") return "must use https://";
  if (url.username || url.password) {
    return "must not contain a username or password — use the authentication fields";
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return "has no host";
  if (url.port && url.port !== "443" && Number(url.port) < 1024) {
    return "uses a port that is not allowed";
  }
  if (host.startsWith("[")) {
    const first = host.slice(1).split(":")[0];
    const value = first ? parseInt(first, 16) : 0;
    return value >= 0x2000 && value <= 0x3fff
      ? null
      : "points at a private or reserved address";
  }
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const octets = m.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return "is not a valid host";
    return isNonPublicIpv4(octets)
      ? "points at a private or reserved address"
      : null;
  }
  if (/^[0-9.]+$/.test(host) || /^0x/i.test(host)) return "is not a valid host";
  if (host === "localhost" || !host.includes(".")) {
    return "points at an internal host";
  }
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return "points at an internal host";
  }
  if (url.search || url.hash) {
    return "must not include a query string or #fragment — add query inputs to an operation instead";
  }
  return null;
}

/**
 * Why this URL may not receive outbound customer webhooks, or null when it may.
 * Same public-host-only rules as an API base URL (a webhook is an address OUR
 * servers call), except a query string or #fragment is allowed — receivers
 * commonly embed a routing key there. The queue consumer re-checks on every
 * delivery with its own copy (workers/rc-webhook-consumer/src/url-safety.ts);
 * the two MUST stay in sync.
 */
export function webhookUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return "is not a valid URL";
  }
  url.search = "";
  url.hash = "";
  return urlSafetyProblem(url);
}

/** Sentence for the person who typed the webhook URL, or null when it is fine. */
export function webhookUrlErrorMessage(raw: string): string | null {
  const problem = webhookUrlProblem(raw);
  return problem ? `The webhook URL ${problem}.` : null;
}

// ─── Headers (mirror of headerProblem in the worker) ────────────────────────

const RESERVED_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "host",
  "content-length",
  "content-type",
  "transfer-encoding",
  "connection",
  "upgrade",
  "te",
  "trailer",
  "keep-alive",
  "expect",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
  "cf-connecting-ip",
  "x-rc-api-key",
  "idempotency-key",
]);

export function headerProblem(
  name: string,
  value: string,
  authHeaderName: string | null = null,
): string | null {
  if (!HEADER_NAME_RE.test(name)) return "has an invalid name";
  const lower = name.toLowerCase();
  if (
    RESERVED_HEADER_NAMES.has(lower) ||
    lower.startsWith("proxy-") ||
    lower.startsWith("sec-")
  ) {
    return "is set automatically and can't be added here";
  }
  if (authHeaderName && lower === authHeaderName.toLowerCase()) {
    return "is the authentication header — set it in the connection's authentication";
  }
  if (CONTROL_CHARS_RE.test(value)) return "contains a line break";
  if (value.length > 1000) return "is too long";
  return null;
}

export function validateHeaders(
  headers: HeaderInput[],
  authHeaderName: string | null,
): { ok: true; headers: HeaderInput[] } | { ok: false; error: string } {
  const clean = headers
    .map((h) => ({
      name: (h.name ?? "").trim(),
      value: (h.value ?? "").trim(),
    }))
    .filter((h) => h.name !== "" || h.value !== "");
  if (clean.length > MAX_HEADERS) {
    return { ok: false, error: `Add at most ${MAX_HEADERS} headers.` };
  }
  const seen = new Set<string>();
  for (const h of clean) {
    if (!h.name) return { ok: false, error: "Every header needs a name." };
    const problem = headerProblem(h.name, h.value, authHeaderName);
    if (problem) return { ok: false, error: `Header "${h.name}" ${problem}.` };
    if (seen.has(h.name.toLowerCase())) {
      return { ok: false, error: `Header "${h.name}" is listed twice.` };
    }
    seen.add(h.name.toLowerCase());
  }
  return { ok: true, headers: clean };
}

// ─── Connection ─────────────────────────────────────────────────────────────

export function validateBaseUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "Enter the API base URL." };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "Enter a valid API base URL, e.g. https://api.example.com.",
    };
  }
  const problem = urlSafetyProblem(url);
  if (problem) return { ok: false, error: `The base URL ${problem}.` };
  return { ok: true, url: url.toString().replace(/\/+$/, "") };
}

// ─── Operation ──────────────────────────────────────────────────────────────

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const nullable = (v: unknown): string | null => str(v) || null;

function valueProblem(
  type: ParameterInput["type"],
  value: string,
): string | null {
  switch (type) {
    case "number":
      return Number.isFinite(Number(value)) ? null : "must be a number";
    case "integer":
      return Number.isInteger(Number(value)) ? null : "must be a whole number";
    case "boolean":
      return ["true", "false", "yes", "no"].includes(value.toLowerCase())
        ? null
        : "must be true or false";
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? null : "must be YYYY-MM-DD";
    case "datetime":
      return Number.isNaN(Date.parse(value)) ? "must be a date and time" : null;
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
        ? null
        : "must be an email address";
    default:
      return null;
  }
}

function pathProblem(path: string): string | null {
  if (!path.startsWith("/")) return "must start with /";
  if (path.length > 500) return "is too long";
  if (path.includes("?") || path.includes("#")) {
    return "must not include a query string — add query inputs instead";
  }
  if (path.includes("//")) return "must not contain //";
  if (!PATH_CHARS_RE.test(path))
    return "contains characters that are not allowed";
  if (path.split("/").some((seg) => seg === "." || seg === "..")) {
    return "must not contain . or .. segments";
  }
  const stripped = path.replace(PLACEHOLDER_RE, "");
  if (stripped.includes("{") || stripped.includes("}")) {
    return "has a malformed {placeholder}";
  }
  return null;
}

/** `{orderId}` names in a path template, in order. */
export function pathPlaceholders(path: string): string[] {
  return [...new Set([...path.matchAll(PLACEHOLDER_RE)].map((m) => m[1]))];
}

/** `{{name}}` names in a body template. */
export function templatePlaceholders(template: string): string[] {
  return [...new Set([...template.matchAll(TEMPLATE_RE)].map((m) => m[1]))];
}

export type OperationValidation =
  { ok: true; operation: OperationInput } | { ok: false; error: string };

/**
 * Validate and normalise an operation as typed in the dashboard. Rules the
 * worker enforces at call time are enforced here too, with a message that
 * tells the person what to change.
 */
export function validateOperation(
  raw: OperationInput,
  options: { authHeaderName?: string | null } = {},
): OperationValidation {
  const fail = (error: string): OperationValidation => ({ ok: false, error });

  const name = str(raw.name);
  if (!name) return fail("Give the operation a name.");
  if (name.length > 80) return fail("Keep the name under 80 characters.");

  const description = str(raw.description);
  if (description.length < 15) {
    return fail(
      "Describe what this operation does and when the AI should use it (at least a sentence).",
    );
  }
  if (description.length > 2000) {
    return fail("Keep the description under 2,000 characters.");
  }

  if (!HTTP_METHODS.includes(raw.method)) return fail("Choose an HTTP method.");
  const method = raw.method;
  const interactionType = raw.interactionType === "action" ? "action" : "read";

  const path = str(raw.path);
  const pathIssue = pathProblem(path);
  if (pathIssue) return fail(`The path ${pathIssue}.`);

  const bodyType = BODY_TYPES.includes(raw.bodyType) ? raw.bodyType : "none";
  if (method === "GET" && bodyType !== "none") {
    return fail("GET requests can't have a body. Use query inputs instead.");
  }

  // ── Inputs
  if (!Array.isArray(raw.parameters)) return fail("Inputs are malformed.");
  if (raw.parameters.length > MAX_PARAMETERS) {
    return fail(`Add at most ${MAX_PARAMETERS} inputs.`);
  }
  const parameters: ParameterInput[] = [];
  const names = new Set<string>();
  for (const p of raw.parameters) {
    const pname = str(p?.name);
    if (!pname) return fail("Every input needs a name.");
    if (!PARAM_NAME_RE.test(pname)) {
      return fail(
        `Input "${pname}" has an invalid name — use letters, numbers, _ . - (start with a letter).`,
      );
    }
    if (names.has(pname)) return fail(`Input "${pname}" is listed twice.`);
    names.add(pname);
    const location = PARAM_LOCATIONS.includes(p.location) ? p.location : null;
    if (!location) return fail(`Choose where input "${pname}" goes.`);
    const type = PARAM_TYPES.includes(p.type) ? p.type : null;
    if (!type) return fail(`Choose a type for input "${pname}".`);
    const source = PARAM_SOURCES.includes(p.source) ? p.source : null;
    if (!source)
      return fail(`Choose where the value of "${pname}" comes from.`);
    if (location === "body" && bodyType === "none") {
      return fail(
        `Input "${pname}" goes in the request body — choose a JSON or form body (POST, PUT, PATCH or DELETE).`,
      );
    }
    const label = nullable(p.label);
    if (label && label.length > 80)
      return fail(`The label of "${pname}" is too long.`);
    const pdesc = nullable(p.description);
    if (pdesc && pdesc.length > 300) {
      return fail(
        `The description of "${pname}" is too long (300 characters max).`,
      );
    }
    const value = nullable(p.value);
    if (value && (value.length > 500 || CONTROL_CHARS_RE.test(value))) {
      return fail(
        `The value of "${pname}" is too long or contains line breaks.`,
      );
    }
    if (source === "fixed" && !value) {
      return fail(`Input "${pname}" is fixed — enter its value.`);
    }
    if (value) {
      const issue = valueProblem(type, value);
      if (issue) return fail(`The value of "${pname}" ${issue}.`);
    }
    const opts = Array.isArray(p.options)
      ? [...new Set(p.options.map((o) => str(o)).filter(Boolean))]
      : [];
    if (opts.length > 50)
      return fail(`Input "${pname}" has too many options (50 max).`);
    if (opts.some((o) => o.length > 100)) {
      return fail(`An option of "${pname}" is too long.`);
    }
    for (const o of opts) {
      const issue = valueProblem(type, o);
      if (issue) return fail(`Option "${o}" of "${pname}" ${issue}.`);
    }
    const pattern = nullable(p.pattern);
    if (pattern) {
      if (pattern.length > 200)
        return fail(`The format rule of "${pname}" is too long.`);
      try {
        new RegExp(`^(?:${pattern})$`, "u");
      } catch {
        return fail(
          `The format rule of "${pname}" is not a valid regular expression.`,
        );
      }
    }
    parameters.push({
      name: pname,
      label,
      location,
      type,
      // A URL cannot be built without its path segments.
      required: location === "path" ? true : p.required === true,
      description: pdesc,
      source,
      value,
      options: opts,
      pattern,
    });
  }

  const placeholders = pathPlaceholders(path);
  for (const ph of placeholders) {
    const p = parameters.find((x) => x.name === ph);
    if (!p) return fail(`The path uses {${ph}} — add an input named "${ph}".`);
    if (p.location !== "path") {
      return fail(
        `Input "${ph}" is used in the path — set it to go in the path.`,
      );
    }
  }
  for (const p of parameters) {
    if (p.location === "path" && !placeholders.includes(p.name)) {
      return fail(
        `Input "${p.name}" goes in the path — add {${p.name}} to the path.`,
      );
    }
  }

  // ── Body template
  let bodyTemplate = bodyType === "none" ? null : nullable(raw.bodyTemplate);
  if (bodyTemplate) {
    if (bodyTemplate.length > MAX_TEMPLATE_CHARS) {
      return fail("The body template is too long.");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyTemplate);
    } catch {
      return fail(
        'The body template is not valid JSON. Put placeholders inside quotes, e.g. "guests": "{{guests}}".',
      );
    }
    if (
      bodyType === "form" &&
      (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    ) {
      return fail("A form body template must be a JSON object of field names.");
    }
    for (const ph of templatePlaceholders(bodyTemplate)) {
      const p = parameters.find((x) => x.name === ph);
      if (!p)
        return fail(`The body uses {{${ph}}} — add an input named "${ph}".`);
      if (p.location !== "body") {
        return fail(
          `Input "${ph}" is used in the body — set it to go in the body.`,
        );
      }
    }
    bodyTemplate = JSON.stringify(parsed, null, 2);
  }

  // ── Headers, response, behaviour
  const headers = validateHeaders(
    Array.isArray(raw.headers) ? raw.headers : [],
    options.authHeaderName ?? null,
  );
  if (!headers.ok) return fail(headers.error);

  const responseFields = (
    Array.isArray(raw.responseFields) ? raw.responseFields : []
  )
    .map((f) => str(f))
    .filter(Boolean);
  if (responseFields.length > MAX_RESPONSE_FIELDS) {
    return fail(`Keep at most ${MAX_RESPONSE_FIELDS} response fields.`);
  }
  const badField = responseFields.find((f) => !RESPONSE_FIELD_RE.test(f));
  if (badField) {
    return fail(
      `Response field "${badField}" is not a valid path (e.g. order.status or items[].name).`,
    );
  }

  const responseInstructions = nullable(raw.responseInstructions);
  if (responseInstructions && responseInstructions.length > 1000) {
    return fail("Keep the response instructions under 1,000 characters.");
  }

  const timeoutMs = Math.round(Number(raw.timeoutMs) || 10_000);
  if (timeoutMs < 1000 || timeoutMs > 20_000) {
    return fail("The timeout must be between 1 and 20 seconds.");
  }

  return {
    ok: true,
    operation: {
      name,
      description,
      method,
      path,
      interactionType,
      parameters,
      headers: headers.headers,
      bodyType,
      bodyTemplate,
      responseFields: [...new Set(responseFields)],
      responseInstructions,
      // Reads never need a confirmation; actions default to it.
      requiresConfirmation:
        interactionType === "action"
          ? raw.requiresConfirmation !== false
          : false,
      sendIdempotencyKey: raw.sendIdempotencyKey !== false,
      timeoutMs,
    },
  };
}

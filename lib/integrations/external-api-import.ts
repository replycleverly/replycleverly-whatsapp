/**
 * Turn what a business already has — a cURL command or an OpenAPI document —
 * into External API operations, so nobody retypes an endpoint, its inputs and
 * their types by hand.
 *
 * Pure and dependency-free (it runs under
 * `node --experimental-strip-types lib/integrations/external-api-import.test.ts`).
 * Nothing here is trusted: every result still goes through `validateOperation`
 * on save, exactly like a hand-typed operation, and nothing is fetched — the
 * text is pasted, because the dashboard server never requests a tenant-chosen
 * URL (see CLAUDE.md, "External API connections").
 *
 * What it will NOT carry over, on purpose: credentials. A header that looks
 * like one is dropped and reported; authentication belongs on the connection.
 */

import type {
  HeaderInput,
  HttpMethod,
  OperationInput,
  ParameterInput,
} from "./external-api-validation";

export type ImportedOperation = OperationInput & {
  /** Things the person should look at, in plain words. */
  notes: string[];
};

export type ImportResult<T> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** Headers that are plumbing, not configuration worth keeping. */
const IGNORED_HEADERS = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "cache-control",
  "connection",
  "content-length",
  "content-type",
  "host",
  "origin",
  "pragma",
  "referer",
  "user-agent",
]);
const CREDENTIAL_HEADER_RE = /auth|key|token|secret|cookie|session|signature|password/i;

const MAX_IMPORTED_OPERATIONS = 100;
const MAX_BODY_DEPTH = 3;

// ─── Shared helpers ─────────────────────────────────────────────────────────

const ID_SEGMENT_RE =
  /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i;

function titleCase(words: string): string {
  const spaced = words
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : "";
}

function singular(word: string): string {
  if (/ies$/i.test(word)) return word.replace(/ies$/i, "y");
  if (/(s|x|z|ch|sh)es$/i.test(word)) return word.replace(/es$/i, "");
  if (/s$/i.test(word) && !/ss$/i.test(word)) return word.replace(/s$/i, "");
  return word;
}

const VERBS: Record<HttpMethod, string> = {
  GET: "Get",
  POST: "Create",
  PUT: "Update",
  PATCH: "Update",
  DELETE: "Delete",
};

/** "Get order", "Create booking" — a starting name from the method and path. */
function nameFromPath(method: HttpMethod, path: string): string {
  const segments = path
    .split("/")
    .filter((s) => s && !s.startsWith("{") && !ID_SEGMENT_RE.test(s));
  const last = segments[segments.length - 1] ?? "record";
  const endsInId = /\}\/?$/.test(path) || ID_SEGMENT_RE.test(path.split("/").pop() ?? "");
  const noun = titleCase(endsInId || method !== "GET" ? singular(last) : last).toLowerCase();
  return `${VERBS[method]} ${noun}`;
}

function guessType(value: string | number | boolean): ParameterInput["type"] {
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  if (/^-?\d+$/.test(value)) return "integer";
  if (/^-?\d*\.\d+$/.test(value)) return "number";
  if (/^(true|false)$/i.test(value)) return "boolean";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return "date";
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return "datetime";
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return "email";
  return "string";
}

function param(
  patch: Partial<ParameterInput> & Pick<ParameterInput, "name" | "location">,
): ParameterInput {
  return {
    label: null,
    type: "string",
    required: false,
    description: null,
    source: "customer",
    value: null,
    options: [],
    pattern: null,
    ...patch,
  };
}

function baseOperation(
  method: HttpMethod,
  path: string,
): Omit<ImportedOperation, "parameters" | "notes"> {
  return {
    name: nameFromPath(method, path),
    description: "",
    method,
    path,
    interactionType: method === "GET" ? "read" : "action",
    headers: [],
    bodyType: "none",
    bodyTemplate: null,
    responseFields: [],
    responseInstructions: null,
    requiresConfirmation: true,
    sendIdempotencyKey: true,
    timeoutMs: 10_000,
  };
}

/** Where a URL sits under the connection's base URL, or why it does not. */
function pathUnderBase(url: URL, baseUrl: string): ImportResult<{ path: string }> {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return { ok: false, error: "The connection's base URL is not valid." };
  }
  if (url.origin !== base.origin) {
    return {
      ok: false,
      error: `That URL is on ${url.origin}, but this connection calls ${base.origin}. Use a connection for that API, or change the URL.`,
    };
  }
  const basePath = base.pathname.replace(/\/+$/, "");
  if (basePath && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) {
    return {
      ok: false,
      error: `That URL is not under this connection's base path (${basePath}).`,
    };
  }
  return { ok: true, path: url.pathname.slice(basePath.length) || "/" };
}

/** Swap id-looking path segments for `{id}` inputs. */
function templatePath(path: string, notes: string[]): { path: string; params: ParameterInput[] } {
  const params: ParameterInput[] = [];
  const used = new Set<string>();
  const out = path
    .split("/")
    .map((segment) => {
      if (!ID_SEGMENT_RE.test(segment)) return segment;
      let name = "id";
      for (let n = 2; used.has(name); n += 1) name = `id${n}`;
      used.add(name);
      params.push(
        param({
          name,
          location: "path",
          required: true,
          type: /^\d+$/.test(segment) ? "integer" : "string",
          description: `Example: ${segment}`,
        }),
      );
      return `{${name}}`;
    })
    .join("/");
  if (params.length > 0) {
    notes.push(
      `Turned the id in the path into ${params.map((p) => `{${p.name}}`).join(", ")} — rename ${params.length === 1 ? "it" : "them"} if you like.`,
    );
  }
  return { path: out, params };
}

// ─── cURL ───────────────────────────────────────────────────────────────────

/** Split a shell command line into words (quotes, escapes, line continuations). */
export function shellWords(input: string): string[] {
  const text = input.replace(/\\\r?\n/g, " ");
  const words: string[] = [];
  let current = "";
  let started = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"') {
      started = true;
      const quote = ch;
      i += 1;
      while (i < text.length && text[i] !== quote) {
        if (quote === '"' && text[i] === "\\" && i + 1 < text.length) i += 1;
        current += text[i];
        i += 1;
      }
      i += 1;
    } else if (ch === "$" && text[i + 1] === "'") {
      started = true;
      i += 2;
      while (i < text.length && text[i] !== "'") {
        if (text[i] === "\\" && i + 1 < text.length) {
          i += 1;
          current += text[i] === "n" ? "\n" : text[i] === "t" ? "\t" : text[i];
        } else {
          current += text[i];
        }
        i += 1;
      }
      i += 1;
    } else if (ch === "\\" && i + 1 < text.length) {
      started = true;
      current += text[i + 1];
      i += 2;
    } else if (/\s/.test(ch)) {
      if (started) words.push(current);
      current = "";
      started = false;
      i += 1;
    } else {
      started = true;
      current += ch;
      i += 1;
    }
  }
  if (started) words.push(current);
  return words;
}

/** `a.b.c` leaves of a JSON object as inputs; arrays and nulls are reported, not guessed. */
function bodyInputs(
  value: unknown,
  prefix: string,
  depth: number,
  skipped: string[],
  describe: (leaf: string | number | boolean) => string | null,
): ParameterInput[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [];
  const out: ParameterInput[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (!/^[A-Za-z_][A-Za-z0-9_.\-[\]]{0,63}$/.test(name)) {
      skipped.push(name);
    } else if (child !== null && typeof child === "object" && !Array.isArray(child)) {
      if (depth + 1 >= MAX_BODY_DEPTH) skipped.push(name);
      else out.push(...bodyInputs(child, name, depth + 1, skipped, describe));
    } else if (child === null || Array.isArray(child)) {
      skipped.push(name);
    } else {
      const leaf = child as string | number | boolean;
      out.push(
        param({ name, location: "body", type: guessType(leaf), description: describe(leaf) }),
      );
    }
  }
  return out;
}

/**
 * A pasted `curl …` command as one operation. `baseUrl` is the connection's, so
 * the path comes out relative to it.
 */
export function parseCurl(
  command: string,
  baseUrl: string,
): ImportResult<{ operation: ImportedOperation }> {
  const words = shellWords(command.trim());
  if (words.length === 0) return { ok: false, error: "Paste a curl command." };
  if (words[0] === "curl") words.shift();

  let method: string | null = null;
  let url: string | null = null;
  const headers: { name: string; value: string }[] = [];
  const data: string[] = [];
  let sawForm = false;
  let useGetForData = false;
  let jsonFlag = false;

  const takesValue = new Set([
    "-X", "--request", "-H", "--header", "-d", "--data", "--data-raw", "--data-binary",
    "--data-ascii", "--data-urlencode", "--json", "-u", "--user", "--url", "-F", "--form",
    "-A", "--user-agent", "-e", "--referer", "-b", "--cookie", "-m", "--max-time",
    "--connect-timeout", "-o", "--output", "-x", "--proxy", "--retry", "--cacert", "--cert", "--key",
  ]);

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const eq = word.startsWith("--") ? word.indexOf("=") : -1;
    const flag = eq > 0 ? word.slice(0, eq) : word;
    const inline = eq > 0 ? word.slice(eq + 1) : null;
    const value = (): string => (inline !== null ? inline : (words[(i += 1)] ?? ""));

    if (flag === "-X" || flag === "--request") method = value().toUpperCase();
    else if (flag === "-H" || flag === "--header") {
      const raw = value();
      const colon = raw.indexOf(":");
      if (colon > 0) headers.push({ name: raw.slice(0, colon).trim(), value: raw.slice(colon + 1).trim() });
    } else if (
      flag === "-d" || flag === "--data" || flag === "--data-raw" ||
      flag === "--data-binary" || flag === "--data-ascii" || flag === "--data-urlencode"
    ) data.push(value());
    else if (flag === "--json") {
      jsonFlag = true;
      data.push(value());
    } else if (flag === "-F" || flag === "--form") {
      sawForm = true;
      value();
    } else if (flag === "--url") url = value();
    else if (flag === "-G" || flag === "--get") useGetForData = true;
    else if (flag === "-I" || flag === "--head") method = "HEAD";
    else if (takesValue.has(flag)) value();
    else if (!word.startsWith("-") && !url && /^https?:\/\//i.test(word)) url = word;
  }

  if (sawForm) {
    return {
      ok: false,
      error: "File and multipart uploads (-F) aren't supported. Use a JSON or form body, or add the operation by hand.",
    };
  }
  if (!url) return { ok: false, error: "No URL found in that command." };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: "The URL in that command is not valid." };
  }

  const resolvedMethod = (method ?? (data.length > 0 && !useGetForData ? "POST" : "GET")) as string;
  if (!(METHODS as readonly string[]).includes(resolvedMethod)) {
    return { ok: false, error: `${resolvedMethod} requests aren't supported — use GET, POST, PUT, PATCH or DELETE.` };
  }
  const httpMethod = resolvedMethod as HttpMethod;

  const under = pathUnderBase(parsed, baseUrl);
  if (!under.ok) return under;

  const notes: string[] = [];
  const templated = templatePath(under.path, notes);
  const operation: ImportedOperation = {
    ...baseOperation(httpMethod, templated.path),
    parameters: [...templated.params],
    notes,
  };
  // Name from the original path, so `/orders/123` reads "Get order", not "Get id".
  operation.name = nameFromPath(httpMethod, under.path);

  // Query string → inputs.
  const queryPairs = [...parsed.searchParams.entries()];
  if (useGetForData) {
    for (const chunk of data) {
      for (const [k, v] of new URLSearchParams(chunk).entries()) queryPairs.push([k, v]);
    }
    data.length = 0;
  }
  for (const [name, value] of queryPairs) {
    if (!/^[A-Za-z_][A-Za-z0-9_.\-[\]]{0,63}$/.test(name)) {
      notes.push(`Skipped the query value "${name}": its name can't be used as an input.`);
      continue;
    }
    if (operation.parameters.some((p) => p.name === name)) continue;
    operation.parameters.push(
      param({ name, location: "query", type: guessType(value), description: value ? `Example: ${value}` : null }),
    );
  }

  // Body → inputs (the body is sent as JSON or a form from the inputs; no template needed).
  if (data.length > 0) {
    if (httpMethod === "GET") {
      return { ok: false, error: "A GET request can't have a body. Remove -d, or change the method." };
    }
    const contentType = headers.find((h) => h.name.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
    const raw = data.join(data.length > 1 && !jsonFlag ? "&" : "");
    const skipped: string[] = [];
    const describe = (leaf: string | number | boolean) => `Example: ${String(leaf).slice(0, 80)}`;
    let parsedBody: unknown;
    let isJson = jsonFlag || contentType.includes("json");
    if (!isJson && !contentType.includes("x-www-form-urlencoded")) {
      try {
        parsedBody = JSON.parse(raw);
        isJson = true;
      } catch {
        /* fall through to a form body */
      }
    } else if (isJson) {
      try {
        parsedBody = JSON.parse(raw);
      } catch {
        return { ok: false, error: "The JSON body in that command is not valid JSON." };
      }
    }
    if (isJson) {
      if (parsedBody === null || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
        return { ok: false, error: "Only a JSON object body is supported." };
      }
      operation.bodyType = "json";
      operation.parameters.push(...bodyInputs(parsedBody, "", 0, skipped, describe));
    } else {
      operation.bodyType = "form";
      for (const [name, value] of new URLSearchParams(raw).entries()) {
        if (!/^[A-Za-z_][A-Za-z0-9_.\-[\]]{0,63}$/.test(name)) {
          skipped.push(name);
          continue;
        }
        operation.parameters.push(
          param({ name, location: "body", type: guessType(value), description: value ? `Example: ${value}` : null }),
        );
      }
    }
    if (skipped.length > 0) {
      notes.push(`Left out ${skipped.map((s) => `"${s}"`).join(", ")}: lists, nulls and deeply nested values can't be inputs yet.`);
    }
    notes.push("Every value in the example became an input the AI fills in. Mark any that should always be the same as a fixed value.");
  }

  // Headers: keep harmless ones, never carry a credential over.
  const dropped: string[] = [];
  for (const h of headers) {
    const lower = h.name.toLowerCase();
    if (IGNORED_HEADERS.has(lower)) continue;
    if (CREDENTIAL_HEADER_RE.test(lower)) dropped.push(h.name);
    else (operation.headers as HeaderInput[]).push({ name: h.name, value: h.value });
  }
  if (dropped.length > 0) {
    notes.push(`Left out ${dropped.join(", ")}: credentials are set on the connection, not on an operation.`);
  }
  if (httpMethod !== "GET") {
    notes.push("Marked as an action that asks the customer to confirm. If it only looks something up, change it to a lookup.");
  }
  notes.push("Add a description: when should the AI use this?");
  return { ok: true, operation };
}

// ─── OpenAPI ────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function resolveRef(root: Json, node: unknown, depth = 0): unknown {
  if (!isObject(node) || typeof node.$ref !== "string" || depth > 10) return node;
  const ref = node.$ref;
  if (!ref.startsWith("#/")) return {};
  let target: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    if (!isObject(target)) return {};
    target = target[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return resolveRef(root, target, depth + 1);
}

/** An object schema with `allOf` parts merged one level. */
function flattenSchema(root: Json, schema: unknown): Json {
  const resolved = resolveRef(root, schema);
  if (!isObject(resolved)) return {};
  if (!Array.isArray(resolved.allOf)) return resolved;
  const merged: Json = { ...resolved };
  const properties: Json = isObject(resolved.properties) ? { ...resolved.properties } : {};
  const required: string[] = Array.isArray(resolved.required) ? [...(resolved.required as string[])] : [];
  for (const part of resolved.allOf) {
    const p = flattenSchema(root, part);
    if (isObject(p.properties)) Object.assign(properties, p.properties);
    if (Array.isArray(p.required)) required.push(...(p.required as string[]));
  }
  merged.properties = properties;
  merged.required = required;
  return merged;
}

function typeFromSchema(schema: Json): ParameterInput["type"] {
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (type === "integer") return "integer";
  if (type === "number") return "number";
  if (type === "boolean") return "boolean";
  if (schema.format === "date") return "date";
  if (schema.format === "date-time") return "datetime";
  if (schema.format === "email") return "email";
  return "string";
}

function paramFromSchema(
  name: string,
  location: ParameterInput["location"],
  schema: Json,
  required: boolean,
  description: unknown,
): ParameterInput {
  const options =
    Array.isArray(schema.enum) && schema.enum.every((v) => typeof v === "string" || typeof v === "number")
      ? schema.enum.map(String).slice(0, 50)
      : [];
  const text = typeof description === "string" && description.trim() ? description : typeof schema.description === "string" ? schema.description : "";
  return param({
    name,
    location,
    type: options.length > 0 ? "string" : typeFromSchema(schema),
    required: location === "path" ? true : required,
    description: text.trim().slice(0, 300) || null,
    options,
  });
}

function schemaInputs(
  root: Json,
  schema: Json,
  prefix: string,
  depth: number,
  skipped: string[],
): ParameterInput[] {
  const flat = flattenSchema(root, schema);
  const properties = isObject(flat.properties) ? flat.properties : {};
  const required = new Set(Array.isArray(flat.required) ? (flat.required as string[]) : []);
  const out: ParameterInput[] = [];
  for (const [key, raw] of Object.entries(properties)) {
    const child = flattenSchema(root, raw);
    const name = prefix ? `${prefix}.${key}` : key;
    if (!/^[A-Za-z_][A-Za-z0-9_.\-[\]]{0,63}$/.test(name) || child.type === "array") {
      skipped.push(name);
    } else if (child.type === "object" || isObject(child.properties)) {
      if (depth + 1 >= MAX_BODY_DEPTH) skipped.push(name);
      else out.push(...schemaInputs(root, child, name, depth + 1, skipped).map((p) => ({ ...p, required: p.required && required.has(key) })));
    } else {
      out.push(paramFromSchema(name, "body", child, required.has(key), null));
    }
  }
  return out;
}

/** An OpenAPI 3 document (pasted JSON) as one operation per endpoint. */
export function parseOpenApi(
  text: string,
  baseUrl: string,
): ImportResult<{ title: string; operations: ImportedOperation[]; skipped: string[] }> {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "That isn't JSON. Paste the OpenAPI document as JSON (YAML isn't supported yet — most API docs have a JSON download).",
    };
  }
  if (!isObject(root)) return { ok: false, error: "That doesn't look like an OpenAPI document." };
  if (typeof root.swagger === "string") {
    return { ok: false, error: "This is a Swagger 2 document. Convert it to OpenAPI 3 (editor.swagger.io can do it) and paste that." };
  }
  if (typeof root.openapi !== "string" || !root.openapi.startsWith("3")) {
    return { ok: false, error: "That doesn't look like an OpenAPI 3 document (no \"openapi\" version)." };
  }
  if (!isObject(root.paths)) return { ok: false, error: "The document has no paths." };

  let basePath = "";
  try {
    basePath = new URL(baseUrl).pathname.replace(/\/+$/, "");
  } catch {
    /* validated elsewhere */
  }
  // Paths in the document are relative to its server URL; the connection's base
  // URL already covers that prefix when it ends with it.
  let serverPath = "";
  const servers = Array.isArray(root.servers) ? root.servers : [];
  const first = isObject(servers[0]) && typeof servers[0].url === "string" ? servers[0].url : "";
  if (first && !first.includes("{")) {
    try {
      serverPath = new URL(first, "https://placeholder.invalid").pathname.replace(/\/+$/, "");
    } catch {
      /* ignore */
    }
  }
  const prefix = serverPath && !basePath.endsWith(serverPath) ? serverPath : "";

  const title = isObject(root.info) && typeof root.info.title === "string" ? root.info.title : "";
  const operations: ImportedOperation[] = [];
  const skipped: string[] = [];
  const names = new Set<string>();

  for (const [rawPath, pathItemRaw] of Object.entries(root.paths)) {
    const pathItem = resolveRef(root, pathItemRaw);
    if (!isObject(pathItem)) continue;
    for (const m of METHODS) {
      const op = pathItem[m.toLowerCase()];
      if (!isObject(op)) continue;
      const label = `${m} ${rawPath}`;
      if (operations.length >= MAX_IMPORTED_OPERATIONS) {
        skipped.push(`${label}: only the first ${MAX_IMPORTED_OPERATIONS} endpoints are read.`);
        continue;
      }
      if (op.deprecated === true) {
        skipped.push(`${label}: marked deprecated.`);
        continue;
      }
      const path = `${prefix}${rawPath}`;
      const notes: string[] = [];
      const summary = typeof op.summary === "string" ? op.summary.trim() : "";
      const detail = typeof op.description === "string" ? op.description.trim() : "";
      const operationId = typeof op.operationId === "string" ? op.operationId : "";
      let name = summary || titleCase(operationId) || nameFromPath(m, rawPath);
      name = name.slice(0, 80);
      if (names.has(name.toLowerCase())) name = `${name} (${m})`.slice(0, 80);
      names.add(name.toLowerCase());

      let description = [summary, detail].filter(Boolean).join(". ").replace(/\s+/g, " ").slice(0, 1500);
      if (description.length < 15) {
        description = `${name}. Calls ${m} ${rawPath}.`;
        notes.push("The document has no description for this endpoint. Say when the AI should use it.");
      } else if (!detail) {
        notes.push("Only a short summary was available. Say when the AI should use it.");
      }

      const parameters: ParameterInput[] = [];
      const all = [
        ...(Array.isArray(pathItem.parameters) ? pathItem.parameters : []),
        ...(Array.isArray(op.parameters) ? op.parameters : []),
      ];
      for (const raw of all) {
        const p = resolveRef(root, raw);
        if (!isObject(p) || typeof p.name !== "string") continue;
        if (p.in !== "path" && p.in !== "query") continue; // header / cookie: not customer details
        if (!/^[A-Za-z_][A-Za-z0-9_.\-[\]]{0,63}$/.test(p.name)) continue;
        const schema = flattenSchema(root, p.schema);
        const next = paramFromSchema(p.name, p.in, schema, p.required === true, p.description);
        const at = parameters.findIndex((x) => x.name === next.name);
        if (at >= 0) parameters[at] = next;
        else parameters.push(next);
      }
      // A `{placeholder}` the document forgot to declare still needs an input.
      for (const [, ph] of rawPath.matchAll(/\{([A-Za-z_][A-Za-z0-9_.\-[\]]{0,63})\}/g)) {
        if (!parameters.some((p) => p.name === ph)) {
          parameters.push(param({ name: ph, location: "path", required: true }));
        }
      }

      let bodyType: ImportedOperation["bodyType"] = "none";
      const body = resolveRef(root, op.requestBody);
      if (m !== "GET" && isObject(body) && isObject(body.content)) {
        const content = body.content;
        const json = isObject(content["application/json"]) ? content["application/json"] : null;
        const form = isObject(content["application/x-www-form-urlencoded"]) ? content["application/x-www-form-urlencoded"] : null;
        const chosen = json ?? form;
        if (chosen) {
          bodyType = json ? "json" : "form";
          const left: string[] = [];
          for (const p of schemaInputs(root, flattenSchema(root, chosen.schema), "", 0, left)) {
            if (!parameters.some((x) => x.name === p.name)) parameters.push(p);
          }
          if (left.length > 0) {
            notes.push(`Left out ${left.map((s) => `"${s}"`).join(", ")}: lists and deeply nested values can't be inputs yet.`);
          }
        } else {
          notes.push("The request body isn't JSON or a form, so it was left out.");
        }
      }

      if (parameters.length > 30) {
        skipped.push(`${label}: more than 30 inputs.`);
        names.delete(name.toLowerCase());
        continue;
      }
      if (m !== "GET") {
        notes.push("Marked as an action that asks the customer to confirm. If it only looks something up, change it to a lookup.");
      }
      operations.push({
        ...baseOperation(m, path),
        name,
        description,
        parameters,
        bodyType,
        notes,
      });
    }
  }
  if (operations.length === 0) return { ok: false, error: "No usable endpoints were found in that document." };
  return { ok: true, title, operations, skipped };
}

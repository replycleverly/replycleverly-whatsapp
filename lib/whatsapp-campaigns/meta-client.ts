import "server-only";

import { normalizeLibraryResponse, type LibraryTemplate } from "./library";
import { classifySendError, describeTemplateError } from "./send-errors";

/**
 * Minimal WhatsApp Cloud API client for templates and template sends.
 *
 * Every call takes the tenant's own access token (read server-side from Vault by
 * ./connection.ts) and the tenant's own WABA / phone-number id. Nothing here is
 * ever reachable from the browser, and no function logs a token or a message body.
 *
 * Endpoints (Meta docs, read 2026-11-24):
 *   POST   /{waba-id}/message_templates             create
 *   GET    /{waba-id}/message_templates             list
 *   POST   /{template-id}                           edit (components, category)
 *   DELETE /{waba-id}/message_templates?name=&hsm_id=
 *   POST   /{phone-number-id}/messages              send (type: template)
 *   POST   /{app-id}/uploads  + POST /upload:{id}   Resumable Upload -> header_handle
 *   GET    /{phone-number-id}?fields=whatsapp_business_manager_messaging_limit
 * The Graph version is the repo's own (META_GRAPH_VERSION, default v21.0).
 */

/**
 * Local testing only: META_GRAPH_BASE_URL points the client at a pretend Meta running on this
 * machine. It is honoured ONLY for http://localhost or http://127.0.0.1, so a stray value in a
 * real environment can never send a customer's token to another host.
 */
function resolveGraphBase(): string {
  const raw = (process.env.META_GRAPH_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(raw)) return raw;
  return "https://graph.facebook.com";
}
const GRAPH = resolveGraphBase();
const DEFAULT_VERSION = "v21.0";
const VERSION_RE = /^v\d{1,2}\.\d{1,2}$/;

export function resolveGraphVersion(fromCredentials?: string | null): string {
  const candidates = [fromCredentials, process.env.META_GRAPH_VERSION];
  for (const c of candidates) {
    const v = (c ?? "").trim();
    if (VERSION_RE.test(v)) return v;
  }
  return DEFAULT_VERSION;
}

export type MetaAuth = { token: string; version: string };

/** A Graph error response: Meta DID answer, and said no. */
export class MetaApiError extends Error {
  readonly status: number;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly details: string | null;
  readonly userMessage: string | null;
  constructor(status: number, body: unknown) {
    const e = (body as { error?: Record<string, unknown> } | null)?.error ?? {};
    const message = typeof e.message === "string" ? e.message : `HTTP ${status}`;
    super(message);
    this.name = "MetaApiError";
    this.status = status;
    this.code = typeof e.code === "number" ? e.code : null;
    this.subcode = typeof e.error_subcode === "number" ? e.error_subcode : null;
    const data = e.error_data as { details?: unknown } | undefined;
    this.details = typeof data?.details === "string" ? data.details : null;
    this.userMessage = typeof e.error_user_msg === "string" ? e.error_user_msg : null;
  }
}

/** No usable answer (timeout, DNS, dropped connection): the outcome is UNKNOWN. */
export class MetaNetworkError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "network error");
    this.name = "MetaNetworkError";
  }
}

async function graph<T>(
  auth: MetaAuth,
  path: string,
  init: {
    method?: "GET" | "POST" | "DELETE";
    query?: Record<string, string>;
    json?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const url = new URL(`${GRAPH}/${auth.version}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);

  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${auth.token}`,
        ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
      cache: "no-store",
    });
  } catch (e) {
    throw new MetaNetworkError(e);
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) throw new MetaApiError(res.status, body);
  return body as T;
}

/** Plain-English text for a failure from any template call. */
export function templateErrorMessage(e: unknown): string {
  if (e instanceof MetaApiError) {
    return describeTemplateError(e.code, e.subcode, e.details ?? e.message, e.userMessage);
  }
  return "Couldn't reach Meta. Check your connection and try again.";
}

/* ───────────────────────────── templates ───────────────────────────── */

export type MetaTemplate = {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  components?: unknown[];
  rejected_reason?: string;
  quality_score?: { score?: string };
};

export async function createTemplate(
  auth: MetaAuth,
  wabaId: string,
  body: { name: string; language: string; category: string; components: unknown[] },
) {
  return graph<{ id: string; status?: string; category?: string }>(
    auth,
    `${wabaId}/message_templates`,
    { method: "POST", json: body },
  );
}

export async function editTemplate(
  auth: MetaAuth,
  templateId: string,
  body: { components: unknown[]; category?: string },
) {
  return graph<{ success: boolean }>(auth, templateId, { method: "POST", json: body });
}

export async function deleteTemplate(
  auth: MetaAuth,
  wabaId: string,
  name: string,
  hsmId?: string | null,
) {
  return graph<{ success: boolean }>(auth, `${wabaId}/message_templates`, {
    method: "DELETE",
    query: { name, ...(hsmId ? { hsm_id: hsmId } : {}) },
  });
}

/** Every template on the WABA (follows paging, capped for safety). */
export async function listTemplates(auth: MetaAuth, wabaId: string): Promise<MetaTemplate[]> {
  const out: MetaTemplate[] = [];
  let after: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await graph<{
      data: MetaTemplate[];
      paging?: { cursors?: { after?: string }; next?: string };
    }>(auth, `${wabaId}/message_templates`, {
      query: {
        fields: "id,name,status,category,language,components,rejected_reason,quality_score",
        limit: "100",
        ...(after ? { after } : {}),
      },
    });
    out.push(...(res.data ?? []));
    after = res.paging?.next ? res.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return out;
}

/* ───────────────────────── media sample (Resumable Upload) ───────────────────────── */

const SAMPLE_TYPES = ["image/jpeg", "image/png", "video/mp4", "application/pdf"] as const;
export const SAMPLE_MAX_BYTES = 4 * 1024 * 1024;

export function isAllowedSampleType(t: string): boolean {
  return (SAMPLE_TYPES as readonly string[]).includes(t);
}

/**
 * Upload an example file for a media header and return the `header_handle`.
 * Needs the Meta APP id (env META_APP_ID) - the upload session belongs to the app.
 * Docs list a user access token for this call; the tenant's system-user token is
 * tried as-is, and a failure is reported plainly (check it on your test account).
 */
export async function uploadTemplateSample(
  auth: MetaAuth,
  appId: string,
  file: { name: string; type: string; bytes: Uint8Array },
): Promise<string> {
  const session = await graph<{ id: string }>(auth, `${appId}/uploads`, {
    method: "POST",
    query: {
      file_name: file.name,
      file_length: String(file.bytes.byteLength),
      file_type: file.type,
    },
  });
  let res: Response;
  try {
    res = await fetch(`${GRAPH}/${auth.version}/${session.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${auth.token}`, file_offset: "0" },
      body: file.bytes as unknown as BodyInit,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    throw new MetaNetworkError(e);
  }
  const body = (await res.json().catch(() => null)) as { h?: string } | null;
  if (!res.ok || !body?.h) throw new MetaApiError(res.status, body);
  return body.h;
}

/* ───────────────────────────── sending ───────────────────────────── */

export type SendOutcome =
  | { kind: "accepted"; messageId: string; pacing: string | null }
  | {
      kind: "rejected";
      retry: boolean;
      retryAfterSec: number;
      message: string;
      code: number | null;
      optOut: boolean;
      haltCampaign: boolean;
    }
  | { kind: "unknown"; message: string };

/**
 * POST /{phone-number-id}/messages. Never throws: the caller needs the three-way
 * answer (accepted / definitely-not-sent / unknown) to decide whether a retry is
 * safe, so a thrown error would only get in the way.
 */
export async function sendTemplateMessage(
  auth: MetaAuth,
  phoneNumberId: string,
  payload: unknown,
): Promise<SendOutcome> {
  try {
    const res = await graph<{
      messages?: { id?: string; message_status?: string }[];
    }>(auth, `${phoneNumberId}/messages`, { method: "POST", json: payload, timeoutMs: 15_000 });
    const id = res.messages?.[0]?.id;
    if (!id) {
      // 2xx with no message id: do not guess. Not retried (it might have gone).
      return { kind: "unknown", message: "Meta answered without a message id." };
    }
    return { kind: "accepted", messageId: id, pacing: res.messages?.[0]?.message_status ?? null };
  } catch (e) {
    if (e instanceof MetaApiError) {
      const info = classifySendError(e.code, e.status, e.details ?? e.message);
      return {
        kind: "rejected",
        retry: info.retry,
        retryAfterSec: info.retryAfterSec,
        message: info.message,
        code: e.code,
        optOut: info.optOut === true,
        haltCampaign: info.haltCampaign === true,
      };
    }
    return {
      kind: "unknown",
      message: "No answer from Meta (timeout or lost connection). The message may or may not have been sent, so it was not retried.",
    };
  }
}

/** The 24h unique-recipient limit tier of a number, e.g. "TIER_250", or null. */
export async function getMessagingLimitTier(
  auth: MetaAuth,
  phoneNumberId: string,
): Promise<string | null> {
  try {
    const r = await graph<{ whatsapp_business_manager_messaging_limit?: string }>(
      auth,
      phoneNumberId,
      { query: { fields: "whatsapp_business_manager_messaging_limit" }, timeoutMs: 8_000 },
    );
    return r.whatsapp_business_manager_messaging_limit ?? null;
  } catch {
    return null;
  }
}

/** Tier name -> unique recipients per rolling 24h. Unknown / unlimited -> null. */
export function tierLimit(tier: string | null): number | null {
  const map: Record<string, number> = {
    TIER_250: 250,
    TIER_2K: 2000,
    TIER_10K: 10_000,
    TIER_100K: 100_000,
  };
  return tier ? (map[tier] ?? null) : null;
}


/* ───────────────────────── Meta's Template Library ───────────────────────── */

export type LibraryFilters = {
  search?: string;
  topic?: string;
  usecase?: string;
  industry?: string;
  language?: string;
};

/**
 * Browse Meta's pre-written UTILITY templates. The docs name `GET /message_template_library`
 * (not tied to a WABA path); the filters are optional query parameters. NOT VERIFIED against a
 * live account: paging and the exact response envelope, so the answer is normalised leniently.
 */
export async function searchTemplateLibrary(auth: MetaAuth, f: LibraryFilters): Promise<LibraryTemplate[]> {
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(f)) if (v && v.trim()) query[k] = v.trim();
  const body = await graph<unknown>(auth, "message_template_library", { query, timeoutMs: 20_000 });
  return normalizeLibraryResponse(body);
}

/** Create a template FROM the library (content is fixed by Meta; only the inputs are ours). */
export async function createLibraryTemplate(auth: MetaAuth, wabaId: string, body: Record<string, unknown>) {
  return graph<{ id: string; status?: string; category?: string }>(auth, `${wabaId}/message_templates`, {
    method: "POST",
    json: body,
  });
}

/** One template's current state, including its components (read after creating from the library). */
export async function getTemplate(auth: MetaAuth, templateId: string): Promise<MetaTemplate> {
  return graph<MetaTemplate>(auth, templateId, {
    query: { fields: "id,name,status,category,language,components,rejected_reason" },
  });
}

/**
 * A plain text message (no template). Only valid inside WhatsApp's 24-hour customer-service
 * window - i.e. as a reply to something the customer just sent. Never throws; reports whether
 * Meta accepted it.
 */
export async function sendTextMessage(
  auth: MetaAuth,
  phoneNumberId: string,
  to: string,
  body: string,
): Promise<{ ok: true; messageId: string } | { ok: false; message: string }> {
  try {
    const res = await graph<{ messages?: { id?: string }[] }>(auth, `${phoneNumberId}/messages`, {
      method: "POST",
      json: { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body } },
      timeoutMs: 15_000,
    });
    const id = res.messages?.[0]?.id;
    return id ? { ok: true, messageId: id } : { ok: false, message: "Meta answered without a message id." };
  } catch (e) {
    return { ok: false, message: e instanceof MetaApiError ? classifySendError(e.code, e.status, e.details ?? e.message).message : "No answer from Meta." };
  }
}

/* ───────────────────────────── Flows (forms) ───────────────────────────── */
/*
 * Verified against Meta's Flows API documentation (read 2026-11-25):
 *   POST   /{waba-id}/flows           { name, categories, flow_json (string), publish }
 *   POST   /{flow-id}/assets          multipart: file (flow.json), name=flow.json, asset_type=FLOW_JSON
 *   GET    /{flow-id}?fields=id,name,categories,preview.invalidate(false),status,validation_errors
 *   GET    /{waba-id}/flows
 *   POST   /{flow-id}/publish         DELETE /{flow-id}      POST /{flow-id}/deprecate
 * A published Flow cannot be changed or deleted: a change is a new Flow.
 */

export type MetaFlowValidationError = {
  error?: string;
  error_type?: string;
  message?: string;
  pointers?: { path?: string }[];
};

export type MetaFlow = {
  id: string;
  name?: string;
  status?: string;
  categories?: string[];
  validation_errors?: MetaFlowValidationError[];
  preview?: { preview_url?: string; expires_at?: string };
};

async function graphForm<T>(auth: MetaAuth, path: string, form: FormData): Promise<T> {
  const url = new URL(`${GRAPH}/${auth.version}/${path.replace(/^\//, "")}`);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${auth.token}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
  } catch (e) {
    throw new MetaNetworkError(e);
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) throw new MetaApiError(res.status, body);
  return body as T;
}

/** Plain-English text for a failure from any Flow call. */
export function flowErrorMessage(e: unknown): string {
  if (e instanceof MetaApiError) {
    const detail = e.userMessage || e.details || e.message;
    if (e.code === 190) return "Meta rejected the WhatsApp access token. Reconnect the number in Integrations and try again.";
    if (e.code === 10 || e.code === 200) return "Your WhatsApp access isn't allowed to manage Flows. Ask for the whatsapp_business_management permission on the token.";
    return `Meta said: ${detail}`;
  }
  return "Couldn't reach Meta. Check your connection and try again.";
}

/** One-line, readable text for each error Meta found in a Flow's JSON. */
export function describeFlowValidationErrors(errs: MetaFlowValidationError[] | undefined | null): string[] {
  return (errs ?? []).map((e) => {
    const where = e.pointers?.[0]?.path;
    return `${e.message ?? e.error ?? "Invalid Flow"}${where ? ` (${where})` : ""}`;
  });
}

export async function createFlow(
  auth: MetaAuth,
  wabaId: string,
  body: { name: string; categories: string[]; flowJson: unknown; publish?: boolean },
) {
  return graph<{ id: string; success?: boolean; validation_errors?: MetaFlowValidationError[] }>(auth, `${wabaId}/flows`, {
    method: "POST",
    json: {
      name: body.name,
      categories: body.categories,
      flow_json: JSON.stringify(body.flowJson),
      ...(body.publish ? { publish: true } : {}),
    },
    timeoutMs: 30_000,
  });
}

/** Replace a DRAFT Flow's JSON. */
export async function updateFlowJson(auth: MetaAuth, flowId: string, flowJson: unknown) {
  const form = new FormData();
  form.append("file", new Blob([JSON.stringify(flowJson)], { type: "application/json" }), "flow.json");
  form.append("name", "flow.json");
  form.append("asset_type", "FLOW_JSON");
  return graphForm<{ success?: boolean; validation_errors?: MetaFlowValidationError[] }>(auth, `${flowId}/assets`, form);
}

export async function updateFlowMeta(auth: MetaAuth, flowId: string, body: { name?: string; categories?: string[] }) {
  return graph<{ success: boolean }>(auth, flowId, { method: "POST", json: body });
}

/** `freshPreview` asks Meta for a new preview link (the old one expires after 30 days). */
export async function getFlow(auth: MetaAuth, flowId: string, freshPreview = false): Promise<MetaFlow> {
  return graph<MetaFlow>(auth, flowId, {
    query: { fields: `id,name,categories,status,validation_errors,preview.invalidate(${freshPreview ? "true" : "false"})` },
  });
}

export async function listFlows(auth: MetaAuth, wabaId: string): Promise<MetaFlow[]> {
  const out: MetaFlow[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const res = await graph<{ data: MetaFlow[]; paging?: { cursors?: { after?: string }; next?: string } }>(auth, `${wabaId}/flows`, {
      query: { limit: "100", ...(after ? { after } : {}) },
    });
    out.push(...(res.data ?? []));
    after = res.paging?.next ? res.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return out;
}

export async function publishFlow(auth: MetaAuth, flowId: string) {
  return graph<{ success: boolean }>(auth, `${flowId}/publish`, { method: "POST" });
}

export async function deprecateFlow(auth: MetaAuth, flowId: string) {
  return graph<{ success: boolean }>(auth, `${flowId}/deprecate`, { method: "POST" });
}

export async function deleteFlow(auth: MetaAuth, flowId: string) {
  return graph<{ success: boolean }>(auth, flowId, { method: "DELETE" });
}

/* ───────────────────────────── Catalog (products) ───────────────────────────── */
/*
 * Documented by Meta (WhatsApp > Catalogs, read 2026-11-25):
 *   GET  /{phone-number-id}/whatsapp_commerce_settings -> { data: [{ is_cart_enabled, is_catalog_visible, id }] }
 * Listing the connected catalog(s) and their products is the standard Commerce Catalog API
 * (GET /{waba-id}/product_catalogs, GET /{catalog-id}/products). The WhatsApp pages don't describe
 * those two, and the token may lack catalog permission, so callers treat a failure as "pick the
 * products by their retailer id instead".
 */

export type CommerceSettings = { cartEnabled: boolean; catalogVisible: boolean };

export async function getCommerceSettings(auth: MetaAuth, phoneNumberId: string): Promise<CommerceSettings | null> {
  const res = await graph<{ data?: { is_cart_enabled?: boolean; is_catalog_visible?: boolean }[] }>(auth, `${phoneNumberId}/whatsapp_commerce_settings`);
  const s = res.data?.[0];
  return s ? { cartEnabled: s.is_cart_enabled === true, catalogVisible: s.is_catalog_visible === true } : null;
}

export type MetaCatalog = { id: string; name: string };

export async function listWabaCatalogs(auth: MetaAuth, wabaId: string): Promise<MetaCatalog[]> {
  const res = await graph<{ data?: { id: string; name?: string }[] }>(auth, `${wabaId}/product_catalogs`, { query: { fields: "id,name", limit: "25" } });
  return (res.data ?? []).map((c) => ({ id: String(c.id), name: c.name ?? `Catalog ${c.id}` }));
}

export type MetaProduct = { retailerId: string; name: string; imageUrl: string | null; price: string | null; availability: string | null };

/** Up to `max` products of a catalog (follows paging). `query` filters by name, case-insensitively, after reading. */
export async function listCatalogProducts(auth: MetaAuth, catalogId: string, opts: { max?: number } = {}): Promise<MetaProduct[]> {
  const max = opts.max ?? 200;
  const out: MetaProduct[] = [];
  let after: string | undefined;
  for (let page = 0; page < 8 && out.length < max; page++) {
    const res = await graph<{
      data?: { retailer_id?: string; name?: string; image_url?: string; price?: string; availability?: string }[];
      paging?: { cursors?: { after?: string }; next?: string };
    }>(auth, `${catalogId}/products`, {
      query: { fields: "retailer_id,name,image_url,price,availability", limit: "50", ...(after ? { after } : {}) },
    });
    for (const p of res.data ?? []) {
      if (!p.retailer_id) continue;
      out.push({ retailerId: String(p.retailer_id), name: p.name ?? String(p.retailer_id), imageUrl: p.image_url ?? null, price: p.price ?? null, availability: p.availability ?? null });
    }
    after = res.paging?.next ? res.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return out.slice(0, max);
}

/* ───────────────────────── business profile, commerce, calling, MM Lite ───────────────────────── */

/**
 * Endpoints (Meta docs; the profile and commerce ones are documented, calling and MM Lite are
 * UNVERIFIED against a live account and fail with a plain message rather than a guess):
 *   GET/POST /{phone-number-id}/whatsapp_business_profile   about, address, description, email, websites, vertical, profile_picture_handle
 *   GET/POST /{phone-number-id}/whatsapp_commerce_settings  is_cart_enabled, is_catalog_visible (sent as query parameters)
 *   GET/POST /{phone-number-id}/settings                    calling.status ENABLED | DISABLED
 *   GET      /{waba-id}?fields=marketing_messages_lite_api_status
 * Needs the whatsapp_business_management permission on the token.
 */

export type MetaBusinessProfile = {
  about?: string;
  address?: string;
  description?: string;
  email?: string;
  websites?: string[];
  vertical?: string;
  profile_picture_url?: string;
};

export async function getBusinessProfile(auth: MetaAuth, phoneNumberId: string): Promise<MetaBusinessProfile> {
  const res = await graph<{ data?: MetaBusinessProfile[] }>(auth, `${phoneNumberId}/whatsapp_business_profile`, {
    query: { fields: "about,address,description,email,profile_picture_url,websites,vertical" },
    timeoutMs: 15_000,
  });
  return res.data?.[0] ?? {};
}

export async function updateBusinessProfile(
  auth: MetaAuth,
  phoneNumberId: string,
  body: { about: string; description: string; address: string; email: string; websites: string[]; vertical: string; profile_picture_handle?: string },
) {
  const { profile_picture_handle, vertical, ...rest } = body;
  return graph<{ success?: boolean }>(auth, `${phoneNumberId}/whatsapp_business_profile`, {
    method: "POST",
    json: {
      messaging_product: "whatsapp",
      ...rest,
      // "UNDEFINED" means "leave the category alone": sending it would be rejected.
      ...(vertical && vertical !== "UNDEFINED" ? { vertical } : {}),
      ...(profile_picture_handle ? { profile_picture_handle } : {}),
    },
  });
}

export async function setCommerceSettings(auth: MetaAuth, phoneNumberId: string, s: { cartEnabled?: boolean; catalogVisible?: boolean }) {
  const query: Record<string, string> = {};
  if (s.cartEnabled !== undefined) query.is_cart_enabled = String(s.cartEnabled);
  if (s.catalogVisible !== undefined) query.is_catalog_visible = String(s.catalogVisible);
  return graph<{ success?: boolean }>(auth, `${phoneNumberId}/whatsapp_commerce_settings`, { method: "POST", query });
}

export async function getCallingState(auth: MetaAuth, phoneNumberId: string): Promise<"ENABLED" | "DISABLED" | null> {
  const res = await graph<{ calling?: { status?: string } }>(auth, `${phoneNumberId}/settings`, { query: { fields: "calling" }, timeoutMs: 10_000 });
  const s = res.calling?.status;
  return s === "ENABLED" || s === "DISABLED" ? s : null;
}

export async function setCallingState(auth: MetaAuth, phoneNumberId: string, status: "ENABLED" | "DISABLED") {
  return graph<{ success?: boolean }>(auth, `${phoneNumberId}/settings`, { method: "POST", json: { calling: { status } } });
}

export async function getMmLiteStatus(auth: MetaAuth, wabaId: string): Promise<string | null> {
  const res = await graph<{ marketing_messages_lite_api_status?: string }>(auth, wabaId, {
    query: { fields: "marketing_messages_lite_api_status" },
    timeoutMs: 10_000,
  });
  return res.marketing_messages_lite_api_status ?? null;
}

/** Plain-English text for a failure from the profile / settings calls. */
export function settingsErrorMessage(e: unknown): string {
  if (e instanceof MetaApiError) {
    if (e.code === 10 || e.code === 200 || e.code === 190 || e.status === 401 || e.status === 403) {
      return "Meta didn't accept this WhatsApp connection (it may have expired or lack the whatsapp_business_management permission). Reconnect WhatsApp in Integrations, then try again.";
    }
    return `Meta said: ${e.userMessage ?? e.details ?? e.message}`;
  }
  return "Couldn't reach Meta. Check your connection and try again.";
}

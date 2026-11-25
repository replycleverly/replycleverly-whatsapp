/**
 * Mapping template variables ({{1}}, {{2}}) to contact data. PURE (no imports).
 *
 * A mapping entry is either a contact field ("name", "first_name", a custom CSV
 * column, ...) or fixed text, with an optional fallback used when the contact has
 * no value. WhatsApp rejects a template send with an empty parameter, so a
 * recipient whose value is still empty is SKIPPED with a clear reason instead of
 * being sent a broken message.
 */

export type VariableSource = {
  type: "field" | "text";
  value: string;
  /** Used when a field is empty for a contact. */
  fallback?: string;
};

export type VariableMapping = Record<string, VariableSource>;

export const BUILT_IN_FIELDS = [
  { key: "name", label: "Full name" },
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "phone", label: "Phone number" },
  { key: "email", label: "Email" },
  { key: "country", label: "Country" },
] as const;

export type ContactLike = {
  name: string | null;
  phone: string | null;
  email: string | null;
  country: string | null;
  metadata?: unknown;
};

function customFields(contact: ContactLike): Record<string, string> {
  const m = contact.metadata;
  if (!m || typeof m !== "object" || Array.isArray(m)) return {};
  const wa = (m as Record<string, unknown>).wa_custom;
  if (!wa || typeof wa !== "object" || Array.isArray(wa)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(wa as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

/** Read one field off a contact. */
export function readField(contact: ContactLike, key: string): string {
  const custom = customFields(contact);
  const parts = (contact.name ?? "").trim().split(/\s+/).filter(Boolean);
  switch (key) {
    case "name":
      return (contact.name ?? "").trim();
    case "first_name":
      return custom.first_name?.trim() || parts[0] || "";
    case "last_name":
      return custom.last_name?.trim() || (parts.length > 1 ? parts.slice(1).join(" ") : "");
    case "phone":
      return (contact.phone ?? "").trim();
    case "email":
      return (contact.email ?? "").trim();
    case "country":
      return (contact.country ?? "").trim();
    default:
      return (custom[key] ?? "").trim();
  }
}

/** Every custom field name present across contacts (for the mapping dropdown). */
export function customFieldNames(contacts: ContactLike[]): string[] {
  const names = new Set<string>();
  for (const c of contacts) for (const k of Object.keys(customFields(c))) names.add(k);
  for (const b of BUILT_IN_FIELDS) names.delete(b.key);
  return [...names].sort();
}

export type ResolveResult =
  | { ok: true; values: string[] }
  | { ok: false; missing: number[] };

/** Resolve {{1}}..{{count}} for one contact. */
export function resolveVariables(
  mapping: VariableMapping,
  count: number,
  contact: ContactLike,
): ResolveResult {
  const values: string[] = [];
  const missing: number[] = [];
  for (let n = 1; n <= count; n++) {
    const src = mapping[String(n)];
    let v = "";
    if (src) {
      v = src.type === "text" ? src.value.trim() : readField(contact, src.value);
      if (!v && src.fallback) v = src.fallback.trim();
    }
    if (!v) missing.push(n);
    values.push(v);
  }
  return missing.length ? { ok: false, missing } : { ok: true, values };
}

/* ───────────── every value a template needs, in one list ───────────── */

import type { ComponentsSummary, SendParams } from "./template-schema";

export type MappingSlot = {
  /** Key in the mapping object: "1", "2", "header", "url_0", "coupon". */
  key: string;
  label: string;
  /** "link" = a tracked button's destination: fixed for the whole campaign, not per contact. */
  kind: "body" | "header" | "url" | "coupon" | "link" | "expiry" | "location" | "cardmedia" | "cardbody" | "cardurl" | "thumb" | "sections";
  /** Not required: the campaign can be sent without it. */
  optional?: boolean;
};

/** The values a campaign must supply for this template, in the order shown to the user. */
export function mappingSlots(summary: ComponentsSummary): MappingSlot[] {
  const slots: MappingSlot[] = [];
  if (summary.headerVariable) slots.push({ key: "header", label: "Header {{1}}", kind: "header" });
  for (let n = 1; n <= summary.bodyVariableCount; n++) {
    slots.push({ key: String(n), label: `Message {{${n}}}`, kind: "body" });
  }
  for (const b of summary.buttons) {
    if (b.type === "URL" && b.tracked) {
      slots.push({ key: `link_${b.index}`, label: `Where should “${b.text}” go?`, kind: "link" });
    } else if (b.type === "URL" && b.dynamicUrl) {
      slots.push({ key: `url_${b.index}`, label: `Link for “${b.text}”`, kind: "url" });
    }
    if (b.type === "COPY_CODE") slots.push({ key: "coupon", label: "Offer code to copy", kind: "coupon" });
    if (b.type === "CATALOG") slots.push({ key: "thumb", label: "Thumbnail product", kind: "thumb" });
    if (b.type === "MPM") {
      slots.push({ key: "thumb", label: "Thumbnail product", kind: "thumb" });
      slots.push({ key: "sections", label: "Products to show", kind: "sections" });
    }
  }
  if (summary.headerFormat === "LOCATION") {
    slots.push({ key: "loc_lat", label: "Location latitude", kind: "location" });
    slots.push({ key: "loc_lng", label: "Location longitude", kind: "location" });
    slots.push({ key: "loc_name", label: "Place name", kind: "location", optional: true });
    slots.push({ key: "loc_address", label: "Address", kind: "location", optional: true });
  }
  if (summary.lto?.hasExpiration) slots.push({ key: "lto_expiry", label: "When does the offer end?", kind: "expiry" });
  summary.carousel?.cards.forEach((card, i) => {
    const n = i + 1;
    slots.push({ key: `card_${i}_media`, label: `Card ${n}: ${card.headerFormat === "VIDEO" ? "video" : "picture"} link (https://)`, kind: "cardmedia" });
    for (let v = 1; v <= card.bodyVariableCount; v++) slots.push({ key: `card_${i}_b${v}`, label: `Card ${n}: text {{${v}}}`, kind: "cardbody" });
    for (const b of card.buttons) {
      if (b.type === "URL" && b.dynamicUrl) slots.push({ key: `card_${i}_u${b.index}`, label: `Card ${n}: link for “${b.text}”`, kind: "cardurl" });
    }
  });
  return slots;
}

function resolveSource(src: VariableSource | undefined, contact: ContactLike): string {
  if (!src) return "";
  let v = src.type === "text" ? src.value.trim() : readField(contact, src.value);
  if (!v && src.fallback) v = src.fallback.trim();
  return v;
}

export type SendValues = {
  body: string[];
  headerText?: string;
  headerMediaUrl?: string;
  urlSuffix: Record<string, string>;
  couponCode?: string;
  /** Location header (latitude / longitude / name / address), the same for everyone. */
  headerLocation?: { latitude: string; longitude: string; name?: string; address?: string };
  /** Limited-time offer end, Unix milliseconds, the same for everyone. */
  ltoExpiresAtMs?: number;
  /** Carousel: one entry per card. */
  cards?: { mediaUrl: string; body: string[]; urlSuffix: Record<string, string> }[];
  /** Catalog / multi-product: the thumbnail product's retailer id. */
  thumbnailProductId?: string;
  /** Multi-product: the sections of products, the same for everyone. */
  productSections?: { title: string; productIds: string[] }[];
};

/* ───────────── multi-product sections ───────────── */

/** Meta's documented limits for a multi-product message: up to 10 sections and 30 products in all. */
export const MPM_LIMITS = { sections: 10, products: 30, sectionTitle: 24 } as const;

export type ProductSection = { title: string; productIds: string[] };

/**
 * The sections as the editor stores them (a JSON string). Returns the sections, or an error in plain
 * English. Titles are required (Meta shows them) and capped at 24 characters; a product may appear once.
 */
export function parseProductSections(raw: string): { ok: true; sections: ProductSection[] } | { ok: false; error: string } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Choose the products to show." };
  }
  if (!Array.isArray(data) || data.length === 0) return { ok: false, error: "Add at least one section with products." };
  if (data.length > MPM_LIMITS.sections) return { ok: false, error: `At most ${MPM_LIMITS.sections} sections.` };
  const sections: ProductSection[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const [i, sec] of (data as { title?: unknown; productIds?: unknown }[]).entries()) {
    const title = typeof sec?.title === "string" ? sec.title.trim() : "";
    const ids = Array.isArray(sec?.productIds) ? (sec.productIds as unknown[]).map((x) => String(x).trim()).filter(Boolean) : [];
    if (!title) return { ok: false, error: `Give section ${i + 1} a title.` };
    if (title.length > MPM_LIMITS.sectionTitle) return { ok: false, error: `Section titles can be at most ${MPM_LIMITS.sectionTitle} characters (“${title.slice(0, 12)}…”).` };
    if (ids.length === 0) return { ok: false, error: `Add at least one product to “${title}”.` };
    for (const id of ids) {
      if (seen.has(id)) return { ok: false, error: `Product ${id} is listed twice. Each product can appear once.` };
      seen.add(id);
    }
    total += ids.length;
    sections.push({ title, productIds: ids });
  }
  if (total > MPM_LIMITS.products) return { ok: false, error: `At most ${MPM_LIMITS.products} products in all (you have ${total}).` };
  return { ok: true, sections };
}

/** Resolve every slot for one contact; lists the ones with no value. */
export function resolveSendValues(
  mapping: VariableMapping,
  summary: ComponentsSummary,
  contact: ContactLike,
  headerMediaUrl?: string,
  /** This recipient's tracking token: becomes the {{1}} of every tracked button. */
  linkToken?: string,
): { ok: true; values: SendValues } | { ok: false; missing: string[] } {
  const missing: string[] = [];
  const values: SendValues = { body: [], urlSuffix: {} };
  for (const slot of mappingSlots(summary)) {
    if (slot.kind === "link") {
      // Destination is validated once for the campaign; each recipient just gets their token.
      const idx = slot.key.replace("link_", "");
      values.urlSuffix[idx] = linkToken ? `${linkToken}x${idx}` : "";
      continue;
    }
    const v = resolveSource(mapping[slot.key], contact);
    if (!v) {
      if (!slot.optional) missing.push(slot.label);
      continue;
    }
    if (slot.kind === "body") values.body[Number(slot.key) - 1] = v;
    else if (slot.kind === "header") values.headerText = v;
    else if (slot.kind === "coupon") values.couponCode = v;
    else if (slot.kind === "thumb") values.thumbnailProductId = v;
    else if (slot.kind === "sections") {
      const parsed = parseProductSections(v);
      if (parsed.ok) values.productSections = parsed.sections;
      else missing.push(slot.label);
    }
    else if (slot.kind === "expiry") {
      const ms = Date.parse(v);
      if (Number.isFinite(ms)) values.ltoExpiresAtMs = ms;
      else missing.push(slot.label);
    } else if (slot.kind === "location") {
      const loc = (values.headerLocation ??= { latitude: "", longitude: "" });
      if (slot.key === "loc_lat") loc.latitude = v;
      else if (slot.key === "loc_lng") loc.longitude = v;
      else if (slot.key === "loc_name") loc.name = v;
      else loc.address = v;
    } else if (slot.kind === "cardmedia" || slot.kind === "cardbody" || slot.kind === "cardurl") {
      const m = /^card_(\d+)_([mbu])(\w*)$/.exec(slot.key.replace("_media", "_m"));
      const idx = m ? Number(m[1]) : 0;
      const cards = (values.cards ??= []);
      const card = (cards[idx] ??= { mediaUrl: "", body: [], urlSuffix: {} });
      if (slot.kind === "cardmedia") card.mediaUrl = v;
      else if (slot.kind === "cardbody") card.body[Number(slot.key.split("_b")[1]) - 1] = v;
      else card.urlSuffix[slot.key.split("_u")[1]] = encodeURIComponent(v);
    } else values.urlSuffix[slot.key.replace("url_", "")] = encodeURIComponent(v);
  }
  if (["IMAGE", "VIDEO", "DOCUMENT"].includes(summary.headerFormat)) values.headerMediaUrl = headerMediaUrl;
  return missing.length ? { ok: false, missing } : { ok: true, values };
}

/** Which of {{1}}..{{count}} still have no mapping at all (blocks the wizard step). */
export function unmappedVariables(mapping: VariableMapping, count: number): number[] {
  const out: number[] = [];
  for (let n = 1; n <= count; n++) {
    const s = mapping[String(n)];
    if (!s || !s.value.trim()) out.push(n);
  }
  return out;
}

/** The per-recipient values as they are stored on the recipient row (everything except the sensitive-free link token). */
export function storedVariables(v: SendValues): Partial<SendValues> {
  return {
    body: v.body,
    headerText: v.headerText,
    headerMediaUrl: v.headerMediaUrl,
    urlSuffix: v.urlSuffix,
    couponCode: v.couponCode,
    ...(v.headerLocation ? { headerLocation: v.headerLocation } : {}),
    ...(v.ltoExpiresAtMs ? { ltoExpiresAtMs: v.ltoExpiresAtMs } : {}),
    ...(v.cards ? { cards: v.cards } : {}),
    ...(v.thumbnailProductId ? { thumbnailProductId: v.thumbnailProductId } : {}),
    ...(v.productSections ? { productSections: v.productSections } : {}),
  };
}

const numericKeys = (o: Record<string, string> | undefined): Record<number, string> =>
  Object.fromEntries(Object.entries(o ?? {}).map(([k, val]) => [Number(k), val]));

/** Stored / resolved values -> the parameters of the Meta send payload. */
export function toSendParams(v: Partial<SendValues>): SendParams {
  return {
    body: v.body ?? [],
    headerText: v.headerText,
    headerMediaUrl: v.headerMediaUrl,
    headerLocation: v.headerLocation,
    ltoExpiresAtMs: v.ltoExpiresAtMs,
    urlSuffix: numericKeys(v.urlSuffix),
    couponCode: v.couponCode,
    cards: v.cards?.map((c) => ({ mediaUrl: c.mediaUrl, body: c.body, urlSuffix: numericKeys(c.urlSuffix) })),
    thumbnailProductId: v.thumbnailProductId,
    productSections: v.productSections,
  };
}

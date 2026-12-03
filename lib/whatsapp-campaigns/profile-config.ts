/**
 * WhatsApp business profile: the fields a business can change, their Meta limits, and the checks that
 * run before anything is sent to Meta. Pure (no server imports) so the same rules run in the browser form
 * and on the server, and in the tests.
 *
 * Limits (Meta, WhatsApp Business Profiles API): about 1-139, description 0-512, address 0-256,
 * email 0-128, up to 2 websites of 0-256 each that start with http:// or https://.
 */

export const PROFILE_LIMITS = {
  about: 139,
  description: 512,
  address: 256,
  email: 128,
  website: 256,
  websites: 2,
} as const;

/** Meta's "vertical" (business category) values, with the words people see. */
export const PROFILE_CATEGORIES: { value: string; label: string }[] = [
  { value: "UNDEFINED", label: "Not set" },
  { value: "AUTO", label: "Automotive" },
  { value: "BEAUTY", label: "Beauty, spa and salon" },
  { value: "APPAREL", label: "Clothing and apparel" },
  { value: "EDU", label: "Education" },
  { value: "ENTERTAIN", label: "Entertainment" },
  { value: "EVENT_PLAN", label: "Event planning and service" },
  { value: "FINANCE", label: "Finance and banking" },
  { value: "GROCERY", label: "Food and grocery" },
  { value: "GOVT", label: "Public service" },
  { value: "HOTEL", label: "Hotel and lodging" },
  { value: "HEALTH", label: "Medical and health" },
  { value: "NONPROFIT", label: "Non-profit" },
  { value: "PROF_SERVICES", label: "Professional services" },
  { value: "RETAIL", label: "Shopping and retail" },
  { value: "TRAVEL", label: "Travel and transportation" },
  { value: "RESTAURANT", label: "Restaurant" },
  { value: "OTHER", label: "Other" },
];

export type BusinessProfile = {
  about: string;
  description: string;
  address: string;
  email: string;
  websites: string[];
  vertical: string;
  /** A temporary link to the current logo, if Meta returned one. */
  pictureUrl: string | null;
};

export type ProfileInput = {
  about: string;
  description: string;
  address: string;
  email: string;
  websites: string[];
  vertical: string;
};

export function emptyProfile(): BusinessProfile {
  return { about: "", description: "", address: "", email: "", websites: [], vertical: "UNDEFINED", pictureUrl: null };
}

/** Add https:// when a web address has no scheme. Blank stays blank. */
export function normalizeWebsite(raw: string): string {
  const v = raw.trim();
  if (!v) return "";
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

function validWebsite(v: string): boolean {
  try {
    const u = new URL(v);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes(".");
  } catch {
    return false;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ProfileCheck = { ok: true; value: ProfileInput } | { ok: false; errors: string[] };

/** Clean and check what the person typed. Returns plain-English problems, or the values to send. */
export function checkProfileInput(raw: Partial<ProfileInput>): ProfileCheck {
  const errors: string[] = [];
  const about = (raw.about ?? "").trim();
  const description = (raw.description ?? "").trim();
  const address = (raw.address ?? "").trim();
  const email = (raw.email ?? "").trim();
  const vertical = (raw.vertical ?? "UNDEFINED").trim();
  const websites = (raw.websites ?? []).map(normalizeWebsite).filter(Boolean);

  if (!about) errors.push("Write a short line in “About”. WhatsApp shows it under your name.");
  if (about.length > PROFILE_LIMITS.about) errors.push(`“About” is ${about.length} characters. The limit is ${PROFILE_LIMITS.about}.`);
  if (description.length > PROFILE_LIMITS.description) errors.push(`“Description” is ${description.length} characters. The limit is ${PROFILE_LIMITS.description}.`);
  if (address.length > PROFILE_LIMITS.address) errors.push(`“Address” is ${address.length} characters. The limit is ${PROFILE_LIMITS.address}.`);
  if (email && (email.length > PROFILE_LIMITS.email || !EMAIL_RE.test(email))) errors.push("That email address doesn't look right.");
  if (websites.length > PROFILE_LIMITS.websites) errors.push(`WhatsApp shows at most ${PROFILE_LIMITS.websites} websites.`);
  for (const w of websites) {
    if (w.length > PROFILE_LIMITS.website || !validWebsite(w)) errors.push(`“${w.slice(0, 60)}” isn't a valid web address.`);
  }
  if (!PROFILE_CATEGORIES.some((c) => c.value === vertical)) errors.push("Pick a category from the list.");

  return errors.length ? { ok: false, errors } : { ok: true, value: { about, description, address, email, websites, vertical } };
}

/** Logo rules from Meta: JPEG or PNG, at least 192x192, up to 5 MB. */
export const LOGO_MAX_BYTES = 5 * 1024 * 1024;
export const LOGO_TYPES = ["image/jpeg", "image/png"] as const;

export function checkLogoFile(file: { type: string; size: number }): string | null {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) return "The logo must be a JPEG or PNG picture.";
  if (file.size > LOGO_MAX_BYTES) return "The logo is over 5 MB. Use a smaller picture.";
  if (file.size === 0) return "That file is empty.";
  return null;
}

/** Read the pixel size of a PNG or JPEG from its first bytes, so a too-small logo is caught before Meta rejects it. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  // PNG: 8-byte signature, then IHDR with width and height as 32-bit big-endian.
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  // JPEG: walk the segments until a start-of-frame marker.
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: dv.getUint16(i + 5), width: dv.getUint16(i + 7) };
      }
      i += 2 + dv.getUint16(i + 2);
    }
  }
  return null;
}

export const LOGO_MIN_SIDE = 192;

export function checkLogoSize(bytes: Uint8Array): string | null {
  const s = imageSize(bytes);
  if (!s) return "Couldn't read that picture. Use a JPEG or PNG.";
  if (s.width < LOGO_MIN_SIDE || s.height < LOGO_MIN_SIDE) return `The logo is ${s.width}×${s.height}. It must be at least ${LOGO_MIN_SIDE}×${LOGO_MIN_SIDE}.`;
  return null;
}

/* ───────────────────────── calling ───────────────────────── */

/** Calling is on or off at Meta. Call recording and transcription (shown by GetGabs) need a call-media service we don't have, so they are not offered. */
export type CallingState = "ENABLED" | "DISABLED";

import { NextResponse } from "next/server";

import { getClientInfo } from "@/lib/request/client-info";
import { sendAccountEmail } from "@/lib/support/notify";

/** Mirrors INQUIRY_TYPES in components/contact/contact-form.tsx. */
const INQUIRY_LABELS: Record<string, string> = {
  general: "General inquiry",
  sales: "Sales",
  support: "Technical support",
  billing: "Billing",
  partnership: "Partnership",
  other: "Other",
};

const MAX_LENGTHS = {
  fullName: 200,
  companyName: 200,
  email: 320,
  phone: 40,
  message: 5000,
} as const;

// Public unauthenticated endpoint — throttle per IP. In-memory fixed window:
// resets on redeploy and is per-instance, which is fine as a spam brake (the
// honeypot below catches dumb bots; this slows down the rest).
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const hits = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  // Opportunistic prune so the map can't grow unbounded.
  if (hits.size > 1000) {
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }
  const entry = hits.get(ip);
  if (!entry || entry.resetAt <= now) {
    hits.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

type ContactPayload = {
  fullName: string;
  companyName: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
  botcheck: string;
};

function readPayload(body: unknown): ContactPayload {
  const source = (body ?? {}) as Record<string, unknown>;
  const str = (key: string) =>
    typeof source[key] === "string" ? (source[key] as string).trim() : "";
  return {
    fullName: str("fullName"),
    companyName: str("companyName"),
    email: str("email"),
    phone: str("phone"),
    subject: str("subject"),
    message: str("message"),
    botcheck: str("botcheck"),
  };
}

/** Server-side twin of the client-side validate() in contact-form.tsx. */
function validate(payload: ContactPayload): string | null {
  if (payload.fullName.length < 2) return "Full name is required.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
    return "Please enter a valid email address.";
  }
  if (payload.phone && !/^[\d\s()+-]{7,}$/.test(payload.phone)) {
    return "Please enter a valid phone number.";
  }
  if (!INQUIRY_LABELS[payload.subject]) {
    return "Please select an inquiry type.";
  }
  if (payload.message.length < 10) {
    return "Please enter a message of at least 10 characters.";
  }
  for (const [key, max] of Object.entries(MAX_LENGTHS)) {
    if (payload[key as keyof typeof MAX_LENGTHS].length > max) {
      return "One of the fields is too long.";
    }
  }
  return null;
}

export async function POST(request: Request) {
  const { ipAddress, location } = await getClientInfo();
  if (isRateLimited(ipAddress ?? "unknown")) {
    return NextResponse.json(
      { error: "Too many messages. Please try again in a few minutes." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const payload = readPayload(body);

  // Honeypot: a hidden field humans never see (named to dodge browser
  // autofill — see contact-form.tsx). Bots that fill it get a fake success so
  // they don't retry; log the drop so swallowed messages are observable.
  if (payload.botcheck) {
    console.warn("contact form: honeypot triggered, dropping submission", {
      ip: ipAddress,
      email: payload.email,
    });
    return NextResponse.json({ ok: true });
  }

  const invalid = validate(payload);
  if (invalid) {
    return NextResponse.json({ error: invalid }, { status: 400 });
  }

  const inquiryLabel = INQUIRY_LABELS[payload.subject];
  const origin = [
    ipAddress && `IP: ${ipAddress}`,
    location.country &&
      `Location: ${[location.city, location.country].filter(Boolean).join(", ")}`,
  ]
    .filter(Boolean)
    .join(" · ");

  // Delivered via Resend (RESEND_API_KEY / RESEND_FROM) to the support inbox;
  // replies go straight to the submitter.
  const result = await sendAccountEmail({
    to: "support@replycleverly.com",
    subject: `Contact form: ${inquiryLabel} — ${payload.fullName}`,
    message:
      `New contact form submission\n\n` +
      `Name: ${payload.fullName}\n` +
      (payload.companyName ? `Company: ${payload.companyName}\n` : "") +
      `Email: ${payload.email}\n` +
      (payload.phone ? `Phone: ${payload.phone}\n` : "") +
      `Inquiry type: ${inquiryLabel}\n\n` +
      `Message:\n${payload.message}` +
      (origin ? `\n\n${origin}` : ""),
  }, { kind: "contact_form" });

  if (!result.sent) {
    console.error("contact form: failed to deliver message", result.error);
    return NextResponse.json(
      {
        error:
          "We couldn't send your message right now. Please try again, or email support@replycleverly.com directly.",
      },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true });
}

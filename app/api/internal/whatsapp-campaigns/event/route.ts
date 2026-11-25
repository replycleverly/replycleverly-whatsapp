import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { handleWhatsAppEvent, type WaEvent } from "@/lib/whatsapp-campaigns/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Internal receiver for WhatsApp events the chat worker has ALREADY verified
 * (Meta's X-Hub-Signature-256 is checked in workers/rc-widget-websocket before
 * anything is forwarded here): message delivery statuses, inbound customer
 * messages (for STOP opt-out and reply/button attribution), and template status
 * updates. Auth is the shared secret the worker already uses for the other
 * /api/internal routes (`RC_API_KEY`, header `X-RC-API-KEY`); the route refuses
 * to run when it is unset.
 *
 * The body is never trusted for identity: the business is looked up from the
 * phone-number id / WABA id, not from a team id in the request.
 */

const HEADER = "X-RC-API-KEY";
const TYPES = new Set(["statuses", "inbound", "template_status"]);

function authorized(req: Request): boolean {
  const expected = process.env.RC_API_KEY?.trim();
  if (!expected) return false;
  const provided = req.headers.get(HEADER)?.trim() ?? "";
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return provided.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request): Promise<Response> {
  if (!process.env.RC_API_KEY?.trim()) {
    return NextResponse.json({ error: "RC_API_KEY is not configured." }, { status: 503 });
  }
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const ev = body as Partial<WaEvent> | null;
  if (!ev || typeof ev.type !== "string" || !TYPES.has(ev.type)) {
    return NextResponse.json({ error: "Unknown event type." }, { status: 400 });
  }
  try {
    const result = await handleWhatsAppEvent(ev as WaEvent);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    // 500 so the worker can retry; never echo internals.
    console.error("whatsapp_event_failed", { type: ev.type, error: e instanceof Error ? e.message : String(e) });
    return NextResponse.json({ error: "Failed to process the event." }, { status: 500 });
  }
}

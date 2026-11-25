import { NextResponse } from "next/server";

import { offerSlots } from "@/lib/booking/intake";

import { isAuthorized, UUID_RE } from "../_auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "What times can you offer?" — the read half of chat booking.
 *
 * The chat worker calls this when a visitor asks about availability. It returns
 * only slots the business could actually honour right now: the booking gate,
 * resource eligibility and the notice/horizon policy have all been applied, so
 * whatever comes back is safe for the AI to say out loud.
 *
 * That is the point of computing the list here rather than letting the model
 * reason about a schedule: the AI can only offer what it is handed, so a paused
 * doctor or a slot inside the minimum-notice window is never mentioned at all.
 *
 * Auth: RC_API_KEY. The teamId comes from the worker, which resolved it from
 * the widget token; nothing in the body is trusted beyond being well-formed.
 */
export async function POST(req: Request): Promise<Response> {
  if (!process.env.RC_API_KEY?.trim()) {
    return NextResponse.json(
      { error: "RC_API_KEY is not configured." },
      { status: 503 },
    );
  }
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const teamId = typeof body.teamId === "string" ? body.teamId.trim() : "";
  if (!UUID_RE.test(teamId)) {
    return NextResponse.json({ error: "teamId is required." }, { status: 400 });
  }

  const resourceId =
    typeof body.resourceId === "string" && UUID_RE.test(body.resourceId.trim())
      ? body.resourceId.trim()
      : null;

  // "Anything on Tuesday?" — the worker sends the day it parsed; the clinic's
  // own zone decides which instant that is (offerSlots resolves it per calendar).
  const requestedDay =
    body.requestedDay && typeof body.requestedDay === "object"
      ? {
          weekday:
            typeof (body.requestedDay as { weekday?: unknown }).weekday === "number"
              ? ((body.requestedDay as { weekday: number }).weekday as number)
              : null,
          dayOffset:
            typeof (body.requestedDay as { dayOffset?: unknown }).dayOffset === "number"
              ? ((body.requestedDay as { dayOffset: number }).dayOffset as number)
              : null,
          weekOffset:
            typeof (body.requestedDay as { weekOffset?: unknown }).weekOffset === "number"
              ? ((body.requestedDay as { weekOffset: number }).weekOffset as number)
              : null,
        }
      : null;

  const result = await offerSlots({
    teamId,
    resourceId,
    specialty: typeof body.specialty === "string" ? body.specialty : null,
    days: typeof body.days === "number" ? body.days : undefined,
    limitPerResource:
      typeof body.limit === "number" ? body.limit : undefined,
    requestedDay,
  });

  if (!result.ok) {
    // 200 with ok:false, not an HTTP error: "we have no times" is a normal
    // conversational outcome carrying a sentence for the customer, not a fault
    // the worker should retry or log as broken.
    return NextResponse.json({
      ok: false,
      reason: result.reason,
      code: result.code,
    });
  }

  return NextResponse.json({ ok: true, resources: result.resources });
}

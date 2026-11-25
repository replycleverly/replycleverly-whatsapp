import { after, NextResponse } from "next/server";

import { confirmBooking, releaseHold } from "@/lib/booking/intake";
import { notifyBookingEvent } from "@/lib/booking/notify";

import { isAuthorized, UUID_RE } from "../_auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Turn a hold into a real appointment, or give it back.
 *
 * This is the moment a promise is made to a patient, so it is the moment the
 * details are attached — name, email, phone, collected in chat. A hold that
 * lapsed while the customer was typing is refused rather than resurrected: its
 * slot has already gone back on the market and may now belong to somebody
 * else. The worker re-offers instead.
 *
 * `release: true` cancels the hold instead — the customer said no, and the slot
 * should go back immediately rather than waiting out the sweeper.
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
  const appointmentId =
    typeof body.appointmentId === "string" ? body.appointmentId.trim() : "";

  if (!UUID_RE.test(teamId) || !UUID_RE.test(appointmentId)) {
    return NextResponse.json(
      { error: "teamId and appointmentId are required." },
      { status: 400 },
    );
  }

  if (body.release === true) {
    await releaseHold(teamId, appointmentId);
    return NextResponse.json({ ok: true, released: true });
  }

  const result = await confirmBooking({
    teamId,
    appointmentId,
    patientName: asText(body.patientName),
    patientEmail: asText(body.patientEmail),
    patientPhone: asText(body.patientPhone),
    notes: asText(body.notes),
    contactId:
      typeof body.contactId === "string" && UUID_RE.test(body.contactId.trim())
        ? body.contactId.trim()
        : null,
  });

  if (result.ok) {
    after(() => notifyBookingEvent({ teamId, appointmentId, event: "confirmed" }));
  }
  return NextResponse.json(result);
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

import { after, NextResponse } from "next/server";

import { rescheduleCustomerAppointment } from "@/lib/booking/intake";
import { notifyBookingEvent } from "@/lib/booking/notify";

import { readBookingRequest, textField, uuidField } from "../_request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Move a booking to a time the customer picked from an offer. `startsAt` MUST
 * be an instant that came back from /slots — the calendar is re-derived and
 * anything else is refused, exactly as /hold does.
 *
 * Auth: RC_API_KEY. `ok: false` with a customer-facing reason is a normal
 * outcome (the time was just taken, the business stopped taking bookings).
 */
export async function POST(req: Request): Promise<Response> {
  const request = await readBookingRequest(req);
  if (!request.ok) return request.response;
  const { body, teamId } = request;

  const appointmentId = uuidField(body, "appointmentId");
  const startsAt = textField(body, "startsAt");
  if (!appointmentId || !startsAt) {
    return NextResponse.json({ error: "appointmentId and startsAt are required." }, { status: 400 });
  }

  const result = await rescheduleCustomerAppointment({
    teamId,
    appointmentId,
    startsAt,
    conversationId: uuidField(body, "conversationId"),
  });
  if (result.ok) {
    after(() =>
      notifyBookingEvent({ teamId, appointmentId: result.appointmentId, previousAppointmentId: appointmentId, event: "rescheduled" }),
    );
  }
  return NextResponse.json(result);
}

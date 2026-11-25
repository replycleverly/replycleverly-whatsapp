import { after, NextResponse } from "next/server";

import { cancelCustomerAppointment } from "@/lib/booking/intake";
import { notifyBookingEvent } from "@/lib/booking/notify";

import { readBookingRequest, uuidField } from "../_request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cancel a booking the customer asked to cancel in chat. The worker only ever
 * sends an id that /lookup handed back for this customer, and the row must
 * still be live — anything else is reported, not guessed at.
 *
 * Auth: RC_API_KEY.
 */
export async function POST(req: Request): Promise<Response> {
  const request = await readBookingRequest(req);
  if (!request.ok) return request.response;
  const { body, teamId } = request;

  const appointmentId = uuidField(body, "appointmentId");
  if (!appointmentId) {
    return NextResponse.json({ error: "appointmentId is required." }, { status: 400 });
  }

  const result = await cancelCustomerAppointment({ teamId, appointmentId });
  if (result.ok) {
    // After the response: the customer is waiting on this turn, the owner is not.
    after(() => notifyBookingEvent({ teamId, appointmentId, event: "cancelled" }));
  }
  return NextResponse.json(result);
}

import { NextResponse } from "next/server";

import { findCustomerAppointments } from "@/lib/booking/intake";

import { readBookingRequest, textField, uuidField } from "../_request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Which booking is the customer talking about?" — the read half of managing
 * an existing appointment from chat. Returns the customer's live, upcoming
 * bookings matched by any identity the worker has: this conversation's
 * contact, the visitor id, or a phone / email they typed.
 *
 * Auth: RC_API_KEY. Never errors on "nobody matched" — an empty list is the
 * ordinary answer, and the worker asks the customer for more to go on.
 */
export async function POST(req: Request): Promise<Response> {
  const request = await readBookingRequest(req);
  if (!request.ok) return request.response;
  const { body, teamId } = request;

  const appointments = await findCustomerAppointments({
    teamId,
    contactId: uuidField(body, "contactId"),
    visitorId: textField(body, "visitorId"),
    phone: textField(body, "phone"),
    email: textField(body, "email"),
  });

  return NextResponse.json({ ok: true, appointments });
}

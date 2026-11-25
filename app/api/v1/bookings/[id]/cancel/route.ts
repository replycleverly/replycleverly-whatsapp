import { after } from "next/server";

import { cancelCustomerAppointment } from "@/lib/booking/intake";
import { notifyBookingEvent } from "@/lib/booking/notify";

import { authenticateBookingRequest, json, preflight, UUID_RE, refusal } from "../../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public API: cancel a booking.
 *
 *   POST /api/v1/bookings/{id}/cancel
 *
 * Not gated by the booking switch — a business that has stopped taking
 * bookings must still let one be given back. Only a live booking in the key's
 * business moves; anything else is 404 not_found.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateBookingRequest(request);
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ error: "Booking id must be a uuid." }, 400);

  const result = await cancelCustomerAppointment({
    teamId: auth.teamId,
    appointmentId: id,
    reason: "Cancelled through the API",
    actor: { type: "api", apiKeyId: auth.keyId },
  });
  if (!result.ok) return refusal(result);

  const teamId = auth.teamId;
  after(() => notifyBookingEvent({ teamId, appointmentId: id, event: "cancelled" }));
  return json({ ok: true, booking: { id, status: "cancelled" } });
}

export const OPTIONS = preflight;

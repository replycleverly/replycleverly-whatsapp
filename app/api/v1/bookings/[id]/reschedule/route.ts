import { after } from "next/server";

import { rescheduleCustomerAppointment } from "@/lib/booking/intake";
import { notifyBookingEvent } from "@/lib/booking/notify";

import { authenticateBookingRequest, json, preflight, readJson, refusal, text, UUID_RE } from "../../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public API: move a booking to another time with the same person.
 *
 *   POST /api/v1/bookings/{id}/reschedule   { startsAt }
 *
 * `startsAt` must come from GET /api/v1/bookings/availability?resourceId=….
 * The old booking is cancelled and the new one written in one transaction, so
 * a refused move leaves the original untouched. The response carries the NEW
 * booking id; the old id is cancelled.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateBookingRequest(request);
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ error: "Booking id must be a uuid." }, 400);

  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const startsAt = text(parsed.body, "startsAt");
  if (!startsAt || Number.isNaN(new Date(startsAt).getTime())) {
    return json({ error: "startsAt (ISO 8601) is required." }, 400);
  }

  const result = await rescheduleCustomerAppointment({
    teamId: auth.teamId,
    appointmentId: id,
    startsAt,
    reason: "Rescheduled through the API",
    actor: { type: "api", apiKeyId: auth.keyId },
  });
  if (!result.ok) return refusal(result);

  const teamId = auth.teamId;
  after(() =>
    notifyBookingEvent({ teamId, appointmentId: result.appointmentId, previousAppointmentId: id, event: "rescheduled" }),
  );
  return json({
    ok: true,
    previousBookingId: id,
    booking: {
      id: result.appointmentId,
      status: "confirmed",
      resourceName: result.resourceName,
      startsAt: result.startsAt,
      endsAt: result.endsAt,
      timezone: result.timezone,
    },
  });
}

export const OPTIONS = preflight;

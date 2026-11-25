import { after } from "next/server";

import { bookAppointment, findCustomerAppointments } from "@/lib/booking/intake";
import { notifyBookingEvent } from "@/lib/booking/notify";

import { authenticateBookingRequest, json, preflight, readJson, refusal, text, UUID_RE } from "./_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Public API: book an appointment from an external system.
 *
 *   POST /api/v1/bookings
 *   { resourceId, startsAt, patientName, patientPhone?, patientEmail?, notes? }
 *
 * `startsAt` must be a slot from GET /api/v1/bookings/availability; the
 * calendar is re-derived and anything else is refused. A name and a phone or
 * email are required — the same minimum a chat booking needs. The booking is
 * confirmed immediately and the usual booking emails go out.
 *
 * Refusals are `{ ok: false, error, code }` with a matching status: 409
 * slot_taken, 422 outside_availability / too_soon / too_far, 403
 * team_disabled, 404 no_resource, 503 unavailable.
 */
export async function POST(request: Request) {
  const auth = await authenticateBookingRequest(request);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const { body } = parsed;

  const resourceId = text(body, "resourceId");
  const startsAt = text(body, "startsAt");
  const patientName = text(body, "patientName", 200);
  const patientPhone = text(body, "patientPhone", 40);
  const patientEmail = text(body, "patientEmail", 320);

  if (!resourceId || !UUID_RE.test(resourceId) || !startsAt) {
    return json({ error: "resourceId (uuid) and startsAt are required." }, 400);
  }
  if (Number.isNaN(new Date(startsAt).getTime())) {
    return json({ error: "startsAt must be an ISO 8601 timestamp." }, 400);
  }
  if (!patientName || (!patientPhone && !patientEmail)) {
    return json({ error: "patientName and a patientPhone or patientEmail are required." }, 400);
  }
  if (patientEmail && !EMAIL_RE.test(patientEmail)) {
    return json({ error: "patientEmail is not a valid email address." }, 400);
  }

  const result = await bookAppointment({
    teamId: auth.teamId,
    resourceId,
    startsAt,
    patientName,
    patientPhone,
    patientEmail,
    notes: text(body, "notes", 2000),
    apiKeyId: auth.keyId,
  });
  if (!result.ok) return refusal(result);

  const teamId = auth.teamId;
  after(() => notifyBookingEvent({ teamId, appointmentId: result.appointmentId, event: "confirmed" }));
  return json(
    {
      ok: true,
      booking: {
        id: result.appointmentId,
        status: "confirmed",
        resourceId,
        resourceName: result.resourceName,
        startsAt: result.startsAt,
        endsAt: result.endsAt,
        timezone: result.timezone,
      },
    },
    201,
  );
}

/**
 * Public API: a customer's upcoming bookings, matched by the phone or email
 * they booked with — how an external system finds the id to cancel or move.
 *
 *   GET /api/v1/bookings?phone=…  or  ?email=…
 */
export async function GET(request: Request) {
  const auth = await authenticateBookingRequest(request);
  if (!auth.ok) return auth.response;

  const params = new URL(request.url).searchParams;
  const phone = params.get("phone")?.trim() || null;
  const email = params.get("email")?.trim() || null;
  if (!phone && !email) {
    return json({ error: "Provide a phone or email query parameter." }, 400);
  }

  const found = await findCustomerAppointments({ teamId: auth.teamId, phone, email });
  return json({
    ok: true,
    bookings: found
      .filter((item) => item.status === "confirmed")
      .map((item) => ({
        id: item.appointmentId,
        status: item.status,
        resourceId: item.resourceId,
        resourceName: item.resourceName,
        specialty: item.specialty,
        startsAt: item.startsAt,
        endsAt: item.endsAt,
        timezone: item.timezone,
        patientName: item.patientName,
      })),
  });
}

export const OPTIONS = preflight;

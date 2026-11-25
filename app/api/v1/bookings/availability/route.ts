import { offerSlots } from "@/lib/booking/intake";

import { authenticateBookingRequest, json, preflight, refusal, UUID_RE } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public API: the times this business can take a booking, per bookable person.
 *
 *   GET /api/v1/bookings/availability?resourceId=&specialty=&days=&limit=
 *
 * Only slots the business could honour right now come back — the booking
 * switches, resource eligibility and the notice/horizon policy are already
 * applied — so any `startsAt` returned can be sent to POST /api/v1/bookings.
 * Authenticate with `Authorization: Bearer rc_live_…`.
 */
export async function GET(request: Request) {
  const auth = await authenticateBookingRequest(request);
  if (!auth.ok) return auth.response;

  const params = new URL(request.url).searchParams;
  const resourceId = params.get("resourceId")?.trim() || null;
  if (resourceId && !UUID_RE.test(resourceId)) {
    return json({ error: "resourceId must be a uuid." }, 400);
  }
  const days = Number(params.get("days"));
  const limit = Number(params.get("limit"));

  const result = await offerSlots({
    teamId: auth.teamId,
    resourceId,
    specialty: params.get("specialty")?.trim() || null,
    days: Number.isFinite(days) && days > 0 ? days : undefined,
    limitPerResource: Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 50) : 10,
  });
  if (!result.ok) return refusal(result);

  return json({
    ok: true,
    resources: result.resources.map((resource) => ({
      resourceId: resource.resourceId,
      name: resource.displayName,
      specialty: resource.specialty,
      timezone: resource.timezone,
      slots: resource.slots.map((slot) => ({ startsAt: slot.startsAt, endsAt: slot.endsAt })),
    })),
  });
}

export const OPTIONS = preflight;

import { NextResponse } from "next/server";

import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { teams } from "@/lib/db/schema";
import { authenticateApiKey } from "@/lib/integrations/api-auth";
import {
  ADMIN_SUSPENDED_STATUS,
  TEAM_SUSPENDED_BY_ADMIN_MESSAGE,
} from "@/lib/team/suspension-message";

/**
 * Shared preamble for the public booking API (`/api/v1/bookings/*`).
 *
 * An API key is scoped to ONE team, so the team always comes from the key and
 * never from the request — an external system can only book into the business
 * that issued its key. Everything past this point runs the same booking rules
 * as chat (lib/booking/intake.ts): the booking switches, resource eligibility,
 * the notice/horizon policy and the exclusion constraint.
 */

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, x-api-key, Content-Type",
};

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: CORS });
}

export function preflight() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The key's team, when the key is valid and the business may be served. */
export async function authenticateBookingRequest(
  request: Request,
): Promise<{ ok: true; teamId: string; keyId: string } | { ok: false; response: Response }> {
  if (!isDbConfigured()) {
    return { ok: false, response: json({ error: "Service unavailable." }, 503) };
  }
  const auth = await authenticateApiKey(request);
  if (!auth) {
    return { ok: false, response: json({ error: "Invalid or missing API key." }, 401) };
  }

  // `status` is the platform's switch (the admin app suspends a business with
  // it); `is_active` is the tenant's own. Selected rather than filtered on so
  // a suspended business gets the reason instead of a bare "not found".
  const [team] = await getDb()
    .select({ id: teams.id, status: teams.status })
    .from(teams)
    .where(and(eq(teams.id, auth.teamId), eq(teams.isActive, true), eq(teams.isDeleted, false)))
    .limit(1);
  if (!team) {
    return { ok: false, response: json({ error: "No active business found for this API key." }, 404) };
  }
  if (team.status !== "ACTIVE") {
    return {
      ok: false,
      response: json(
        {
          error:
            team.status === ADMIN_SUSPENDED_STATUS
              ? TEAM_SUSPENDED_BY_ADMIN_MESSAGE
              : "This business is not available.",
        },
        403,
      ),
    };
  }
  return { ok: true, teamId: team.id, keyId: auth.keyId };
}

/**
 * A booking rule said no. The reason is the customer-facing sentence the chat
 * would have said; the code is stable for machines. Mapped onto an HTTP
 * status so a caller can branch without parsing either.
 */
export function refusal(result: { reason: string; code: string }) {
  const status =
    {
      slot_taken: 409,
      outside_availability: 422,
      too_soon: 422,
      too_far: 422,
      team_disabled: 403,
      platform_disabled: 503,
      not_found: 404,
      no_resource: 404,
      resource_inactive: 404,
      calendar_inactive: 404,
      no_calendar: 404,
      unavailable: 503,
    }[result.code] ?? 422;
  return json({ ok: false, error: result.reason, code: result.code }, status);
}

export async function readJson(
  request: Request,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  try {
    const body = (await request.json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return { ok: true, body: body as Record<string, unknown> };
  } catch {
    return { ok: false, response: json({ error: "Invalid JSON body." }, 400) };
  }
}

export function text(body: Record<string, unknown>, key: string, max = 500): string | null {
  const value = body[key];
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

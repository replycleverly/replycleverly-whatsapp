import { NextResponse } from "next/server";

import { holdSlot } from "@/lib/booking/intake";

import { isAuthorized, UUID_RE } from "../_auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Hold this time while they decide" — called when a visitor picks a slot.
 *
 * Writes a `hold`, not a confirmation. The slot comes off the market so a
 * second visitor cannot take it mid-conversation, but nobody has been promised
 * anything until /confirm. An abandoned chat costs the clinic a few minutes of
 * one slot, which the holds sweeper then returns.
 *
 * `startsAt` must be an instant the offer step actually produced; the server
 * re-derives the grid and refuses anything else, so a composed or hallucinated
 * time cannot become a hold.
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
  const resourceId =
    typeof body.resourceId === "string" ? body.resourceId.trim() : "";
  const startsAt = typeof body.startsAt === "string" ? body.startsAt.trim() : "";

  if (!UUID_RE.test(teamId) || !UUID_RE.test(resourceId) || !startsAt) {
    return NextResponse.json(
      { error: "teamId, resourceId and startsAt are required." },
      { status: 400 },
    );
  }

  const result = await holdSlot({
    teamId,
    resourceId,
    startsAt,
    conversationId:
      typeof body.conversationId === "string" &&
      UUID_RE.test(body.conversationId.trim())
        ? body.conversationId.trim()
        : null,
    contactId:
      typeof body.contactId === "string" && UUID_RE.test(body.contactId.trim())
        ? body.contactId.trim()
        : null,
  });

  return NextResponse.json(result);
}

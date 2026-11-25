import { NextResponse } from "next/server";

import { settleConversationEndedInvitation } from "@/lib/questionnaires/invitations";

import { readBookingRequest, textField, uuidField } from "../../booking/_request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The worker reports whether the message from /conversation-ended reached the
 * customer, so "sent" only ever counts links that went out.
 *
 * Auth: RC_API_KEY.
 */
export async function POST(req: Request): Promise<Response> {
  const request = await readBookingRequest(req);
  if (!request.ok) return request.response;
  const { body, teamId } = request;

  const invitationId = uuidField(body, "invitationId");
  if (!invitationId) {
    return NextResponse.json({ error: "invitationId is required." }, { status: 400 });
  }

  const settled = await settleConversationEndedInvitation(
    teamId,
    invitationId,
    body.delivered === true,
    textField(body, "error"),
  );
  return NextResponse.json({ ok: settled });
}

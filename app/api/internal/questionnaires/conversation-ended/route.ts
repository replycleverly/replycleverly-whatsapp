import { NextResponse } from "next/server";

import { prepareConversationEndedQuestionnaire } from "@/lib/questionnaires/invitations";

import { readBookingRequest, uuidField } from "../../booking/_request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The chat worker is winding down a conversation the AI handled alone and
 * asks whether to send the "conversation ended" questionnaire. Every rule
 * (automation on, both switches on, questionnaire published, private chat,
 * once per conversation) runs here, in lib/questionnaires — the worker only
 * delivers the message it is handed and reports back through /settle.
 *
 * Auth: RC_API_KEY (the same worker key as /api/internal/booking/*).
 */
export async function POST(req: Request): Promise<Response> {
  const request = await readBookingRequest(req);
  if (!request.ok) return request.response;
  const { body, teamId } = request;

  const conversationId = uuidField(body, "conversationId");
  if (!conversationId) {
    return NextResponse.json({ error: "conversationId is required." }, { status: 400 });
  }

  return NextResponse.json(
    await prepareConversationEndedQuestionnaire(teamId, conversationId),
  );
}

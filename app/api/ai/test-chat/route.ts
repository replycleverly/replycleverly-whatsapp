import { NextResponse } from "next/server";

import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";
import {
  fetchWorkerAnswer,
  isWorkerAnswerConfigured,
} from "@/lib/ai/worker-answer";

type TestChatHistoryEntry = {
  role?: string;
  content?: string;
};

type TestChatRequest = {
  message?: string;
  history?: TestChatHistoryEntry[];
};

/**
 * Authenticated, EPHEMERAL test-chat endpoint for the AI Agent wizard.
 *
 * The owner uses the interactive widget in the Knowledge Base step to try out
 * their AI's responses. It calls the SAME engine the live embeddable widget runs
 * — the rc-widget-websocket worker's stateless `/ai/answer` endpoint (server-to-
 * server, RC_API_KEY) — so the preview mirrors production exactly (identical
 * retrieval, offers, and offer-card markup). The worker persists NOTHING for
 * this path and NEVER escalates to a human agent: it just answers the question.
 */
export async function POST(req: Request) {
  const ctx = await resolveActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (!(await hasPermissionSlug("ai_setup.view"))) {
    return NextResponse.json(
      { error: "You do not have permission to perform this action." },
      { status: 403 },
    );
  }

  if (!isWorkerAnswerConfigured()) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  let payload: TestChatRequest;
  try {
    payload = (await req.json()) as TestChatRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const message = payload.message?.trim();
  if (!message) {
    return NextResponse.json({ error: "Missing message." }, { status: 400 });
  }

  // Normalise the short history into the engine's role shape, dropping anything
  // malformed. Cap to the last 10 turns to keep the context small.
  const history = (Array.isArray(payload.history) ? payload.history : [])
    .map((entry) => {
      const role = entry.role === "assistant" ? "assistant" : "user";
      const content = typeof entry.content === "string" ? entry.content : "";
      return { role, content } as const;
    })
    .filter((entry) => entry.content.trim().length > 0)
    .slice(-10);

  // The worker runs the answer statelessly: no conversation/message/contact
  // rows, no credits billed, and no escalation for this internal test path.
  const result = await fetchWorkerAnswer({
    teamId: ctx.teamId,
    message,
    history,
    // This route backs only the AI Agent page's live preview, where the owner
    // is testing their own AI — never ask the "customer" for contact details.
    skipDataCollection: true,
  });

  const replyText =
    result?.reply && result.reply.trim()
      ? result.reply
      : "Sorry, I hit a snag generating a reply just now. Please try again in a moment.";

  // Shape kept backward-compatible with the preview UI. escalated is always null
  // here (the test path never escalates); outOfCredits is always false (internal
  // testing is not billed).
  return NextResponse.json({
    reply: replyText,
    outOfCredits: false,
    escalated: null,
  });
}

import { NextResponse } from "next/server";

import {
  fetchWorkerAnswer,
  isWorkerAnswerConfigured,
  type WorkerAnswerHistoryEntry,
} from "@/lib/ai/worker-answer";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import { hasPermissionSlug } from "@/lib/access/route-guard";

type DraftReplyHistoryEntry = {
  role?: string;
  content?: string;
};

type DraftReplyRequest = {
  conversationId?: string;
  message?: string;
  history?: DraftReplyHistoryEntry[];
};

const FRIENDLY_FALLBACK =
  "I couldn't draft a reply right now. Please try again in a moment, or write " +
  "your reply manually.";

/**
 * Authenticated AI customer-reply DRAFTER for the Conversations composer's
 * "AI Assist" button. Given the latest inbound customer message (and optional
 * recent history), it asks the answer engine to produce a suggested reply the
 * agent can edit before sending.
 *
 * Uses the widget worker's stateless `/ai/answer` endpoint — the SINGLE answer
 * engine (same retrieval, prompt, and model as the live widget). That path is
 * side-effect free by design: drafts persist nothing, bill no credits, and
 * never escalate.
 *
 * Best-effort: any failure returns a friendly message with HTTP 200 so the
 * composer UI never sees a 500.
 */
export async function POST(req: Request) {
  const ctx = await resolveActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (!(await hasPermissionSlug("conversations.manage"))) {
    return NextResponse.json(
      { error: "You do not have permission to perform this action." },
      { status: 403 },
    );
  }

  let payload: DraftReplyRequest;
  try {
    payload = (await req.json()) as DraftReplyRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const message = payload.message?.trim();
  if (!message) {
    return NextResponse.json({ error: "Missing message." }, { status: 400 });
  }

  const history: WorkerAnswerHistoryEntry[] = (
    Array.isArray(payload.history) ? payload.history : []
  )
    .map((entry) => {
      const role = entry.role === "assistant" ? "assistant" : "user";
      const content = typeof entry.content === "string" ? entry.content : "";
      return { role, content } as const;
    })
    .filter((entry) => entry.content.trim().length > 0)
    .slice(-10);

  if (!isWorkerAnswerConfigured()) {
    return NextResponse.json({ reply: FRIENDLY_FALLBACK });
  }

  try {
    const result = await fetchWorkerAnswer({
      teamId: ctx.teamId,
      message,
      history,
    });

    const reply = result?.reply?.trim();
    return NextResponse.json({
      reply: reply && reply.length > 0 ? reply : FRIENDLY_FALLBACK,
    });
  } catch {
    return NextResponse.json({ reply: FRIENDLY_FALLBACK });
  }
}

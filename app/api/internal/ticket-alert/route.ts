import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { dispatchTicketRaisedNotifications } from "@/lib/customer-service/ticket-alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Internal "ticket raised → send the emails" endpoint: the internal team alert
 * AND the customer's "Ticket Created" template.
 *
 * The chat worker (workers/rc-widget-websocket) creates AI-escalation tickets,
 * but these emails go over the business's OWN SMTP — nodemailer, plus the
 * password from Supabase Vault — which a Cloudflare Worker cannot do. So the
 * worker posts here after inserting the ticket, and this route performs the
 * sends. The response tells the worker whether the customer was emailed, so it
 * can skip its own hardcoded fallback notice.
 *
 * Auth: the same shared secret the dashboard uses when calling the worker
 * (`RC_API_KEY`, header `X-RC-API-KEY`). Refuses to run when it is unset, so it
 * can never be triggered anonymously.
 *
 * The body carries ONLY ids. Recipients, the enable/disable toggles, the
 * templates and all email content are re-read from the DB by
 * dispatchTicketRaisedNotifications, so a leaked key cannot be used to mail
 * arbitrary text to arbitrary addresses.
 */

const RC_API_KEY_HEADER = "X-RC-API-KEY";

function isAuthorized(req: Request): boolean {
  const expected = process.env.RC_API_KEY?.trim();
  if (!expected) return false;

  const provided = req.headers.get(RC_API_KEY_HEADER)?.trim() ?? "";
  if (!provided) return false;

  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const payload = (body ?? {}) as { teamId?: unknown; ticketId?: unknown };
  const teamId = typeof payload.teamId === "string" ? payload.teamId.trim() : "";
  const ticketId =
    typeof payload.ticketId === "string" ? payload.ticketId.trim() : "";

  if (!UUID_RE.test(teamId) || !UUID_RE.test(ticketId)) {
    return NextResponse.json(
      { error: "teamId and ticketId must be UUIDs." },
      { status: 400 },
    );
  }

  const result = await dispatchTicketRaisedNotifications({ teamId, ticketId });

  // A skip is a valid outcome (alerts off, template off, no recipient, no
  // SMTP), not a failure — the worker logs it and moves on. `customerEmailed`
  // is lifted to the top level because that is the one field the worker acts
  // on: it suppresses its own fallback notice to the visitor.
  //
  // "already_sent" counts as emailed: the question the worker is asking is
  // "has this customer been told about this ticket?", so a duplicate dispatch
  // (retry, repeated alarm) must not produce the fallback on top of the
  // template email that already went out.
  const customerEmailed =
    "customer" in result &&
    (("sent" in result.customer && result.customer.sent === true) ||
      ("skipped" in result.customer &&
        result.customer.skipped === "already_sent"));

  return NextResponse.json({ ...result, customerEmailed }, { status: 200 });
}

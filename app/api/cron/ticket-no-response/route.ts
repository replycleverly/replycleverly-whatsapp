import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";

import {
  mergeEmailTemplates,
  renderEmailTemplate,
  templateBodyToHtml,
  templateFirstName,
} from "@/lib/customer-service/email-templates";
import { getDb, isDbConfigured } from "@/lib/db";
import { tickets } from "@/lib/db/schema";
import { sendTeamEmail } from "@/lib/email/send";
import { getTeamTicketClosingReasons } from "@/lib/ticket-closing-reasons/queries";
import { setTicketAuditContext } from "@/lib/tickets/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * "Could Not Reach" cron endpoint.
 *
 * Finds OPEN/PENDING tickets whose customer has not replied for N days
 * (TICKET_NO_RESPONSE_DAYS, default 3) and, for teams that have the Customer
 * Service "Could Not Reach" email template enabled + SMTP configured, emails
 * the customer that template via the business's own SMTP. Optionally closes
 * the ticket afterwards (TICKET_NO_RESPONSE_AUTOCLOSE, default on).
 *
 * Idempotent: once sent, the ticket's metadata carries `couldNotReachSentAt`
 * and it is never picked up again. Emails are only sent when SMTP actually
 * delivers, so a team that has not configured SMTP is retried on the next run.
 *
 * Run it ONCE PER DAY. Any scheduler works (same contract as
 * /api/cron/billing):
 *   - Cloudflare Worker Cron Trigger looping the batched form (?limit=N)
 *   - Vercel Cron: { "crons": [{ "path": "/api/cron/ticket-no-response", "schedule": "0 4 * * *" }] }
 *   - Supabase pg_cron + pg_net http POST to this URL
 *   - Any external cron hitting it with the secret
 *
 * Auth: `Authorization: Bearer $CRON_SECRET` (or `?secret=`). Refuses to run
 * when CRON_SECRET is unset so it can never be publicly triggered.
 */

const DEFAULT_NO_RESPONSE_DAYS = 3;
const DEFAULT_LIMIT = 200;

type CandidateRow = {
  ticket_id: string;
  team_id: string;
  reference: string | null;
  ticket_metadata: Record<string, unknown> | null;
  contact_name: string | null;
  contact_email: string | null;
  conv_guest_email: string | null;
  cs_config: unknown;
  email_templates: unknown;
  team_name: string | null;
};

async function handle(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured." },
      { status: 503 },
    );
  }

  const url = new URL(req.url);
  const provided =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    url.searchParams.get("secret")?.trim() ||
    "";
  const a = Buffer.from(secret);
  const b = Buffer.from(provided);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!isDbConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured." },
      { status: 503 },
    );
  }

  const configuredDays = Number(process.env.TICKET_NO_RESPONSE_DAYS);
  const days =
    Number.isFinite(configuredDays) && configuredDays > 0
      ? Math.floor(configuredDays)
      : DEFAULT_NO_RESPONSE_DAYS;
  const autoClose =
    (process.env.TICKET_NO_RESPONSE_AUTOCLOSE ?? "true")
      .trim()
      .toLowerCase() !== "false";

  const rawLimit = Number(url.searchParams.get("limit"));
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), 500)
      : DEFAULT_LIMIT;

  const db = getDb();

  // Candidate tickets: open/pending, not deleted, never sent a could-not-reach
  // email, linked to a conversation whose last CUSTOMER (sender_type 'user')
  // message — or creation, if none — is older than the no-response window.
  const rows = (await db.execute(sql`
    select
      t.id as ticket_id,
      t.team_id as team_id,
      t.reference as reference,
      t.metadata as ticket_metadata,
      ct.name as contact_name,
      ct.email as contact_email,
      co.guest_email as conv_guest_email,
      tm.customer_service_config as cs_config,
      tm.email_templates as email_templates,
      tm.name as team_name
    from tickets t
    join teams tm on tm.id = t.team_id
    left join conversations co
      on co.id = coalesce(t.conversation_id, nullif(t.metadata->>'conversationId', '')::uuid)
    left join contacts ct on ct.id = t.contact_id
    where t.status in ('OPEN', 'PENDING')
      and t.is_deleted = false
      and (t.metadata->>'couldNotReachSentAt') is null
      and co.id is not null
      and coalesce(
            (
              select max(m.created_at) from messages m
               where m.conversation_id = co.id
                 and m.sender_type = 'user'
                 and m.is_internal = false
            ),
            co.created_at
          ) < now() - make_interval(days => ${days})
    order by t.created_at asc
    limit ${limit}
  `)) as unknown as CandidateRow[];

  let processed = 0;
  let emailed = 0;
  let closed = 0;
  let skippedDisabled = 0;
  let skippedNoRecipient = 0;
  let skippedSmtp = 0;

  // Cache the team's "No response" closing reason id for auto-close.
  const noResponseReasonByTeam = new Map<string, string | null>();

  for (const row of rows) {
    processed++;

    // Templates come from teams.email_templates, falling back to the legacy
    // cs_config key for teams the migration's strip step has not reached.
    const template = mergeEmailTemplates(
      row.email_templates,
      row.cs_config,
    ).couldNotReach;
    if (!template.enabled) {
      skippedDisabled++;
      continue;
    }

    const metaGuestEmail =
      typeof row.ticket_metadata?.guestEmail === "string"
        ? (row.ticket_metadata.guestEmail as string)
        : null;
    const recipient =
      row.contact_email?.trim() ||
      row.conv_guest_email?.trim() ||
      metaGuestEmail?.trim() ||
      "";
    if (!recipient) {
      skippedNoRecipient++;
      continue;
    }

    const vars = {
      ticketId: row.reference ?? row.ticket_id,
      customerName: templateFirstName(row.contact_name),
      supportTeamName: row.team_name ?? "Support Team",
      resolutionNote: "",
    };
    const subject = renderEmailTemplate(template.subject, vars);
    const body = renderEmailTemplate(template.body, vars);

    const sendResult = await sendTeamEmail(
      row.team_id,
      { to: recipient, subject, text: body, html: templateBodyToHtml(body) },
      { kind: "no_response", ticketId: row.ticket_id },
    );

    // Only mark/close when the email actually went out, so a team that has not
    // configured SMTP yet is retried on the next run instead of silently
    // consuming the ticket.
    if (!sendResult.sent) {
      skippedSmtp++;
      continue;
    }
    emailed++;

    const sentAt = new Date().toISOString();
    let reasonId: string | null = null;
    if (autoClose) {
      if (!noResponseReasonByTeam.has(row.team_id)) {
        const reasons = await getTeamTicketClosingReasons(row.team_id);
        const match = reasons.find(
          (r) => r.label.trim().toLowerCase() === "no response",
        );
        noResponseReasonByTeam.set(row.team_id, match?.id ?? null);
      }
      reasonId = noResponseReasonByTeam.get(row.team_id) ?? null;
    }

    const metadataPatch: Record<string, unknown> = {
      couldNotReachSentAt: sentAt,
      couldNotReachEmailSubject: subject,
      ...(autoClose
        ? { closingReason: "No response — customer could not be reached" }
        : {}),
    };
    const metadataMerge = sql`coalesce(${tickets.metadata}, '{}'::jsonb) || ${JSON.stringify(
      metadataPatch,
    )}::jsonb`;

    await db.transaction(async (tx) => {
      // System action — no human actor for the audit trigger.
      await setTicketAuditContext(tx, { actorId: "" });
      await tx
        .update(tickets)
        .set(
          autoClose
            ? {
                status: "CLOSED",
                resolvedAt: new Date(),
                closingReasonId: reasonId,
                metadata: metadataMerge,
                updatedAt: new Date(),
              }
            : { metadata: metadataMerge, updatedAt: new Date() },
        )
        .where(
          and(eq(tickets.id, row.ticket_id), eq(tickets.teamId, row.team_id)),
        );
    });
    if (autoClose) closed++;
  }

  return NextResponse.json({
    ok: true,
    noResponseDays: days,
    autoClose,
    scanned: rows.length,
    processed,
    emailed,
    closed,
    skipped: {
      templateDisabled: skippedDisabled,
      noRecipient: skippedNoRecipient,
      smtpUnavailable: skippedSmtp,
    },
    done: rows.length < limit,
  });
}

export const GET = handle;
export const POST = handle;

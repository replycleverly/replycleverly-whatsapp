import "server-only";

import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { contacts, conversations, teams, tickets } from "@/lib/db/schema";
import { loadTeamSmtpSettings } from "@/lib/email/config";
import { sendTeamEmail } from "@/lib/email/send";
import {
  renderEmailTemplate,
  templateBodyToHtml,
  templateFirstName,
} from "@/lib/customer-service/email-templates";
import { mergeTicketConfig } from "@/lib/tickets/config";
import { ratingDisplay } from "@/lib/tickets/csat-display";
import type { TicketCsatRatingStyle } from "@/lib/ai-setup/types";

/**
 * Ticket CSAT (post-resolution satisfaction, delivered by EMAIL).
 *
 * Fired once, the first time a ticket becomes RESOLVED or CLOSED, if the
 * business enabled ticket CSAT (teams.ticket_config.csat) and the ticket has a
 * customer email + working SMTP. The email carries five tokenized rating
 * buttons (1–5) that link to the public capture route (app/csat/[ticketId]);
 * status + rating are tracked on the ticket row (csat_status/csat_rating/…).
 *
 * Distinct from the conversation CSAT (lib/conversations/resolve.ts), which
 * fires on chat resolve and is delivered in-chat — both can run for the same
 * customer, by design.
 */

export type TicketCsatRequestOutcome =
  | { sent: true }
  | {
      sent: false;
      skipped:
        | "db_unavailable"
        | "ticket_not_found"
        | "disabled"
        | "already_requested"
        | "no_recipient"
        | "smtp_not_configured"
        | "send_failed";
    };

function appUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "https://app.replycleverly.com"
  );
}

/**
 * Build the five tokenized rating buttons appended below the intro copy,
 * rendered in the tenant's chosen style. Each links to the confirmation page
 * (a GET that never writes — the write happens on the page's POST).
 */
function ratingButtonsHtml(
  ticketId: string,
  token: string,
  style: TicketCsatRatingStyle,
): string {
  const base = `${appUrl()}/csat/${encodeURIComponent(ticketId)}`;
  const buttons = [1, 2, 3, 4, 5]
    .map((n) => {
      const href = `${base}?token=${encodeURIComponent(token)}&rating=${n}`;
      return `<a href="${href}" style="display:inline-block;margin:4px;padding:10px 16px;border:1px solid #d1d5db;border-radius:8px;font-size:18px;font-weight:600;color:#111827;text-decoration:none;">${ratingDisplay(style, n)}</a>`;
    })
    .join("");
  return `<div style="margin-top:16px"><div style="font-size:13px;color:#6b7280;margin-bottom:6px">1 = very poor · 5 = excellent</div>${buttons}</div>`;
}

/** Plain-text fallback listing the rating links (for text-only mail clients). */
function ratingLinksText(
  ticketId: string,
  token: string,
  style: TicketCsatRatingStyle,
): string {
  const base = `${appUrl()}/csat/${encodeURIComponent(ticketId)}`;
  const lines = [1, 2, 3, 4, 5].map(
    (n) =>
      `${n} (${ratingDisplay(style, n)}): ${base}?token=${encodeURIComponent(token)}&rating=${n}`,
  );
  return `\n\nRate your experience (1 = very poor, 5 = excellent):\n${lines.join("\n")}`;
}

/**
 * Send the ticket CSAT email if it hasn't been sent yet. Best-effort and never
 * throws — callers fire it after the resolve/close write commits, and a failure
 * must never roll back the status change.
 */
export async function requestTicketCsat(
  teamId: string,
  ticketId: string,
): Promise<TicketCsatRequestOutcome> {
  if (!isDbConfigured()) return { sent: false, skipped: "db_unavailable" };
  const db = getDb();

  // The ticket is the authorization check: team_id must match.
  const [row] = await db
    .select({
      id: tickets.id,
      reference: tickets.reference,
      csatStatus: tickets.csatStatus,
      contactEmail: contacts.email,
      contactName: contacts.name,
      guestEmail: conversations.guestEmail,
      teamName: teams.name,
      ticketConfig: teams.ticketConfig,
    })
    .from(tickets)
    .innerJoin(teams, eq(teams.id, tickets.teamId))
    .leftJoin(contacts, eq(contacts.id, tickets.contactId))
    .leftJoin(conversations, eq(conversations.id, tickets.conversationId))
    .where(
      and(
        eq(tickets.id, ticketId),
        eq(tickets.teamId, teamId),
        eq(tickets.isDeleted, false),
      ),
    )
    .limit(1);

  if (!row) return { sent: false, skipped: "ticket_not_found" };

  // Idempotent: only the first RESOLVED/CLOSED transition sends. Any non-null
  // status (pending/rated/skipped) means we've already handled this ticket.
  if (row.csatStatus != null) {
    return { sent: false, skipped: "already_requested" };
  }

  const csat = mergeTicketConfig(row.ticketConfig).csat;
  if (!csat.enabled) return { sent: false, skipped: "disabled" };
  const style = csat.ratingStyle;

  const recipient =
    row.contactEmail?.trim() || row.guestEmail?.trim() || "";
  if (!recipient) return { sent: false, skipped: "no_recipient" };

  const smtp = await loadTeamSmtpSettings(teamId);
  if (!(smtp.enabled && smtp.host && smtp.fromEmail)) {
    return { sent: false, skipped: "smtp_not_configured" };
  }

  const token = randomUUID();
  const reference = row.reference ?? ticketId;
  const vars = {
    ticketId: reference,
    customerName: templateFirstName(row.contactName),
    supportTeamName: row.teamName ?? "Support Team",
    resolutionNote: "",
  };
  const subject = renderEmailTemplate(csat.emailSubject, vars);
  const body = renderEmailTemplate(csat.emailBody, vars);
  const html = `${templateBodyToHtml(body)}${ratingButtonsHtml(row.id, token, style)}`;
  const text = `${body}${ratingLinksText(row.id, token, style)}`;

  const result = await sendTeamEmail(teamId, { to: recipient, subject, html, text }, { kind: "csat_request", ticketId });
  if (!result.sent) return { sent: false, skipped: "send_failed" };

  await db
    .update(tickets)
    .set({
      csatStatus: "pending",
      csatToken: token,
      csatRequestedAt: new Date(),
    })
    .where(and(eq(tickets.id, ticketId), eq(tickets.teamId, teamId)));

  return { sent: true };
}

export type TicketCsatContext =
  | { status: "ok"; style: TicketCsatRatingStyle }
  | { status: "already"; style: TicketCsatRatingStyle; rating: number }
  | { status: "invalid" };

/**
 * Validate a capture link (ticket + token) and return the tenant's rating
 * style, so the confirmation page can render the picked rating correctly and
 * detect an already-rated ticket — WITHOUT recording anything (GET is
 * side-effect free; the write only happens on the page's POST).
 */
export async function getTicketCsatContext(
  ticketId: string,
  token: string,
): Promise<TicketCsatContext> {
  if (!isDbConfigured()) return { status: "invalid" };
  const cleanToken = (token ?? "").trim();
  if (!cleanToken) return { status: "invalid" };

  const db = getDb();
  const [row] = await db
    .select({
      csatStatus: tickets.csatStatus,
      csatToken: tickets.csatToken,
      csatRating: tickets.csatRating,
      ticketConfig: teams.ticketConfig,
    })
    .from(tickets)
    .innerJoin(teams, eq(teams.id, tickets.teamId))
    .where(and(eq(tickets.id, ticketId), eq(tickets.isDeleted, false)))
    .limit(1);

  if (!row || !row.csatToken || row.csatToken !== cleanToken) {
    return { status: "invalid" };
  }

  const style = mergeTicketConfig(row.ticketConfig).csat.ratingStyle;
  if (row.csatStatus === "rated" && row.csatRating != null) {
    return { status: "already", style, rating: row.csatRating };
  }
  return { status: "ok", style };
}

export type TicketCsatCaptureResult =
  | { status: "recorded"; rating: number }
  | { status: "already"; rating: number }
  | { status: "invalid" };

/**
 * Record a customer's 1–5 rating from a CSAT email link. Public (no session):
 * authorized solely by the per-ticket token issued when the email was sent.
 * Idempotent — a re-click (or an email client pre-fetch of a different button)
 * never overwrites the first captured rating.
 */
export async function recordTicketCsatRating(
  ticketId: string,
  token: string,
  rating: number,
): Promise<TicketCsatCaptureResult> {
  if (!isDbConfigured()) return { status: "invalid" };
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { status: "invalid" };
  }
  const cleanToken = (token ?? "").trim();
  if (!cleanToken) return { status: "invalid" };

  const db = getDb();
  const [row] = await db
    .select({
      id: tickets.id,
      csatStatus: tickets.csatStatus,
      csatToken: tickets.csatToken,
      csatRating: tickets.csatRating,
    })
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), eq(tickets.isDeleted, false)))
    .limit(1);

  if (!row || !row.csatToken || row.csatToken !== cleanToken) {
    return { status: "invalid" };
  }

  // Already rated → report the existing rating rather than overwrite it.
  if (row.csatStatus === "rated" && row.csatRating != null) {
    return { status: "already", rating: row.csatRating };
  }

  await db
    .update(tickets)
    .set({
      csatRating: rating,
      csatStatus: "rated",
      csatRatedAt: new Date(),
    })
    .where(eq(tickets.id, row.id));

  return { status: "recorded", rating };
}

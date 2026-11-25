import { type NextRequest } from "next/server";

import {
  getTicketCsatContext,
  recordTicketCsatRating,
} from "@/lib/tickets/csat";
import { ratingDisplay } from "@/lib/tickets/csat-display";
import type { TicketCsatRatingStyle } from "@/lib/ai-setup/types";

// Public endpoint hit from a CSAT email link — always evaluated per request.
export const dynamic = "force-dynamic";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Minimal, self-contained themed page (no app chrome/auth). */
function htmlShell(inner: string, status = 200): Response {
  const body = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>Rate your support</title>
</head>
<body style="margin:0;background:#0b1220;color:#e5e7eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px">
    <div style="max-width:460px;width:100%;background:#111827;border:1px solid #1f2937;border-radius:16px;padding:32px;text-align:center">
      ${inner}
    </div>
  </div>
</body>
</html>`;
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function badge(tone: "ok" | "error"): string {
  const accent = tone === "error" ? "#EF4444" : "#22C55E";
  const glyph = tone === "error" ? "!" : "✓";
  return `<div style="width:44px;height:44px;border-radius:999px;background:${accent}1f;border:1px solid ${accent}55;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;color:${accent};font-size:22px">${glyph}</div>`;
}

function ratingGlyph(style: TicketCsatRatingStyle, rating: number): string {
  return `<div style="font-size:34px;margin:8px 0 4px">${escapeHtml(
    ratingDisplay(style, rating),
  )}</div><div style="color:#6b7280;font-size:14px">Your rating: ${rating} / 5</div>`;
}

function invalidPage(): Response {
  return htmlShell(
    `${badge("error")}
     <h1 style="font-size:20px;margin:0 0 8px">This rating link isn't valid</h1>
     <p style="color:#9ca3af;font-size:14px;line-height:1.6;margin:12px 0 0">The link may have expired or already been used. If you still want to share feedback, just reply to our email and we'll pick it up.</p>`,
    400,
  );
}

function alreadyPage(style: TicketCsatRatingStyle, rating: number): Response {
  return htmlShell(
    `${badge("ok")}
     <h1 style="font-size:20px;margin:0 0 8px">You've already rated this — thank you!</h1>
     ${ratingGlyph(style, rating)}
     <p style="color:#9ca3af;font-size:14px;line-height:1.6;margin:12px 0 0">We've recorded your feedback. There's nothing more you need to do.</p>`,
  );
}

/** GET: validate the link and show a CONFIRM page. Never writes. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
): Promise<Response> {
  const { ticketId } = await params;
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const rating = Number(request.nextUrl.searchParams.get("rating") ?? "");

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return invalidPage();
  }

  const ctx = await getTicketCsatContext(ticketId, token);
  if (ctx.status === "invalid") return invalidPage();
  if (ctx.status === "already") return alreadyPage(ctx.style, ctx.rating);

  // Confirm step — a POST form so link-scanners/prefetchers (which only issue
  // GETs) can never submit the rating on the customer's behalf.
  const action = `/csat/${encodeURIComponent(ticketId)}`;
  return htmlShell(
    `<h1 style="font-size:20px;margin:0 0 8px">Confirm your rating</h1>
     ${ratingGlyph(ctx.style, rating)}
     <form method="POST" action="${action}" style="margin-top:20px">
       <input type="hidden" name="token" value="${escapeHtml(token)}" />
       <input type="hidden" name="rating" value="${rating}" />
       <button type="submit" style="display:inline-block;padding:12px 28px;border:0;border-radius:10px;background:#6366f1;color:#fff;font-size:15px;font-weight:600;cursor:pointer">Confirm rating</button>
     </form>
     <p style="color:#6b7280;font-size:13px;line-height:1.6;margin:16px 0 0">Not right? Reopen the email and pick a different score.</p>`,
  );
}

/** POST: the confirm button — records the rating. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
): Promise<Response> {
  const { ticketId } = await params;
  const form = await request.formData();
  const token = String(form.get("token") ?? "");
  const rating = Number(form.get("rating") ?? "");

  const result = await recordTicketCsatRating(ticketId, token, rating);
  if (result.status === "invalid") return invalidPage();

  const ctx = await getTicketCsatContext(ticketId, token);
  const style: TicketCsatRatingStyle =
    ctx.status === "invalid" ? "numbers" : ctx.style;

  if (result.status === "already") {
    return alreadyPage(style, result.rating);
  }
  return htmlShell(
    `${badge("ok")}
     <h1 style="font-size:20px;margin:0 0 8px">Thanks for your feedback!</h1>
     ${ratingGlyph(style, result.rating)}
     <p style="color:#9ca3af;font-size:14px;line-height:1.6;margin:12px 0 0">Your rating has been recorded and shared with our support team.</p>`,
  );
}

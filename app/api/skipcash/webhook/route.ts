import { NextResponse } from "next/server";

import { isDbConfigured } from "@/lib/db";
import { hasSkipCash, hasSkipCashWebhookKey, getSkipCashConfig } from "@/lib/skipcash/config";
import { normalizePayment, getPayment } from "@/lib/skipcash/client";
import { verifySignature, type SignatureField } from "@/lib/skipcash/signature";
import { isPaid } from "@/lib/skipcash/status";
import {
  recordPaidPayment,
  recordUnpaidPayment,
} from "@/lib/billing/skipcash-billing";
import { revalidateAccountUsageOutsideAction } from "@/lib/plans/usage";

/**
 * SkipCash webhook receiver.
 *
 * MUST NOT require auth — SkipCash calls it directly (configure the webhook
 * URL in the SkipCash merchant portal). Trust is established one of two ways,
 * in order:
 *
 *  1. Signature: the `Authorization` header is base64(HMAC-SHA256(ordered
 *     payload fields, SKIPCASH_WEBHOOK_KEY)). The exact field order is a
 *     sandbox-confirm item (lib/skipcash/README.md #5) — we verify over the
 *     documented order below.
 *  2. Server-side confirmation: when the signature doesn't verify (or no
 *     webhook key is configured), we treat the payload only as a HINT and
 *     re-fetch the payment by id via getPayment() — the response from
 *     SkipCash's own API is then the trusted source.
 *
 * Either way, nothing is activated unless a trusted record says statusId = 2
 * (Paid); a terminal failure is only recorded on the attempt's row
 * (recordUnpaidPayment), and all side effects are idempotent (invoice-gated), so SkipCash
 * redelivery is harmless. Always returns 200 for processable requests so
 * SkipCash doesn't retry-storm; 400 only for unparseable bodies.
 */
export async function POST(req: Request): Promise<Response> {
  console.log("[skipcash-webhook] hit", {
    at: new Date().toISOString(),
    hasAuthorization: req.headers.has("authorization"),
  });

  if (!hasSkipCash() || !isDbConfigured()) {
    console.warn("[skipcash-webhook] ignored: SkipCash or DB not configured");
    // Not configured — acknowledge so the gateway doesn't retry forever.
    return NextResponse.json({ received: true });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    console.warn("[skipcash-webhook] rejected: invalid JSON body");
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const hinted = normalizePayment(body);
  if (!hinted) {
    console.warn("[skipcash-webhook] rejected: unrecognized payload");
    return NextResponse.json({ error: "Unrecognized payload." }, { status: 400 });
  }

  const authorization = req.headers.get("authorization");
  let trusted = hinted;
  let verifiedBy: "signature" | "api" | null = null;

  console.log("[skipcash-webhook] received", {
    paymentId: hinted.id,
    statusId: hinted.statusId,
    amount: hinted.amount,
    orgId: hinted.custom1,
  });

  if (hasSkipCashWebhookKey() && authorization) {
    // Documented webhook signature order (confirm against a sandbox sample —
    // README #5): PaymentId, Amount, StatusId, TransactionId, Custom1, VisaId.
    const fields: SignatureField[] = [
      ["PaymentId", hinted.id],
      ["Amount", hinted.amount],
      ["StatusId", hinted.statusId],
      ["TransactionId", hinted.transactionId],
      ["Custom1", hinted.custom1],
      ["VisaId", hinted.visaId],
    ];
    if (verifySignature(fields, getSkipCashConfig().webhookKey, authorization)) {
      verifiedBy = "signature";
    }
  }

  if (!verifiedBy) {
    // Signature absent/unverified → confirm against SkipCash's API instead of
    // trusting the inbound payload.
    const confirmed = await getPayment(hinted.id);
    if (!confirmed.ok) {
      console.warn("[skipcash-webhook] could not verify via signature or API", {
        paymentId: hinted.id,
      });
      // Can't establish trust — tell SkipCash to redeliver later.
      return NextResponse.json({ error: "Could not verify payment." }, { status: 401 });
    }
    trusted = confirmed.data;
    // getPayment responses may omit fields the webhook carries (tokenId is a
    // sandbox-confirm item, README #2) — merge the hint's extras in, keeping
    // the API's authoritative id/status/amount.
    trusted = {
      ...hinted,
      ...confirmed.data,
      tokenId: confirmed.data.tokenId ?? hinted.tokenId,
      transactionId: confirmed.data.transactionId ?? hinted.transactionId,
    };
    verifiedBy = "api";
  }

  console.log("[skipcash-webhook] verified", {
    paymentId: trusted.id,
    verifiedBy,
    statusId: trusted.statusId,
  });

  if (!isPaid(trusted.statusId)) {
    // A non-paid status never changes billing state (dunning is driven by the
    // cron), but a terminal failure is kept on the attempt's row so support can
    // see the card was declined. Best-effort: the payment is already over, and
    // a bookkeeping failure must not turn into a webhook retry storm.
    try {
      await recordUnpaidPayment(trusted);
    } catch (error) {
      console.error("[skipcash-webhook] could not record unpaid payment", error);
    }
    return NextResponse.json({ received: true, acted: false });
  }

  try {
    const result = await recordPaidPayment(trusted);
    // The plan/credits the sidebar meter renders just changed, and that read is
    // behind a 60s tag cache. Drop the tag here or the dashboard keeps showing
    // the OLD plan until the TTL lapses (Route Handler, so revalidateTag — see
    // revalidateAccountUsageOutsideAction).
    if (result.handled && result.orgId) {
      revalidateAccountUsageOutsideAction(result.orgId);
    }
    console.log("[skipcash-webhook] paid payment processed", {
      paymentId: trusted.id,
      handled: result.handled,
      orgId: result.orgId,
    });
    return NextResponse.json({ received: true, verifiedBy, ...result });
  } catch (error) {
    console.error("[skipcash-webhook] processing failed", {
      paymentId: trusted.id,
      error,
    });
    // Persisted-state errors: let SkipCash redeliver (side effects are
    // idempotent, so a retry can only complete the work, not repeat it).
    return NextResponse.json({ error: "Processing failed." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { isNangoConfigured } from "@/lib/channels/nango";
import { syncAllChannelAppSecrets } from "@/lib/channels/platform-app-secrets";
import {
  isShortLivedTokenChannel,
  refreshShortLivedChannelTokens,
} from "@/lib/channels/token-refresh";
import { isDbConfigured } from "@/lib/db";

/**
 * Channel credential re-mirror cron endpoint (Nango → Vault).
 *
 * Re-reads every Nango connection behind a short-lived-token channel (TikTok:
 * 24-hour access tokens) so Nango refreshes it, and rewrites the Vault copy the
 * chat worker sends with. See lib/channels/token-refresh.ts.
 *
 * The first batch of a run (no `cursor`) also re-copies each Nango channel's
 * PLATFORM app secret into Vault (lib/channels/platform-app-secrets.ts), so a
 * secret rotated in Nango reaches the worker's webhook check within one run.
 *
 * Run it EVERY FEW HOURS (workers/rc-channel-token-refresh fires every 6). It's
 * idempotent: a re-mirror just rewrites the current token.
 *
 * `?channel=youtube` narrows a run to one channel (Google tokens live an hour,
 * so workers/rc-channel-token-refresh runs that one every 15 minutes) and skips
 * the app-secret copy, which the 6-hourly run already covers.
 *
 * Batching: `?limit=N` re-mirrors at most N Nango connections per call; pass
 * the response's `nextCursor` back as `?cursor=` and loop until `done: true`.
 *
 * Auth: requires `Authorization: Bearer $CRON_SECRET` (or `?secret=` for
 * schedulers that can't set headers). Refuses to run when CRON_SECRET is unset
 * so it can never be publicly triggered.
 */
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

  if (!isDbConfigured() || !isNangoConfigured()) {
    return NextResponse.json(
      { error: "Channel OAuth is not configured." },
      { status: 503 },
    );
  }

  // ?limit=N (clamped to [1, 200]) + ?cursor=<nango connection id>.
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), 200)
      : 25;
  const cursor = url.searchParams.get("cursor")?.trim() || undefined;

  const channel = url.searchParams.get("channel")?.trim() || undefined;
  if (channel && !isShortLivedTokenChannel(channel)) {
    return NextResponse.json({ error: "Unknown channel." }, { status: 400 });
  }

  const startedAt = Date.now();
  const appSecrets =
    cursor || channel ? undefined : await syncAllChannelAppSecrets();
  const batch = await refreshShortLivedChannelTokens({
    limit,
    cursor,
    channels: channel ? [channel] : undefined,
  });
  return NextResponse.json({
    ok: true,
    tookMs: Date.now() - startedAt,
    appSecrets,
    ...batch,
  });
}

export async function POST(req: Request): Promise<Response> {
  return await handle(req);
}

// Some schedulers only issue GETs.
export async function GET(req: Request): Promise<Response> {
  return await handle(req);
}

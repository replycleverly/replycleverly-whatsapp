import { NextResponse } from "next/server";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, isDbConfigured } from "@/lib/db";
import { reviewSources, teams } from "@/lib/db/schema";
import { isTrustedIngest } from "@/lib/integrations/ingest-auth";
import {
  ADMIN_SUSPENDED_STATUS,
  TEAM_SUSPENDED_BY_ADMIN_MESSAGE,
} from "@/lib/team/suspension-message";

const otpSchema = z.object({
  teamId: z.string().uuid(),
  /** The confirmation code from the mailbox provider's verification email. */
  otp: z.string().min(4).max(64),
  /** Sender of the verification email (e.g. forwarding-noreply@google.com). */
  from: z.string().max(200).optional(),
  /** Verification link, when the provider includes one. */
  link: z.string().url().max(1_000).optional(),
});

/**
 * Trusted-ingest only: the email worker posts mailbox-forwarding confirmation
 * codes (Gmail/Outlook send them to the ingest address when a host sets up
 * auto-forwarding) so the dashboard can show the code to the host. Stored on
 * the team's AIRBNB review_sources row under config.emailForwarding — a
 * transient, non-secret display value, never credentials.
 */
export async function POST(request: Request) {
  if (!isTrustedIngest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isDbConfigured()) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  let parsed: z.infer<typeof otpSchema>;
  try {
    parsed = otpSchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const db = getDb();
  // `status` is the platform's lifecycle flag (the admin app suspends one
  // business with it); `is_active` is the tenant's own switch. Selected rather
  // than filtered on so a suspended business gets the reason instead of a bare
  // "unknown team".
  const [team] = await db
    .select({ id: teams.id, status: teams.status })
    .from(teams)
    .where(
      and(
        eq(teams.id, parsed.teamId),
        eq(teams.isActive, true),
        eq(teams.isDeleted, false),
      ),
    )
    .limit(1);
  if (!team) {
    return NextResponse.json({ error: "Unknown team." }, { status: 404 });
  }
  if (team.status !== "ACTIVE") {
    return NextResponse.json(
      {
        error:
          team.status === ADMIN_SUSPENDED_STATUS
            ? TEAM_SUSPENDED_BY_ADMIN_MESSAGE
            : "This business is not available.",
      },
      { status: 403 },
    );
  }

  const emailForwarding = {
    otp: parsed.otp,
    from: parsed.from ?? null,
    link: parsed.link ?? null,
    receivedAt: new Date().toISOString(),
  };

  const updated = await db
    .update(reviewSources)
    .set({
      config: sql`coalesce(${reviewSources.config}, '{}'::jsonb) || ${JSON.stringify(
        { emailForwarding },
      )}::jsonb`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reviewSources.teamId, team.id),
        eq(reviewSources.source, "AIRBNB"),
      ),
    )
    .returning({ id: reviewSources.id });

  if (updated.length === 0) {
    await db.insert(reviewSources).values({
      teamId: team.id,
      source: "AIRBNB",
      isConnected: false,
      config: { emailForwarding },
    });
  }

  return NextResponse.json({ ok: true });
}

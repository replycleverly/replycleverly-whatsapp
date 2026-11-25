import "server-only";

import { eq, sql } from "drizzle-orm";

import { getAuthUser } from "@/lib/auth/user";
import { getDb } from "@/lib/db";
import { organizations, userProfile } from "@/lib/db/schema";
import { createUuidV7 } from "@/lib/uuid";
import { sendAccountEmail } from "@/lib/support/notify";
import { isSsoUser, provisionSsoUser } from "./sso-provision";

/** Dashboard origin for links in the welcome email. */
function siteOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "https://app.replycleverly.com"
  ).replace(/\/+$/, "");
}

/**
 * Auto-provision an account the first time an authenticated user with no
 * profile loads the dashboard. New auth.users records have no organization /
 * user_profile, which otherwise traps them in a login redirect loop.
 *
 * Deliberately creates ONLY the org + the ORG-level profile — no team yet.
 * The dashboard shell detects "org with zero teams" and blocks on a
 * "Create your business" dialog (components/onboarding/create-first-team-dialog.tsx
 * + lib/onboarding/actions.ts createFirstTeam) that collects the business name
 * and creates the actual team, instead of guessing a name at signup time.
 *
 * Atomic + race-safe: the org/profile inserts run in ONE transaction, guarded
 * by a transaction-scoped advisory lock keyed on the user id. Concurrent
 * first-loads (two tabs, a prefetch racing a navigation) or a retry therefore
 * serialize — the loser re-checks under the lock, sees the profile, and does
 * nothing. This is what prevents the duplicate-org bug (two orgs for one
 * user) the old non-transactional version could produce.
 *
 * On a genuine first provision it sends a best-effort welcome email. Uses the
 * app's privileged DB connection (bypasses RLS). Never throws — on error it
 * logs and returns so the dashboard never crashes.
 */
export async function ensureAccountProvisioned(): Promise<void> {
  const user = await getAuthUser();

  if (!user) {
    return;
  }

  const db = getDb();

  // Fast path: already provisioned — skip the lock for the common case.
  try {
    const existing = await db
      .select({ id: userProfile.id })
      .from(userProfile)
      .where(eq(userProfile.id, user.id))
      .limit(1);
    if (existing.length > 0) {
      return;
    }
  } catch (error) {
    console.error(
      "ensureAccountProvisioned: failed to look up user_profile",
      error,
    );
    return;
  }

  // SSO users must NEVER get a fresh personal org/team — they join the existing
  // team that owns their email domain (when auto-provisioning is on). If there is
  // no matching team, do nothing: the layout will bounce them back to /auth/login
  // rather than trapping them in a self-serve org.
  if (isSsoUser(user)) {
    const handled = await provisionSsoUser(user);
    if (!handled) {
      console.warn(
        "ensureAccountProvisioned: SSO user has no auto-provision team",
        { userId: user.id, email: user.email },
      );
    }
    return;
  }

  const email = user.email ?? null;
  const emailPrefix = email ? email.split("@")[0] : "User";
  const metadata = user.user_metadata ?? {};
  const displayName =
    (metadata.full_name as string | undefined) ||
    (metadata.name as string | undefined) ||
    emailPrefix;
  const provider =
    (user.app_metadata?.provider as string | undefined) || "email";

  // The new org's id only when THIS call actually created the account (null
  // when a racing run already did), so the welcome email fires exactly once.
  let provisionedOrgId: string | null = null;
  try {
    provisionedOrgId = await db.transaction(async (tx) => {
      // Transaction-scoped advisory lock on the user id: concurrent runs for
      // the same user block here until the first commits/rolls back, then the
      // re-check below short-circuits them. The xact variant is used so it is
      // safe under transaction-pooled connections and auto-releases on commit.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${user.id}::text, 0))`,
      );

      // Re-check under the lock — a racing run may have just provisioned.
      const already = await tx
        .select({ id: userProfile.id })
        .from(userProfile)
        .where(eq(userProfile.id, user.id))
        .limit(1);
      if (already.length > 0) {
        return null;
      }

      const newOrgId = createUuidV7();

      // Name stays null until createFirstTeam names the org's master team —
      // see the dialog flow described above.
      await tx.insert(organizations).values({
        id: newOrgId,
        ownerId: user.id,
        orgPlanId: "free",
      });

      await tx.insert(userProfile).values({
        id: user.id,
        authId: user.id,
        emailId: email ?? "",
        orgId: newOrgId,
        displayName,
        authProvider: provider,
        // The org owner operates across the whole org (team selector, every
        // team's settings) — an ORG-level account, not locked to one team.
        userLevel: "ORG",
      });

      return newOrgId;
    });
  } catch (error) {
    // The whole unit rolls back on any failure — no partial org/team orphans.
    console.error(
      "ensureAccountProvisioned: provisioning transaction failed",
      error,
    );
    return;
  }

  // Welcome email — best-effort, only on a genuine first provision and only
  // once the address is verified (unverified addresses may be mistyped or not
  // owned by the signer-up). A failed send must never undo provisioning or
  // crash the dashboard.
  if (provisionedOrgId && email && user.email_confirmed_at) {
    const firstName = displayName.trim().split(/\s+/)[0] || displayName;
    try {
      await sendAccountEmail({
        to: email,
        subject: "Welcome to ReplyCleverly. Your journey starts here.",
        message:
          `Hi ${firstName},\n\n` +
          `Welcome to ReplyCleverly, and thank you for joining us.\n\n` +
          `You've taken an important step towards transforming the way your ` +
          `business communicates with customers.\n\n` +
          `Every customer conversation is an opportunity to build trust, ` +
          `strengthen relationships, and grow your business. ReplyCleverly is ` +
          `designed to help you respond faster, deliver exceptional customer ` +
          `experiences, and ensure no opportunity is missed.\n\n` +
          `Whether your customers reach out with a question, enquiry, booking ` +
          `request, or support issue, ReplyCleverly helps your business stay ` +
          `responsive, consistent, and available whenever your customers need ` +
          `you.\n\n` +
          `Open your dashboard: ${siteOrigin()}/dashboard\n\n` +
          `If you need any assistance along the way, our team is always here ` +
          `to help.\n\n` +
          `Thank you for choosing ReplyCleverly. We're excited to be part of ` +
          `your journey and look forward to helping your business deliver ` +
          `smarter customer communication.\n\n` +
          `Warm regards,\n\n` +
          `The ReplyCleverly Team`,
      }, { kind: "welcome", organizationId: provisionedOrgId });
    } catch {
      /* best-effort — provisioning already succeeded */
    }
  }
}

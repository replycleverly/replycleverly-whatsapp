import "server-only";

import { eq } from "drizzle-orm";

import { auditMetadataForInsert } from "@/lib/audit/metadata";
import { getDb } from "@/lib/db";
import { getgabsAccounts } from "@/lib/db/integrations-schema";
import {
  createVaultSecret,
  deleteVaultSecretByName,
  getgabsSecretName,
  getVaultSecretByName,
} from "@/lib/integrations/vault";

/**
 * DB + Vault side of a team's GetGabs link. The 64-char platformToken is
 * admin-equivalent for the customer's GetGabs account, so it is written
 * straight to Vault under `getgabs_<team_id>` and never returned to a caller
 * that could serialise it to a browser — `readPlatformToken` is used only by
 * the server-side session mint (actions.ts / the frame route).
 *
 * One row per team, upserted in place: re-linking (a regenerated token, a
 * switch from a created account to a merged one) updates the same row so the
 * link's history and audit metadata survive.
 */

export type GetgabsAccountStatus = "pending_verification" | "active";
export type GetgabsLinkType = "created" | "merged";

export type UpsertGetgabsAccountInput = {
  teamId: string;
  orgId: string;
  partnerSlug: string;
  platformToken: string;
  linkType: GetgabsLinkType;
  status: GetgabsAccountStatus;
  email: string;
  username?: string | null;
  phone?: string | null;
  countryCode?: string | null;
  createdBy?: string | null;
};

/** Create or replace the team's link, writing the token to Vault. */
export async function upsertGetgabsAccount(
  input: UpsertGetgabsAccountInput,
): Promise<string> {
  const db = getDb();
  const vaultName = getgabsSecretName(input.teamId);

  // The secret is per-team and Vault names are unique, so replace rather than
  // update — createVaultSecret fails on an existing name.
  await deleteVaultSecretByName(vaultName).catch(() => {});
  await createVaultSecret(
    vaultName,
    input.platformToken,
    `GetGabs platform token for team ${input.teamId}`,
  );

  const shared = {
    orgId: input.orgId,
    partnerSlug: input.partnerSlug,
    linkType: input.linkType,
    status: input.status,
    email: input.email,
    username: input.username || null,
    phone: input.phone || null,
    countryCode: input.countryCode || null,
    tokenLast4: input.platformToken.slice(-4),
  };

  const [existing] = await db
    .select({ id: getgabsAccounts.id })
    .from(getgabsAccounts)
    .where(eq(getgabsAccounts.teamId, input.teamId))
    .limit(1);

  if (existing) {
    await db
      .update(getgabsAccounts)
      .set({ ...shared, updatedAt: new Date() })
      .where(eq(getgabsAccounts.id, existing.id));
    return existing.id;
  }

  try {
    const [row] = await db
      .insert(getgabsAccounts)
      .values({
        teamId: input.teamId,
        createdBy: input.createdBy || null,
        metadata: await auditMetadataForInsert(),
        ...shared,
      })
      .returning({ id: getgabsAccounts.id });
    return row.id;
  } catch (e) {
    // Don't leave an orphaned secret behind a failed insert.
    await deleteVaultSecretByName(vaultName).catch(() => {});
    throw e;
  }
}

export type GetgabsAccountSummary = {
  id: string;
  status: GetgabsAccountStatus;
  linkType: GetgabsLinkType;
  email: string;
  tokenLast4: string | null;
  lastSessionAt: Date | null;
  createdAt: Date;
};

/** Client-safe view of the link. Carries no credential beyond the last4 mask. */
export async function getGetgabsAccount(
  teamId: string,
): Promise<GetgabsAccountSummary | null> {
  const [row] = await getDb()
    .select({
      id: getgabsAccounts.id,
      status: getgabsAccounts.status,
      linkType: getgabsAccounts.linkType,
      email: getgabsAccounts.email,
      tokenLast4: getgabsAccounts.tokenLast4,
      lastSessionAt: getgabsAccounts.lastSessionAt,
      createdAt: getgabsAccounts.createdAt,
    })
    .from(getgabsAccounts)
    .where(eq(getgabsAccounts.teamId, teamId))
    .limit(1);
  if (!row) return null;
  return {
    ...row,
    status: row.status as GetgabsAccountStatus,
    linkType: row.linkType as GetgabsLinkType,
  };
}

/**
 * The team's platformToken, straight from Vault. SERVER-ONLY: the return value
 * is a live admin credential — pass it to partnerLogin and let it go, never
 * into a server-action result, a log line, or a rendered page.
 */
export async function readPlatformToken(
  teamId: string,
): Promise<string | null> {
  return getVaultSecretByName(getgabsSecretName(teamId));
}

/**
 * Record a successful session mint: the customer has verified their email (a
 * session cannot be issued before that), so the link is active.
 */
export async function markGetgabsSessionIssued(
  teamId: string,
  getgabsUserId: string | null,
): Promise<void> {
  await getDb()
    .update(getgabsAccounts)
    .set({
      status: "active",
      lastSessionAt: new Date(),
      ...(getgabsUserId ? { getgabsUserId } : {}),
      updatedAt: new Date(),
    })
    .where(eq(getgabsAccounts.teamId, teamId));
}

/**
 * Drop the local link and its Vault secret. The GetGabs account itself is NOT
 * deleted — it is the customer's, may be shared with other partner portals, and
 * GetGabs' softDelete endpoint would deactivate it for all of them.
 */
export async function deleteGetgabsAccount(teamId: string): Promise<void> {
  await getDb()
    .delete(getgabsAccounts)
    .where(eq(getgabsAccounts.teamId, teamId));
  await deleteVaultSecretByName(getgabsSecretName(teamId)).catch(() => {});
}

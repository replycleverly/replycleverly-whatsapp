"use server";

import { randomBytes } from "node:crypto";

import { revalidatePath } from "next/cache";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import {
  createVaultSecret,
  deleteVaultSecretByName,
  getVaultSecretByName,
  identitySecretName,
} from "@/lib/integrations/vault";
import { validateRequestedTeamId } from "@/lib/team/validation";

/**
 * Server actions for the widget's identity-verification secret (the setUser
 * flow). One secret per team, stored in Supabase Vault under
 * `identity_<team_id>`. The tenant's backend HMAC-SHA256s the visitor's
 * userId/email with it; the chat worker verifies the hash on
 * POST /widget/set-user before marking the contact verified.
 *
 * The full secret is returned to settings.manage users — tenant developers
 * must copy it into their backend, so masking it here would be pointless.
 */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const INTEGRATIONS_PATH = "/dashboard/settings/integrations";

async function teamGuard(teamId: string): Promise<Result<{ teamId: string }>> {
  await assertPermissionSlug("settings.manage");
  const scope = await validateRequestedTeamId(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };
  return { ok: true, teamId: scope.teamId };
}

/** The team's current identity secret, or null when not yet generated. */
export async function getIdentityVerificationSecretAction(
  teamId: string,
): Promise<Result<{ secret: string | null }>> {
  const guard = await teamGuard(teamId);
  if (!guard.ok) return guard;

  try {
    const secret = await getVaultSecretByName(identitySecretName(guard.teamId));
    return { ok: true, secret };
  } catch (error) {
    console.error("[identity] Failed to read identity secret", error);
    return { ok: false, error: "Failed to load the identity secret." };
  }
}

/**
 * Generate (or rotate) the team's identity secret. Rotation invalidates every
 * hash computed with the previous secret — tenant backends must be updated.
 */
export async function rotateIdentityVerificationSecretAction(
  teamId: string,
): Promise<Result<{ secret: string }>> {
  const guard = await teamGuard(teamId);
  if (!guard.ok) return guard;

  try {
    const name = identitySecretName(guard.teamId);
    const secret = randomBytes(32).toString("hex");
    await deleteVaultSecretByName(name);
    await createVaultSecret(
      name,
      secret,
      "Widget identity-verification secret (setUser HMAC)",
    );
    revalidatePath(INTEGRATIONS_PATH);
    return { ok: true, secret };
  } catch (error) {
    console.error("[identity] Failed to rotate identity secret", error);
    return { ok: false, error: "Failed to generate the identity secret." };
  }
}

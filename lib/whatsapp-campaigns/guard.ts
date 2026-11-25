import "server-only";

import { requireActionPermission } from "@/lib/access/route-guard";
import { resolveActiveContext } from "@/lib/dashboard/active-team";

/**
 * The one door every WhatsApp Campaigns server action goes through:
 *   permission slug -> active team (from the session, never from the request).
 *   A direct call to an action with a forged team id gets the same plain refusal
 *   the UI would show.
 */

export type WaCtx = {
  teamId: string;
  agentId: string;
  orgId: string | null;
};

export type ActionResult<T = Record<never, never>> =
  | ({ success: true } & T)
  | { error: string };

export async function requireWaAccess(
  mode: "view" | "manage",
): Promise<{ ctx: WaCtx } | { error: string }> {
  const denied = await requireActionPermission(
    mode === "manage" ? "marketing.manage" : "marketing.view",
  );
  if (denied) return { error: denied.error };

  const base = await resolveActiveContext();
  if (!base) return { error: "Not authorized." };

  return { ctx: base };
}

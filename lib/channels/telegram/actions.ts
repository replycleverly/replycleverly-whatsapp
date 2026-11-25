"use server";

import { revalidatePath } from "next/cache";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import { requireChannelPlan } from "@/lib/integrations/catalog";
import { validateRequestedTeamId } from "@/lib/team/validation";

import {
  issueTelegramLink,
  readTelegramConnectStatus,
  type TelegramConnectStatus,
  type TelegramLink,
} from "./connection";
import { connectOwnTelegramBot } from "./own-bot";

/**
 * Server actions behind the Telegram connect dialog. Each one re-checks the
 * permission and team scope itself (the dialog's disabled states are only
 * affordances) and returns a message the dialog can show as is.
 */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const INTEGRATIONS_PATH = "/dashboard/settings/integrations";
const TELEGRAM_UNAVAILABLE =
  "Telegram isn't available right now. Please try again later.";

async function guard(teamId: string) {
  await assertPermissionSlug("settings.manage");
  return validateRequestedTeamId(teamId);
}

/** A fresh one-time "Connect Telegram" link (t.me/<bot>?start=<code>), valid 10 minutes. */
export async function createTelegramLinkAction(
  teamId: string,
): Promise<Result<TelegramLink>> {
  const scope = await guard(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };
  const planLocked = await requireChannelPlan(scope.orgId, "telegram");
  if (planLocked) return { ok: false, error: planLocked.error };
  try {
    const link = await issueTelegramLink({
      teamId: scope.teamId,
      createdBy: scope.profileUserId,
    });
    if (!link) return { ok: false, error: TELEGRAM_UNAVAILABLE };
    return { ok: true, ...link };
  } catch {
    return { ok: false, error: TELEGRAM_UNAVAILABLE };
  }
}

/** Where this business is in the Telegram Business flow; the dialog polls it. */
export async function getTelegramConnectStatusAction(
  teamId: string,
): Promise<Result<TelegramConnectStatus>> {
  const scope = await guard(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };
  try {
    return { ok: true, ...(await readTelegramConnectStatus(scope.teamId)) };
  } catch {
    return { ok: false, error: TELEGRAM_UNAVAILABLE };
  }
}

/** Fallback: connect the business's own BotFather bot from its token. */
export async function connectOwnTelegramBotAction(
  teamId: string,
  botToken: string,
): Promise<Result<{ id: string; botUsername: string; warning?: string }>> {
  const scope = await guard(teamId);
  if (!scope.ok) return { ok: false, error: scope.error };
  const planLocked = await requireChannelPlan(scope.orgId, "telegram");
  if (planLocked) return { ok: false, error: planLocked.error };
  if (typeof botToken !== "string" || botToken.length > 200) {
    return { ok: false, error: "Paste the bot token from BotFather." };
  }
  const result = await connectOwnTelegramBot({
    teamId: scope.teamId,
    botToken,
  });
  if (result.ok) revalidatePath(INTEGRATIONS_PATH);
  return result;
}

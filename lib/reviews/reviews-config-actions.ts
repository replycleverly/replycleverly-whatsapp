"use server";

import {
  assertPermissionSlug,
  requireActionPermission,
} from "@/lib/access/route-guard";

import { getReviewsConfig } from "./reviews-config-queries";
import {
  saveChannelConnection,
  saveReviewsConfig,
} from "./reviews-config-mutations";

export async function fetchReviewsConfig(teamId: string) {
  await assertPermissionSlug("ai_setup.view");

  return getReviewsConfig(teamId);
}

export async function saveReviewsConfigAction(teamId: string, input: unknown) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;

  return saveReviewsConfig(teamId, input);
}

export async function saveReviewChannelAction(teamId: string, input: unknown) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;

  return saveChannelConnection(teamId, input);
}

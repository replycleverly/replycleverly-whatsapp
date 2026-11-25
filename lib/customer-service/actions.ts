"use server";

import {
  assertPermissionSlug,
  requireActionPermission,
} from "@/lib/access/route-guard";

import { getCustomerServiceConfig } from "./queries";
import { saveCustomerServiceConfig } from "./mutations";

export async function fetchCustomerServiceConfig(teamId: string) {
  await assertPermissionSlug("ai_setup.view");
  return getCustomerServiceConfig(teamId);
}

export async function saveCustomerServiceWizardConfig(
  teamId: string,
  input: unknown,
) {
  const denied = await requireActionPermission("ai_setup.manage");
  if (denied) return denied;
  return saveCustomerServiceConfig(teamId, input);
}

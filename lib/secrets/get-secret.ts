import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Fetches a secret from Supabase Vault by name (server-only).
 */
export async function getSecretByName(
  secretName: string,
): Promise<string | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("get_secret_by_name", {
    secret_name: secretName,
  });

  if (error) {
    console.error(
      "Failed to fetch secret from vault:",
      secretName,
      error.message,
    );
    return null;
  }

  if (data == null || data === "") {
    return null;
  }

  return String(data);
}

/**
 * Team-specific admin token for the external messaging provider.
 */
export async function getTeamAdminToken(
  teamId: string,
): Promise<string | null> {
  return getSecretByName(`admin_${teamId}`);
}

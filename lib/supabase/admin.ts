import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * Service-role Supabase client for server-only admin operations.
 * Never import this module from client components.
 */
export function createAdminClient() {
  // TEMPORARY: we are moving off Supabase services entirely. NEXT_PUBLIC_S_URL (preferred)
  // and NEXT_PUBLIC_SUPABASE_URL_1 are the non-proxied service; fall back to the old var
  // for the time being.
  const url =
    process.env.NEXT_PUBLIC_S_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL_1 ||
    process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_S_URL (or NEXT_PUBLIC_SUPABASE_URL_1 / NEXT_PUBLIC_SUPABASE_URL) or SUPABASE_SERVICE_ROLE_KEY",
    );
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

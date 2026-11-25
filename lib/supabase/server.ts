import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * Especially important if using Fluid compute: Don't put this client in a
 * global variable. Always create a new client within each function when using
 * it.
 */
export async function createClient() {
  const cookieStore = await cookies();

  // TEMPORARY: we are moving off Supabase services entirely. NEXT_PUBLIC_S_URL (preferred)
  // and NEXT_PUBLIC_SUPABASE_URL_1 are the non-proxied service; fall back to the old var
  // for the time being.
  return createServerClient(
    (process.env.NEXT_PUBLIC_S_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL_1 ||
      process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have proxy refreshing
            // user sessions.
          }
        },
      },
    },
  );
}

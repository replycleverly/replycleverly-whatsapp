import { createBrowserClient } from "@supabase/ssr";

export function createClient() {
  // TEMPORARY: we are moving off Supabase services entirely. NEXT_PUBLIC_S_URL (preferred)
  // and NEXT_PUBLIC_SUPABASE_URL_1 are the non-proxied service; fall back to the old var
  // for the time being.
  return createBrowserClient(
    (process.env.NEXT_PUBLIC_S_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL_1 ||
      process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}

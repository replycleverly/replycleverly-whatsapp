import "server-only";

import { cache } from "react";
import type { User } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

/**
 * The signed-in Supabase auth user, deduplicated per request.
 *
 * `supabase.auth.getUser()` is NOT a local cookie read — it round-trips to the
 * Supabase Auth API so the token is verified server-side rather than trusted
 * from the cookie. That is the behaviour we want, but it means every call
 * costs a network hop, and a single dashboard render used to make four or more
 * of them: the layout's provisioning check, the profile loader, the route
 * guard, and then whatever the page itself loaded.
 *
 * React `cache()` scopes memoisation to one server request, so all of those
 * now share a single verification. Nothing is cached across requests — a
 * revoked or expired session is still caught on the very next navigation.
 *
 * Always prefer this over calling `supabase.auth.getUser()` directly. Reach
 * for the raw client only when you need a DIFFERENT user (e.g. the admin API
 * acting on someone else's account).
 */
export const getAuthUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return null;
  }

  return user;
});

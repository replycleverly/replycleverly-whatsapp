import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/dashboard";
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? request.url;
  const redirectBase = new URL(appUrl);

  const isSafeNextPath = next.startsWith("/") && !next.startsWith("//");
  const nextPath = isSafeNextPath ? next : "/dashboard";

  const supabase = await createClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(new URL(nextPath, redirectBase));
    }
    console.error("auth callback: code exchange failed", error);
  }

  // No code / failed exchange — typically a re-clicked one-time email link
  // (Supabase consumes it on first use). If the browser already holds a valid
  // session (e.g. the first click logged them in), go where they were headed
  // instead of dumping them on the login page with an error.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    return NextResponse.redirect(new URL(nextPath, redirectBase));
  }

  // The login page lives at /auth/login (there is no /login route). Preserve
  // any Supabase error the provider returned in the query so the form can
  // surface a specific message; the detailed error_description arrives in the
  // URL hash, which the client-side form also reads.
  const failureUrl = new URL("/auth/login", redirectBase);
  failureUrl.searchParams.set("error", "auth");
  const providerError = searchParams.get("error_description");
  if (providerError) failureUrl.searchParams.set("reason", providerError);
  return NextResponse.redirect(failureUrl);
}

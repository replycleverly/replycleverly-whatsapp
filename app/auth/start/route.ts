import { NextResponse, type NextRequest } from "next/server";

import { DEFAULT_AFTER_AUTH } from "@/lib/auth/safe-next";
import { isDbConfigured } from "@/lib/db";
import { resolveWebsiteHandoff } from "@/lib/billing/website-handoff";
import { createClient } from "@/lib/supabase/server";

/**
 * Landing point for the marketing website's "Get Started" button
 * (`/auth/start?o=<payload>`, see `lib/billing/website-handoff.ts`).
 *
 * The visitor is usually signed out, so this does three things in order:
 *   1. decode and re-validate the plan and coupon against the database;
 *   2. work out where they should end up: the billing page with that plan (and
 *      coupon) pre-selected, or the dashboard when nothing purchasable was
 *      chosen (the free plan);
 *   3. send them there directly when they have a session, or through sign-in
 *      (with `next` set, so sign-in and sign-up bring them back) when not.
 *
 * Under `/auth`, so the session gate leaves it reachable while signed out.
 */
export async function GET(request: NextRequest) {
  const base = new URL(process.env.NEXT_PUBLIC_APP_URL ?? request.url);

  let next = DEFAULT_AFTER_AUTH;
  if (isDbConfigured()) {
    try {
      const result = await resolveWebsiteHandoff(
        request.nextUrl.searchParams.get("o"),
      );
      if (result.kind === "plan") {
        const query = new URLSearchParams({
          plan: result.plan,
          interval: result.interval,
        });
        if (result.coupon) query.set("coupon", result.coupon);
        next = `/dashboard/settings/billing?${query.toString()}`;
      }
    } catch (error) {
      // A hand-off that can't be checked must not strand the visitor: fall
      // back to the plain dashboard and let billing validate from scratch.
      console.error("auth/start: could not resolve the website hand-off", error);
    }
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) return NextResponse.redirect(new URL(next, base));

  const login = new URL("/auth/login", base);
  login.searchParams.set("next", next);
  return NextResponse.redirect(login);
}

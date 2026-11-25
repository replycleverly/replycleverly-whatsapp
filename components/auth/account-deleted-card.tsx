"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, LifeBuoy, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

/**
 * Terminal screen for a session whose organization has been deleted.
 *
 * Reached when the dashboard's profile loader reports ORG_DELETED. The visitor
 * is almost always a MEMBER of a deleted org, not its owner: the owner's auth
 * user is destroyed as part of the deletion, while every member keeps a valid
 * session that would otherwise just bounce between /dashboard and the login
 * form with no explanation.
 *
 * Signing out on mount is a courtesy, not the enforcement — access is already
 * cut server-side by `organizations.is_deleted` — so a failed sign-out changes
 * nothing and is deliberately swallowed.
 */
export function AccountDeletedCard() {
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await createClient().auth.signOut();
      } catch {
        /* access is already denied server-side */
      }
      if (!cancelled) setSignedOut(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="w-full rounded-[20px] border border-rc-gray-100 bg-white p-6 shadow-[0_4px_32px_rgba(15,31,61,0.12)] md:p-8">
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rc-yellow/20 ring-4 ring-rc-yellow/10">
          <TriangleAlert
            className="h-7 w-7 text-rc-navy"
            strokeWidth={2}
            aria-hidden
          />
        </div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-rc-navy">
          This account has been deleted
        </h1>
        <p className="mt-3 max-w-sm text-sm leading-relaxed text-rc-gray-600">
          The account owner deleted this workspace, so it is no longer
          available. Billing has been stopped and no further charges will be
          made.
        </p>
        <p className="mt-3 max-w-sm text-sm leading-relaxed text-rc-gray-600">
          If you think this is a mistake, contact support — deletions can be
          reviewed for a limited time.
        </p>
      </div>

      <p
        role="status"
        aria-live="polite"
        className="mb-6 rounded-[10px] border border-rc-gray-100 bg-rc-off-white px-3 py-2.5 text-center text-xs text-rc-gray-400"
      >
        {signedOut ? "You have been signed out." : "Signing you out…"}
      </p>

      <div className="flex flex-col gap-3">
        <Button
          asChild
          className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
        >
          <Link href="/public/contact-us">
            <LifeBuoy aria-hidden />
            Contact support
          </Link>
        </Button>

        <Button
          asChild
          variant="outline"
          className="h-11 w-full rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none transition-all hover:border-rc-navy/20 hover:bg-rc-off-white hover:text-rc-navy"
        >
          <Link href="/auth/login">
            <ArrowLeft aria-hidden />
            Back to login
          </Link>
        </Button>
      </div>

      <p className="mt-6 text-center text-sm text-rc-gray-400">
        Starting fresh?{" "}
        <Link
          href="/auth/sign-up"
          className="font-semibold text-rc-navy underline-offset-4 transition-colors hover:text-rc-navy-light hover:underline"
        >
          Create a new account
        </Link>
      </p>
    </div>
  );
}

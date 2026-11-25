import Link from "next/link";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { hasEnvVars } from "@/lib/utils";

async function AuthActionsInner() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims;

  if (user) {
    return (
      <div className="flex items-center gap-3 text-sm text-rc-gray-600">
        <span className="hidden sm:inline">
          <Link href="/dashboard/settings/profile" className="rc-btn-ghost">
            Go to dashboard
          </Link>
        </span>
      </div>
    );
  }

  return (
    <>
      <Link href="/auth/login" className="rc-btn-ghost hidden sm:inline-flex">
        Login
      </Link>
      <Link
        href="/auth/sign-up"
        className="inline-flex items-center justify-center rounded-[10px] px-6 py-2.5 font-display text-[0.95rem] font-extrabold transition-all duration-200 hover:-translate-y-px hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
        style={{ background: "var(--rc-yellow)", color: "var(--rc-navy)" }}
      >
        Get Started Free
      </Link>
    </>
  );
}

export function LandingAuthActions() {
  if (!hasEnvVars) {
    return (
      <div className="flex items-center gap-2">
        <span className="hidden rounded-full border border-rc-gray-100 px-3 py-1 text-xs text-rc-gray-400 sm:inline">
          Configure Supabase env
        </span>
        <span className="rc-btn-ghost pointer-events-none opacity-50">
          Login
        </span>
        <span
          className="inline-flex rounded-[10px] px-5 py-2.5 font-display text-sm font-extrabold opacity-50"
          style={{ background: "var(--rc-yellow)", color: "var(--rc-navy)" }}
        >
          Get Started
        </span>
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="h-10 w-32 animate-pulse rounded-lg bg-rc-gray-100" />
      }
    >
      <AuthActionsInner />
    </Suspense>
  );
}

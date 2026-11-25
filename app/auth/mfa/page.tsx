import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";

import { MfaChallengeForm } from "@/components/auth/mfa-challenge-form";
import { SignOutLink } from "@/components/onboarding/sign-out-link";
import { safeNextPath } from "@/lib/auth/constants";
import { getMfaSessionState } from "@/lib/auth/mfa";
import { getAuthUser } from "@/lib/auth/user";

/**
 * Second-factor step-up. Reached from the login form (password sign-in), from
 * the dashboard gate (OAuth/SSO, or any already-open aal1 session) and from
 * the password-reset page — anywhere a session with a verified TOTP factor
 * would otherwise stay at `aal1` and be rejected by the Auth API.
 *
 * Self-cancelling: if the session already cleared the factor, or the user
 * never enrolled one, it forwards to `next` instead of asking for a code.
 */
export default async function MfaChallengePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const target = safeNextPath(next);

  const user = await getAuthUser();
  if (!user) {
    redirect("/auth/login");
  }

  const mfa = await getMfaSessionState();
  if (!mfa.needsChallenge || !mfa.factorId) {
    redirect(target);
  }

  return (
    <div className="relative flex min-h-svh flex-col bg-rc-off-white text-rc-navy">
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background:
            "radial-gradient(ellipse 600px 400px at 100% 0%, rgba(245,200,66,0.12), transparent 70%), radial-gradient(ellipse 500px 350px at 0% 100%, rgba(15,31,61,0.06), transparent 70%)",
        }}
      />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage:
            "linear-gradient(var(--rc-gray-100) 1px, transparent 1px), linear-gradient(90deg, var(--rc-gray-100) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      <header className="relative z-10 px-4 py-6 md:px-8">
        <Link href="/" className="inline-flex items-center">
          <Image
            src="/logo/rc-logo-long.svg"
            alt="ReplyCleverly"
            width={180}
            height={48}
            className="h-9 w-auto md:h-10"
            priority
          />
        </Link>
      </header>

      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 pb-10 pt-2">
        <div className="w-full max-w-[420px]">
          <MfaChallengeForm factorId={mfa.factorId} next={target} />
        </div>
        <p className="mt-8 max-w-sm text-center text-xs text-rc-gray-400">
          Lost access to your authenticator app?{" "}
          <Link
            href="/public/contact-us"
            className="font-medium text-rc-navy hover:underline"
          >
            Contact support
          </Link>
          .
        </p>
      </main>

      <footer className="relative z-10 px-4 py-6 text-center md:px-8">
        <SignOutLink />
      </footer>
    </div>
  );
}

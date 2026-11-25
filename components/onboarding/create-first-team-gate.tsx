import Image from "next/image";

import { CreateFirstTeamDialog } from "@/components/onboarding/create-first-team-dialog";
import { SignOutLink } from "@/components/onboarding/sign-out-link";

type CreateFirstTeamGateProps = {
  displayName: string | null;
  email: string;
};

/**
 * Full-page takeover shown instead of the dashboard shell when a brand-new
 * org owner has no team yet (see app/(dashboard)/layout.tsx). Branded like
 * the auth pages since there's no real dashboard behind it to dim.
 */
export function CreateFirstTeamGate({
  displayName,
  email,
}: CreateFirstTeamGateProps) {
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

      <header className="relative z-10 flex items-center justify-between px-4 py-6 md:px-8">
        <Image
          src="/logo/rc-logo-long.svg"
          alt="ReplyCleverly"
          width={180}
          height={48}
          className="h-9 w-auto md:h-10"
          priority
        />
        <SignOutLink />
      </header>

      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 pb-10 pt-2">
        <div className="w-full max-w-[420px]">
          <CreateFirstTeamDialog displayName={displayName} email={email} />
        </div>
      </main>
    </div>
  );
}

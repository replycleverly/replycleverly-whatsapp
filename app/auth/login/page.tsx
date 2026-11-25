import Image from "next/image";
import Link from "next/link";
import { LoginForm } from "@/components/login-form";
import { safeNextPath } from "@/lib/auth/safe-next";
import { version } from "../../../package.json";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const next = safeNextPath((await searchParams).next);
  return (
    <div className="relative flex min-h-svh flex-col bg-rc-off-white text-rc-navy">
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background:
            "radial-gradient(ellipse 600px 400px at 100% 0%, rgba(26,53,216,0.14), transparent 70%), radial-gradient(ellipse 500px 350px at 0% 100%, rgba(26,53,216,0.07), transparent 70%)",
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
          <LoginForm next={next} />
        </div>
        <p className="mt-8 max-w-sm text-center text-xs text-rc-gray-400">
          By signing in, you agree to our{" "}
          <Link
            href="/public/terms"
            className="font-medium text-primary hover:underline"
          >
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link
            href="/public/privacy-policy"
            className="font-medium text-primary hover:underline"
          >
            Privacy Policy
          </Link>
          .
        </p>
      </main>

      <footer className="relative z-10 px-4 py-6 text-center md:px-8">
        <Link
          href="/public/contact-us"
          className="text-sm font-medium text-rc-gray-400 transition-colors hover:text-primary"
        >
          Need help? Contact us
        </Link>
        <p className="mt-4 text-xs text-rc-gray-400">
          © {new Date().getFullYear()} ReplyCleverly. All rights reserved.
          <span aria-hidden className="mx-2">
            ·
          </span>
          v{version}
        </p>
      </footer>
    </div>
  );
}

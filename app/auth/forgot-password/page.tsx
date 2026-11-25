import Image from "next/image";
import Link from "next/link";
import { ForgotPasswordForm } from "@/components/forgot-password-form";

export default function Page() {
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
          <ForgotPasswordForm />
        </div>
        <p className="mt-8 max-w-sm text-center text-xs text-rc-gray-400">
          Need help?{" "}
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
        <Link
          href="/auth/login"
          className="text-sm font-medium text-rc-gray-400 transition-colors hover:text-rc-navy"
        >
          ← Back to login
        </Link>
      </footer>
    </div>
  );
}

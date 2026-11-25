import { Button } from "@/components/ui/button";
import {
  LEGAL_COPYRIGHT_YEAR,
  LEGAL_COUNSEL_NOTICE,
  LEGAL_LAST_UPDATED,
} from "@/lib/public/legal-content";
import { cn } from "@/lib/utils";
import { ArrowLeft, Scale, Shield } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

type LegalPageVariant = "terms" | "privacy";

const VARIANT_CONFIG: Record<
  LegalPageVariant,
  {
    title: string;
    description: string;
    icon: typeof Scale;
    siblingHref: string;
    siblingLabel: string;
  }
> = {
  terms: {
    title: "Terms of Service",
    description:
      "Please read these terms carefully before using ReplyCleverly. They govern your access to and use of our platform.",
    icon: Scale,
    siblingHref: "/public/privacy-policy",
    siblingLabel: "Privacy Policy",
  },
  privacy: {
    title: "Privacy Policy",
    description:
      "Learn how ReplyCleverly collects, uses, and protects personal information when you use our platform.",
    icon: Shield,
    siblingHref: "/public/terms",
    siblingLabel: "Terms of Service",
  },
};

export function LegalPageLayout({
  variant,
  children,
}: {
  variant: LegalPageVariant;
  children: ReactNode;
}) {
  const config = VARIANT_CONFIG[variant];
  const Icon = config.icon;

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

      <header className="relative z-10 border-b border-rc-gray-100/80 bg-white/60 px-4 py-5 backdrop-blur-sm md:px-8">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <Link href="/" className="inline-flex shrink-0 items-center">
            <Image
              src="/logo/rc-logo-long.svg"
              alt="ReplyCleverly"
              width={180}
              height={48}
              className="h-9 w-auto md:h-10"
              priority
            />
          </Link>
          <Button
            asChild
            variant="outline"
            className="hidden h-9 rounded-[10px] border-rc-gray-100 bg-white text-sm font-medium text-rc-navy shadow-none hover:border-rc-navy/20 hover:bg-rc-off-white hover:text-rc-navy sm:inline-flex"
          >
            <Link href="/">
              <ArrowLeft aria-hidden />
              Back to home
            </Link>
          </Button>
        </div>
      </header>

      <main className="relative z-10 flex-1 px-4 py-10 md:px-8 md:py-14">
        <div className="mx-auto max-w-4xl">
          <section className="mb-8 text-center md:mb-10">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rc-yellow/20 ring-4 ring-rc-yellow/10">
              <Icon className="h-7 w-7 text-rc-navy" strokeWidth={2} aria-hidden />
            </div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-rc-navy md:text-4xl">
              {config.title}
            </h1>
            <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-rc-gray-600 md:text-base">
              {config.description}
            </p>
            <p className="mt-4 text-xs font-medium uppercase tracking-wider text-rc-gray-400">
              Last updated: {LEGAL_LAST_UPDATED}
            </p>

            <nav
              aria-label="Legal documents"
              className="mt-6 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-rc-gray-100 bg-white p-1 shadow-sm"
            >
              <Link
                href="/public/terms"
                className={cn(
                  "rounded-full px-4 py-2 text-sm font-medium transition-colors",
                  variant === "terms"
                    ? "bg-rc-navy text-white"
                    : "text-rc-gray-400 hover:text-rc-navy",
                )}
              >
                Terms of Service
              </Link>
              <Link
                href="/public/privacy-policy"
                className={cn(
                  "rounded-full px-4 py-2 text-sm font-medium transition-colors",
                  variant === "privacy"
                    ? "bg-rc-navy text-white"
                    : "text-rc-gray-400 hover:text-rc-navy",
                )}
              >
                Privacy Policy
              </Link>
            </nav>
          </section>

          <div
            role="note"
            className="mb-6 rounded-[12px] border border-rc-yellow/30 bg-rc-yellow/10 px-4 py-3 text-sm leading-relaxed text-rc-navy"
          >
            <span className="font-semibold">Note: </span>
            {LEGAL_COUNSEL_NOTICE}
          </div>

          <article className="rounded-[20px] border border-rc-gray-100 bg-white p-6 shadow-[0_4px_32px_rgba(15,31,61,0.08)] md:p-10">
            {children}
          </article>

          <div className="mt-8 flex flex-col items-center justify-between gap-4 sm:flex-row">
            <Link
              href={config.siblingHref}
              className="text-sm font-semibold text-rc-navy underline-offset-4 transition-colors hover:text-rc-navy-light hover:underline"
            >
              View {config.siblingLabel} →
            </Link>
            <Button
              asChild
              className="h-11 rounded-[10px] bg-rc-navy px-6 font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
            >
              <Link href="/">
                <ArrowLeft aria-hidden />
                Back to home
              </Link>
            </Button>
          </div>
        </div>
      </main>

      <footer className="relative z-10 border-t border-rc-gray-100/80 bg-white/60 px-4 py-6 text-center backdrop-blur-sm md:px-8">
        <p className="text-xs text-rc-gray-400">
          © {LEGAL_COPYRIGHT_YEAR} ReplyCleverly. All rights reserved.
        </p>
      </footer>
    </div>
  );
}

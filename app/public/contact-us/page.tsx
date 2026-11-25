import { ContactForm } from "@/components/contact/contact-form";
import { ContactInfoPanel } from "@/components/contact/contact-info-panel";
import { Button } from "@/components/ui/button";
import { LEGAL_COPYRIGHT_YEAR } from "@/lib/public/legal-content";
import { ArrowLeft, MessageCircle } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact Us | ReplyCleverly",
  description:
    "Get in touch with the ReplyCleverly team for support, sales, and partnership inquiries.",
};

export default function ContactUsPage() {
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
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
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
            className="hidden h-9 rounded-[10px] border-rc-gray-100 bg-white text-sm font-medium text-rc-navy shadow-none hover:border-rc-navy/20 hover:bg-rc-off-white sm:inline-flex"
          >
            <Link href="/">
              <ArrowLeft aria-hidden />
              Back to home
            </Link>
          </Button>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 py-10 md:px-8 md:py-14">
        <section className="mb-8 text-center md:mb-10">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rc-yellow/20 ring-4 ring-rc-yellow/10">
            <MessageCircle
              className="h-7 w-7 text-rc-navy"
              strokeWidth={2}
              aria-hidden
            />
          </div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-rc-navy md:text-4xl">
            Contact Us
          </h1>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-rc-gray-600 md:text-base">
            Have a question about ReplyCleverly? Send us a message and our team
            will get back to you as soon as possible.
          </p>
        </section>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-start lg:gap-10">
          <ContactInfoPanel />
          <ContactForm />
        </div>

        <div className="mt-8 flex justify-center sm:hidden">
          <Button
            asChild
            variant="outline"
            className="h-11 rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none"
          >
            <Link href="/">
              <ArrowLeft aria-hidden />
              Back to home
            </Link>
          </Button>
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

"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const FOOTER_LINKS = {
  Features: [
    { label: "Channels", href: "#features" },
    { label: "How It Works", href: "#difference" },
    { label: "FAQ", href: "#faq" },
  ],
  Resources: [
    { label: "Contact Support", href: "/public/contact-us" },
    { label: "Sign Up", href: "/auth/sign-up" },
    { label: "Login", href: "/auth/login" },
  ],
  Company: [
    { label: "About Us", href: "#" },
    { label: "Privacy Policy", href: "/public/privacy-policy" },
    { label: "Terms of Service", href: "/public/terms" },
  ],
} as const;

export function LandingFooter() {
  const [email, setEmail] = useState("");

  return (
    <footer className="bg-rc-footer px-4 py-14 md:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Image
              src="/logo/rc-logo-long-invert.svg"
              alt="ReplyCleverly"
              width={160}
              height={44}
              className="mb-4 h-9 w-auto"
            />
            <p className="font-display text-lg font-bold leading-snug text-white/80">
              The AI Brain for your
              <br />
              Business Conversation.
            </p>
            <form
              id="footer-newsletter"
              className="mt-6 flex max-w-sm gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setEmail("");
              }}
            >
              <Label htmlFor="footer-newsletter-email" className="sr-only">
                Email address
              </Label>
              <Input
                id="footer-newsletter-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Your email"
                required
                className="h-auto min-w-0 flex-1 rounded-[10px] border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white shadow-none placeholder:text-white/30 focus-visible:border-rc-yellow/50 focus-visible:ring-rc-yellow/30"
              />
              <Button
                type="submit"
                className="shrink-0 rounded-[10px] bg-rc-yellow font-display text-sm font-bold text-rc-navy shadow-none hover:bg-rc-yellow-light h-auto"
              >
                Subscribe
              </Button>
            </form>
          </div>

          {Object.entries(FOOTER_LINKS).map(([title, links]) => (
            <div key={title}>
              <h5 className="mb-3.5 font-display text-[0.82rem] font-bold tracking-wide text-white/75">
                {title}
              </h5>
              {links.map((link) => (
                <Link
                  key={link.label}
                  href={link.href}
                  className="mb-2 block text-[0.79rem] text-white/35 transition-colors duration-200 hover:text-rc-yellow"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          ))}
        </div>

        <div className="flex flex-col items-center justify-between gap-4 border-t border-white/10 pt-6 text-[0.78rem] text-white/30 sm:flex-row">
          <p>© 2026 ReplyCleverly. All Rights Reserved.</p>
          <div className="flex gap-5">
            <Link
              href="/public/privacy-policy"
              className="transition-colors hover:text-rc-yellow"
            >
              Privacy
            </Link>
            <Link
              href="/public/terms"
              className="transition-colors hover:text-rc-yellow"
            >
              Terms
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}

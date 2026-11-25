"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ThemeSelector } from "@/components/theme/theme-selector";

const NAV_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#difference", label: "Why Us" },
  { href: "#reviews", label: "Reviews" },
  { href: "#faq", label: "FAQ" },
  { href: "#setup", label: "Setup" },
] as const;

export function LandingHeader({ authSlot }: { authSlot: React.ReactNode }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-[2000] border-b transition-shadow duration-300 ${
        scrolled
          ? "border-rc-gray-100/60 shadow-[0_2px_24px_rgba(15,31,61,0.1)]"
          : "border-rc-gray-100/60"
      }`}
      style={{
        background: "rgba(255,255,255,0.65)",
        backdropFilter: "blur(32px) saturate(2)",
        WebkitBackdropFilter: "blur(32px) saturate(2)",
      }}
    >
      <nav className="mx-auto flex h-[72px] max-w-7xl items-center gap-2 px-4 md:px-8">
        <Link href="/" className="flex shrink-0 items-center">
          <Image
            src="/logo/rc-logo-long.svg"
            alt="ReplyCleverly"
            width={180}
            height={48}
            className="h-10 w-auto"
            priority
          />
        </Link>

        <div className="hidden flex-1 items-center justify-center gap-0.5 lg:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-[9px] px-3.5 py-2 text-[1.05rem] font-medium text-rc-gray-600 transition-colors duration-200 hover:bg-rc-off-white hover:text-rc-navy"
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          <ThemeSelector variant="landing" align="end" />
          {authSlot}
        </div>
      </nav>
    </header>
  );
}

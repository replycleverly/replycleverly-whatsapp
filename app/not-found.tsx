import { Button } from "@/components/ui/button";
import { Compass, House, LifeBuoy } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

export const metadata = {
  title: "Page not found | ReplyCleverly",
};

export default function NotFound() {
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
        <div className="w-full max-w-[420px] rounded-[20px] border border-rc-gray-100 bg-white p-6 shadow-[0_4px_32px_rgba(15,31,61,0.12)] md:p-8">
          <div className="mb-6 flex flex-col items-center text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rc-yellow/20 ring-4 ring-rc-yellow/10">
              <Compass
                className="h-7 w-7 text-rc-navy"
                strokeWidth={2}
                aria-hidden
              />
            </div>
            <p className="font-display text-5xl font-extrabold tracking-tight text-rc-navy">
              404
            </p>
            <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-rc-navy">
              Page not found
            </h1>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-rc-gray-600">
              The page you&apos;re looking for doesn&apos;t exist or may have
              been moved. Check the address, or head back to safer ground.
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <Button
              asChild
              className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
            >
              <Link href="/">
                <House aria-hidden />
                Back to home
              </Link>
            </Button>

            <Button
              asChild
              variant="ghost"
              className="h-11 w-full rounded-[10px] font-medium text-rc-gray-400 hover:bg-rc-off-white hover:text-rc-navy"
            >
              <Link href="/public/contact-us">
                <LifeBuoy aria-hidden />
                Contact support
              </Link>
            </Button>
          </div>
        </div>
      </main>

      <footer className="relative z-10 px-4 py-6 text-center md:px-8">
        <Link
          href="/"
          className="text-sm font-medium text-rc-gray-400 transition-colors hover:text-rc-navy"
        >
          ← Back to home
        </Link>
      </footer>
    </div>
  );
}

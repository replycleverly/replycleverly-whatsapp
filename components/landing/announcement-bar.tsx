"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import Link from "next/link";

export function AnnouncementBar() {
  const [visible, setVisible] = useState(true);

  if (!visible) return null;

  return (
    <Alert
      role="alert"
      className="relative flex items-center justify-center rounded-none border-0 bg-rc-yellow px-5 py-2.5 pr-12 text-rc-navy shadow-none"
    >
      <AlertDescription className="col-start-auto w-full justify-items-center text-center text-[0.85rem] font-medium text-rc-navy [&_p]:mx-auto [&_p]:leading-normal">
        <p className="flex flex-wrap items-center justify-center gap-x-1 text-center">
          🚀 <strong>ReplyCleverly is launching soon.</strong>{" "}
          <Button
            variant="link"
            asChild
            className="h-auto p-0 font-extrabold text-rc-navy underline underline-offset-2"
          >
            <Link href="#footer-newsletter">Join the waitlist →</Link>
          </Button>
        </p>
      </AlertDescription>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => setVisible(false)}
        className="absolute right-2 top-1/2 size-8 -translate-y-1/2 text-rc-navy/50 hover:bg-rc-navy/10 hover:text-rc-navy"
        aria-label="Dismiss announcement"
      >
        <X className="size-4" />
      </Button>
    </Alert>
  );
}

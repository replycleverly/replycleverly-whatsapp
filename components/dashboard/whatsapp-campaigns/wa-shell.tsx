"use client";

import { Contact, LayoutDashboard, Megaphone, MessageSquareText, Workflow, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const BASE = "/dashboard/marketing/whatsapp";

/** Full-height wizards paint their own sidebar and steps, so the menu steps aside for them. */
const WIZARD_PREFIXES = [`${BASE}/campaign-wizard`, `${BASE}/reminder-wizard`, `${BASE}/drip-wizard`];

type Step = {
  href: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  num?: number;
  /** Other paths that belong to this step. */
  also?: string[];
};

const STEPS: Step[] = [
  { href: BASE, label: "Overview", hint: "Where you are", icon: LayoutDashboard },
  {
    href: `${BASE}/templates`,
    label: "Templates",
    hint: "Write and approve messages",
    icon: MessageSquareText,
    num: 1,
    also: [`${BASE}/template-wizard`, `${BASE}/library`, `${BASE}/flows`],
  },
  { href: `${BASE}/contacts`, label: "Contacts", hint: "Who agreed to hear from you", icon: Contact, num: 2 },
  { href: `${BASE}/campaigns`, label: "Campaigns", hint: "Send and see results", icon: Megaphone, num: 3, also: [`${BASE}/campaign-wizard`] },
  {
    href: `${BASE}/automations`,
    label: "Automations",
    hint: "Reminders and drip series",
    icon: Workflow,
    num: 4,
    also: [`${BASE}/reminder-wizard`, `${BASE}/drip-wizard`],
  },
];

function isActive(step: Step, pathname: string): boolean {
  if (step.href === BASE) return pathname === BASE;
  return [step.href, ...(step.also ?? [])].some((h) => pathname === h || pathname.startsWith(`${h}/`));
}

/**
 * The setup menu of WhatsApp Campaigns: one clearly boxed, standard-size tile per step in a row along the top
 * (number, name and a short hint), so each is easy to see and click. On narrow screens the tiles wrap onto more rows.
 */
export function WaShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (WIZARD_PREFIXES.some((p) => pathname.startsWith(p))) return <>{children}</>;
  const current = STEPS.find((s) => isActive(s, pathname));

  return (
    <div className="flex min-h-full flex-col gap-4">
      <nav aria-label="WhatsApp Campaigns" className="space-y-3">
        <ol className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
          {STEPS.map((s) => {
            const active = current?.href === s.href;
            return (
              <li key={s.href}>
                <Link
                  href={s.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group flex h-full min-h-[60px] items-center gap-2.5 rounded-xl border px-3 py-2.5 shadow-sm transition-all",
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]"
                      : "border-foreground/20 bg-[var(--bg-elevated)] hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[13px] font-bold",
                      active ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]" : "border-foreground/25 text-foreground/70 group-hover:border-[var(--accent)]",
                    )}
                  >
                    {s.num ?? <s.icon className="size-4" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className={cn("block text-[14px]", active ? "font-bold text-foreground" : "font-semibold text-foreground")}>{s.label}</span>
                    <span className="mt-0.5 block truncate text-[11.5px] leading-snug text-muted-foreground">{s.hint}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

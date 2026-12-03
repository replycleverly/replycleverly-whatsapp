"use client";

import { Contact, LayoutDashboard, Megaphone, MessageSquareText, Settings, Workflow, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const BASE = "/dashboard/marketing/whatsapp";

/** Full-height wizards paint their own sidebar and steps, so the menu steps aside for them. */
const WIZARD_PREFIXES = [`${BASE}/campaign-wizard`, `${BASE}/reminder-wizard`, `${BASE}/drip-wizard`, `${BASE}/journey-wizard`];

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
    hint: "Reminders, drips and journeys",
    icon: Workflow,
    num: 4,
    also: [`${BASE}/reminder-wizard`, `${BASE}/drip-wizard`, `${BASE}/journey-wizard`, `${BASE}/journeys`],
  },
  { href: `${BASE}/settings`, label: "Settings", hint: "Profile, catalogue, calling", icon: Settings },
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
    // shrink-0: a page taller than the window must grow the scroll area, not overflow it (the last box was
    // cut off at the bottom edge). pb-6 leaves breathing room under the last box.
    <div className="flex min-h-full shrink-0 flex-col gap-4 pb-6">
      <nav aria-label="WhatsApp Campaigns" className="space-y-3">
        <ol className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
          {STEPS.map((s) => {
            const active = current?.href === s.href;
            return (
              <li key={s.href}>
                <Link
                  href={s.href}
                  aria-current={active ? "page" : undefined}
                  className={cn("wa-tile group flex h-full min-h-[60px] items-center gap-2.5 px-3 py-2.5", active && "active")}
                >
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-[12px] border-[1.5px] text-[13px] font-bold",
                      active ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]" : "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]",
                    )}
                  >
                    {s.num ?? <s.icon className="size-4" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block font-display text-[13.5px] font-bold text-[var(--text-primary)]">{s.label}</span>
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

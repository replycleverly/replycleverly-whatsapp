"use client";

import {
  Boxes,
  ChevronDown,
  Clock3,
  Grid2x2,
  GalleryHorizontal,
  Library,
  MessageSquare,
  Phone,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Wallet,
  Truck,
  ShoppingCart,
} from "lucide-react";
import Link from "next/link";
import { useState, type ComponentType } from "react";

import {
  CATEGORY_GUIDE,
  OFFERED_TYPES,
  templateTypeInfo,
  type TemplateTypeInfo,
  type WaTemplateType,
} from "@/lib/whatsapp-campaigns/template-types";
import { cn } from "@/lib/utils";

import { TemplateDemo } from "./template-demos";

/** Types that have a recorded preview video in public/template-videos (the others use the animated demo). */
const VIDEO_TYPES: WaTemplateType[] = ["custom", "flows", "auth", "lto", "carousel", "catalog", "mpm", "call_permission"];

function TypePreview({ type, businessName }: { type: WaTemplateType; businessName: string }) {
  const [failed, setFailed] = useState<WaTemplateType | null>(null);
  if (!VIDEO_TYPES.includes(type) || failed === type) return <TemplateDemo type={type} businessName={businessName} />;
  return (
    <video
      key={type}
      className="aspect-[9/16] w-[250px] max-w-full rounded-[22px] bg-[#eef1f4] object-cover shadow-[0_18px_50px_-18px_rgba(0,0,0,0.45)]"
      src={`/template-videos/${type}.mp4`}
      poster={`/template-videos/${type}.jpg`}
      autoPlay
      loop
      muted
      playsInline
      preload="auto"
      aria-label={`How a ${templateTypeInfo(type).label} template looks on WhatsApp`}
      onError={() => setFailed(type)}
    />
  );
}

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  message: MessageSquare,
  grid: Grid2x2,
  shield: ShieldCheck,
  clock: Clock3,
  carousel: GalleryHorizontal,
  bag: ShoppingBag,
  box: Boxes,
  phone: Phone,
  truck: Truck,
  receipt: Receipt,
  cart: ShoppingCart,
  wallet: Wallet,
};

export const ACCENT: Record<TemplateTypeInfo["accent"], { tile: string; chip: string; ring: string }> = {
  blue: { tile: "bg-sky-500/12 text-sky-600 dark:text-sky-400", chip: "bg-sky-500/12 text-sky-700 dark:text-sky-300", ring: "ring-sky-500/40" },
  indigo: { tile: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400", chip: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300", ring: "ring-indigo-500/40" },
  green: { tile: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400", chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300", ring: "ring-emerald-500/40" },
  amber: { tile: "bg-amber-500/15 text-amber-600 dark:text-amber-400", chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300", ring: "ring-amber-500/40" },
  purple: { tile: "bg-violet-500/12 text-violet-600 dark:text-violet-400", chip: "bg-violet-500/12 text-violet-700 dark:text-violet-300", ring: "ring-violet-500/40" },
  orange: { tile: "bg-orange-500/12 text-orange-600 dark:text-orange-400", chip: "bg-orange-500/12 text-orange-700 dark:text-orange-300", ring: "ring-orange-500/40" },
  teal: { tile: "bg-teal-500/12 text-teal-600 dark:text-teal-400", chip: "bg-teal-500/12 text-teal-700 dark:text-teal-300", ring: "ring-teal-500/40" },
  rose: { tile: "bg-rose-500/12 text-rose-600 dark:text-rose-400", chip: "bg-rose-500/12 text-rose-700 dark:text-rose-300", ring: "ring-rose-500/40" },
  slate: { tile: "bg-slate-500/12 text-slate-600", chip: "bg-slate-500/12 text-slate-700", ring: "ring-slate-500/40" },
};

export function TypeIcon({ icon, className }: { icon: string; className?: string }) {
  const I = ICONS[icon] ?? MessageSquare;
  return <I className={className} />;
}

export function TemplatePicker({
  businessName,
  onPick,
  libraryHref,
}: {
  businessName: string;
  onPick: (type: WaTemplateType) => void;
  libraryHref: string;
}) {
  const [active, setActive] = useState<WaTemplateType>("custom");
  const [guide, setGuide] = useState(false);
  const info = templateTypeInfo(active);
  const accent = ACCENT[info.accent];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div>
        <div className="mb-4 flex items-start gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-[13px] font-bold text-background">1</span>
          <div>
            <h2 className="font-display text-lg font-bold leading-tight">Choose a template type</h2>
            <p className="text-[13.5px] text-muted-foreground">Hover a type to watch how it looks on a customer&apos;s phone, then click to start.</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {OFFERED_TYPES.map((t) => {
            const a = ACCENT[t.accent];
            return (
              <button
                key={t.id}
                type="button"
                onMouseEnter={() => setActive(t.id)}
                onFocus={() => setActive(t.id)}
                onClick={() => onPick(t.id)}
                className={cn(
                  "group relative flex min-h-[148px] flex-col items-center rounded-2xl border bg-[var(--bg-elevated)] px-3 pb-3 pt-4 text-center transition-all duration-200",
                  "hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2",
                  active === t.id ? cn("border-transparent shadow-md ring-2", a.ring) : "border-[var(--border)]",
                )}
              >
                <span className={cn("mb-2.5 flex size-11 items-center justify-center rounded-xl transition-transform group-hover:scale-110", a.tile)}>
                  <TypeIcon icon={t.icon} className="size-5" />
                </span>
                <span className="text-[14px] font-semibold leading-tight">{t.label}</span>
                <span className="mt-1 text-[12px] leading-snug text-muted-foreground">{t.summary}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
          <Link href={libraryHref} className="inline-flex items-center gap-1.5 font-medium text-[var(--accent)] hover:underline">
            <Library className="size-4" aria-hidden /> Browse Meta&apos;s ready-made templates
          </Link>
          <button type="button" onClick={() => setGuide((g) => !g)} className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground">
            Not sure? View category guide <ChevronDown className={cn("size-4 transition-transform", guide && "rotate-180")} aria-hidden />
          </button>
        </div>

        {guide ? (
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {CATEGORY_GUIDE.map((c) => (
              <div key={c.value} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">{c.label}</p>
                  <span className="rounded-full bg-[var(--bg-hover)] px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{c.cost}</span>
                </div>
                <p className="mb-2 text-[12.5px] text-muted-foreground">{c.tagline}</p>
                <ul className="space-y-1 text-[12.5px]">
                  {c.examples.map((e) => (
                    <li key={e} className="flex gap-1.5">
                      <span className="text-muted-foreground">•</span> {e}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Animated preview */}
      <aside className="lg:sticky lg:top-2 lg:self-start">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12.5px] font-semibold", accent.chip)}>
              <TypeIcon icon={info.icon} className="size-3.5" /> {info.label}
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Preview</span>
          </div>
          <div className="flex justify-center">
            <TypePreview type={active} businessName={businessName} />
          </div>
          <p className="mt-4 text-[13.5px] font-semibold">{info.summary}</p>
          <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{info.explain}</p>
          <ul className="mt-2.5 space-y-1.5 text-[12.5px]">
            {info.points.map((p) => (
              <li key={p} className="flex gap-2">
                <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", accent.tile.split(" ")[0])} /> <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

"use client";

import { Check, Copy, ExternalLink, List, MousePointer2, Phone, Plus, ShoppingBag, Truck } from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import type { WaTemplateType } from "@/lib/whatsapp-campaigns/template-types";
import { cn } from "@/lib/utils";

import { BubbleButton, ChatPhone, MediaBlock, MsgBubble, StockPic } from "./template-preview";

/**
 * Animated "how it will look" demos for the template type picker. Each type is a short looping scene
 * (bubble pops in, the customer taps a button, a sheet slides up...) built from CSS keyframes in
 * globals.css (.wa-*). They restart every few seconds, and show their final state when the person's
 * system asks for reduced motion.
 */

const LOOP_MS = 9000;

function At({ delay = 0, className, children, kind = "wa-pop" }: { delay?: number; className?: string; children: ReactNode; kind?: "wa-pop" | "wa-fade" }) {
  const style: CSSProperties = { animationDelay: `${delay}s` };
  return (
    <div className={cn(kind, className)} style={style}>
      {children}
    </div>
  );
}

/** A finger tapping the button it sits inside. */
function Tap({ delay }: { delay: number }) {
  return (
    <span className="pointer-events-none absolute right-[22%] top-1/2 z-10">
      <MousePointer2 className="wa-cursor size-5 fill-[#111b21] text-white drop-shadow" style={{ animationDelay: `${delay}s` }} aria-hidden />
      <span className="wa-tap-ring" style={{ animationDelay: `${delay + 0.85}s` }} />
    </span>
  );
}

function TapButton({ icon, label, tap, last }: { icon?: ReactNode; label: string; tap?: number; last?: boolean }) {
  return (
    <div className="relative">
      <BubbleButton icon={icon} label={label} className={last ? "" : ""} />
      {tap !== undefined ? <Tap delay={tap} /> : null}
    </div>
  );
}

function Sheet({ delay, children, title }: { delay: number; title: string; children: ReactNode }) {
  return (
    <div className="absolute inset-x-0 bottom-0 z-20 px-2 pb-2">
      <div className="wa-sheet rounded-2xl bg-white p-3 text-[12px] text-[#111b21] shadow-[0_-10px_30px_-10px_rgba(0,0,0,0.4)]" style={{ animationDelay: `${delay}s` }}>
        <div className="mx-auto mb-2 h-1 w-8 rounded-full bg-[#d1d7db]" />
        <p className="mb-2 text-center text-[13px] font-semibold">{title}</p>
        {children}
      </div>
    </div>
  );
}

function Countdown() {
  const [s, setS] = useState(2 * 3600 + 14 * 60 + 9);
  useEffect(() => {
    const t = setInterval(() => setS((x) => (x > 0 ? x - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, []);
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    <span className="tabular-nums">
      {p(Math.floor(s / 3600))}:{p(Math.floor((s % 3600) / 60))}:{p(s % 60)}
    </span>
  );
}

/* ───────────────────────────── scenes ───────────────────────────── */

function CustomScene() {
  return (
    <At delay={0.2}>
      <MsgBubble
        footer={
          <>
            <TapButton icon={<ExternalLink className="size-3.5" aria-hidden />} label="Shop now" tap={2.4} />
            <BubbleButton icon={<Phone className="size-3.5" aria-hidden />} label="Call us" />
          </>
        }
      >
        <MediaBlock kind="image" tone="rose" emoji="👗" />
        <div className="px-2.5 pt-2 pb-1">
          <p className="font-semibold">Hi Sara 👋</p>
          <p className="mt-0.5">
            Enjoy <b>20% off</b> your next order this week.
          </p>
          <p className="mt-1.5 text-[11px] text-[#667781]">Reply STOP to unsubscribe</p>
        </div>
      </MsgBubble>
    </At>
  );
}

function FlowsScene() {
  return (
    <>
      <At delay={0.2}>
        <MsgBubble footer={<TapButton icon={<List className="size-3.5" aria-hidden />} label="Open form" tap={2.2} />}>
          <MediaBlock kind="image" tone="purple" emoji="🧘" />
          <div className="px-2.5 pt-2 pb-1">Reserve your spot in 30 seconds. Tap below to fill in the form.</div>
        </MsgBubble>
      </At>
      <Sheet delay={3.3} title="Sign up">
        <div className="space-y-2">
          {[
            ["Full name", "Emma Johnson"],
            ["Email", "emma.johnson@example.com"],
            ["Phone", "+974 5512 3456"],
          ].map(([label, value], i) => (
            <div key={label} className="rounded-md border border-[#d1d7db] bg-white px-2.5 py-1.5">
              <p className="text-[10px] text-[#667781]">{label}</p>
              <p className="wa-fade h-4 text-[12px] font-medium" style={{ animationDelay: `${4 + i * 0.7}s` }}>
                {value}
              </p>
            </div>
          ))}
          <div className="wa-fade rounded-full bg-[#25d366] py-2 text-center font-semibold text-white" style={{ animationDelay: "6.4s" }}>
            Submit
          </div>
        </div>
      </Sheet>
    </>
  );
}

function AuthScene() {
  return (
    <>
      <At delay={0.2}>
        <MsgBubble footer={<TapButton icon={<Copy className="size-3.5" aria-hidden />} label="Copy code" tap={2} />}>
          <div className="px-2.5 pt-2 pb-1">
            <p>
              <b>797011</b> is your verification code. For your security, do not share this code.
            </p>
            <p className="mt-1.5 text-[11px] italic text-[#667781]">This code expires in 10 minutes.</p>
          </div>
        </MsgBubble>
      </At>
      <At delay={3.1} className="absolute inset-x-0 bottom-6 flex justify-center" kind="wa-fade">
        <span className="flex items-center gap-1.5 rounded-full bg-[#111b21]/90 px-3 py-1.5 text-[11.5px] font-medium text-white">
          <Check className="size-3.5 text-[#25d366]" aria-hidden /> Code copied
        </span>
      </At>
    </>
  );
}

function LtoScene() {
  return (
    <At delay={0.2}>
      <MsgBubble
        footer={
          <>
            <TapButton icon={<Copy className="size-3.5" aria-hidden />} label="Copy code" tap={2.6} />
            <BubbleButton icon={<ExternalLink className="size-3.5" aria-hidden />} label="Start shopping" />
          </>
        }
      >
        <MediaBlock kind="image" tone="amber" emoji="👟" />
        <div className="mx-1.5 mt-1.5 flex items-center gap-2.5 rounded-lg bg-[#f0f2f5] p-2">
          <OfferChip />
        </div>
        <div className="px-2.5 pt-2 pb-1">
          <p>
            Starting now! Buy two, get one free on the <b>new collection</b>.
          </p>
        </div>
      </MsgBubble>
    </At>
  );
}

function OfferChip() {
  return (
    <div className="flex w-full items-center gap-2.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#d9fdd3] text-[#1f9d55]">🎁</span>
      <div className="leading-tight">
        <p className="text-[13px] font-semibold">Buy 2 get 1 free</p>
        <p className="text-[11px] text-[#667781]">
          Offer ends in <Countdown />
        </p>
      </div>
    </div>
  );
}

function CarouselScene() {
  const cards = [
    { name: "Summer dress", emoji: "👗", tone: "rose" },
    { name: "Running shoes", emoji: "👟", tone: "blue" },
    { name: "Travel backpack", emoji: "🎒", tone: "green" },
    { name: "Classic watch", emoji: "⌚", tone: "amber" },
  ] as const;
  return (
    <>
      <At delay={0.2}>
        <MsgBubble className="mb-2">
          <div className="px-2.5 pt-2 pb-1">New arrivals just landed. Swipe to see more 👉</div>
        </MsgBubble>
      </At>
      <At delay={0.9} className="-mx-2 overflow-hidden px-2">
        <div className="wa-scroll-track flex gap-2">
          {cards.map((c) => (
            <div key={c.name} className="w-[124px] shrink-0 overflow-hidden rounded-xl bg-white text-[11px] shadow-sm">
              <StockPic emoji={c.emoji} tone={c.tone} className="h-24" emojiClassName="text-[44px]" />
              <p className="px-2 py-1.5 font-medium">{c.name}</p>
              <BubbleButton icon={<ExternalLink className="size-3" aria-hidden />} label="Buy now" className="text-[11.5px]" />
            </div>
          ))}
        </div>
      </At>
    </>
  );
}

function ShopSheet({ title, sections }: { title: string; sections: { name: string; items: [string, string, string][] }[] }) {
  let n = 0;
  return (
    <Sheet delay={3.2} title={title}>
      <div className="max-h-[230px] space-y-1.5 overflow-hidden">
        {sections.map((s) => (
          <div key={s.name}>
            <p className="mb-1 text-[11px] font-semibold text-[#027eb5]">{s.name}</p>
            {s.items.map(([name, price, emoji]) => {
              const d = 3.8 + n++ * 0.35;
              return (
                <At key={name} delay={d} className="flex items-center gap-2 py-1">
                  <StockPic emoji={emoji} tone="amber" className="size-10 shrink-0 rounded-lg" emojiClassName="text-[20px]" />
                  <span className="flex-1 leading-tight">
                    <span className="block font-medium">{name}</span>
                    <span className="text-[11px] text-[#667781]">{price}</span>
                  </span>
                  <Plus className="size-4 text-[#667781]" aria-hidden />
                </At>
              );
            })}
          </div>
        ))}
      </div>
      <At delay={5.6} className="mt-2 rounded-md bg-[#008069] py-2 text-center text-[11.5px] font-semibold tracking-wide text-white" kind="wa-fade">
        VIEW CART (1)
      </At>
    </Sheet>
  );
}

function CatalogScene() {
  return (
    <>
      <At delay={0.2}>
        <MsgBubble footer={<TapButton icon={<ShoppingBag className="size-3.5" aria-hidden />} label="View catalog" tap={2.2} />}>
          <MediaBlock kind="image" tone="green" emoji="🧺" className="h-24" />
          <div className="px-2.5 pt-2 pb-1">
            <p className="font-semibold">View our catalog on WhatsApp</p>
            <p className="mt-0.5">Browse products and add them to your cart.</p>
          </div>
        </MsgBubble>
      </At>
      <ShopSheet title="Fresh Market" sections={[{ name: "Vegetables", items: [["Carrot", "QAR 9.00", "🥕"], ["Spinach", "QAR 4.00", "🥬"], ["Tomato", "QAR 10.00", "🍅"]] }]} />
    </>
  );
}

function MpmScene() {
  return (
    <>
      <At delay={0.2}>
        <MsgBubble footer={<TapButton icon={<List className="size-3.5" aria-hidden />} label="View items" tap={2.2} />}>
          <MediaBlock kind="image" tone="amber" emoji="🍔" className="h-24" />
          <div className="px-2.5 pt-2 pb-1">
            <p className="font-semibold">Today&apos;s menu</p>
            <p className="mt-0.5">Pick your favourites from the list.</p>
          </div>
        </MsgBubble>
      </At>
      <ShopSheet
        title="Delivery menu"
        sections={[
          { name: "Burgers", items: [["Veggie burger", "QAR 13.50", "🥗"], ["Chicken burger", "QAR 14.90", "🍔"]] },
          { name: "Rolls", items: [["Falafel roll", "QAR 9.00", "🌯"]] },
        ]}
      />
    </>
  );
}

function CallScene() {
  return (
    <>
      <At delay={0.2}>
        <MsgBubble footer={<TapButton icon={<Phone className="size-3.5" aria-hidden />} label="Allow calling" tap={2.2} />}>
          <div className="px-2.5 pt-2 pb-1">Can Lucky Café give you a quick call about your order?</div>
        </MsgBubble>
      </At>
      <Sheet delay={3.3} title="Can Lucky Café call you?">
        <div className="space-y-2.5 pb-1">
          {["Always allow calls", "Temporarily allow calls", "Not now"].map((o, i) => (
            <At key={o} delay={3.9 + i * 0.3} className="flex items-center gap-2" kind="wa-fade">
              <span className={cn("flex size-4 items-center justify-center rounded-full border", i === 0 ? "wa-pulse border-[#25d366] bg-[#25d366]" : "border-[#8696a0]")}>
                {i === 0 ? <Check className="size-3 text-white" aria-hidden /> : null}
              </span>
              {o}
            </At>
          ))}
        </div>
      </Sheet>
    </>
  );
}

function RegionScene({ type }: { type: WaTemplateType }) {
  const text =
    type === "order_status"
      ? "Your order #1042 has shipped 🚚"
      : type === "checkout"
        ? "The new collection is here. Check out in one tap."
        : type === "payment_request"
          ? "Your payment of QAR 120.00 is ready."
          : "Your order #1042 is ready. Review the invoice and pay.";
  const label = type === "order_status" ? null : type === "checkout" ? "Buy now" : type === "payment_request" ? "Copy payment code" : "Review and pay";
  return (
    <At delay={0.2}>
      <MsgBubble footer={label ? <BubbleButton icon={<Truck className="size-3.5" aria-hidden />} label={label} /> : undefined}>
        <div className="px-2.5 pt-2 pb-1">{text}</div>
      </MsgBubble>
    </At>
  );
}

const SCENES: Partial<Record<WaTemplateType, () => ReactNode>> = {
  custom: () => <CustomScene />,
  flows: () => <FlowsScene />,
  auth: () => <AuthScene />,
  lto: () => <LtoScene />,
  carousel: () => <CarouselScene />,
  catalog: () => <CatalogScene />,
  mpm: () => <MpmScene />,
  call_permission: () => <CallScene />,
};

export function TemplateDemo({ type, businessName, className }: { type: WaTemplateType; businessName?: string; className?: string }) {
  const [run, setRun] = useState(0);
  useEffect(() => {
    setRun((r) => r + 1);
    const t = setInterval(() => setRun((r) => r + 1), LOOP_MS);
    return () => clearInterval(t);
  }, [type]);
  const scene = SCENES[type]?.() ?? <RegionScene type={type} />;
  return (
    <ChatPhone businessName={businessName} className={className}>
      <div key={`${type}-${run}`} className="relative min-h-[360px]">
        {scene}
      </div>
    </ChatPhone>
  );
}

"use client";

import {
  CheckCheck,
  ClipboardList,
  Clock3,
  Copy,
  ExternalLink,
  FileText,
  Gift,
  List,
  MapPin,
  Phone,
  PhoneCall,
  Play,
  Reply,
  ShoppingBag,
  X,
} from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";

import { parseWhatsAppText } from "@/lib/whatsapp-campaigns/wa-format";
import {
  isRtlText,
  orderedButtons,
  renderWithValues,
  type WaFormButton,
  type WaTemplateForm,
} from "@/lib/whatsapp-campaigns/template-schema";
import { cn } from "@/lib/utils";

/**
 * WhatsApp-style rendering of a template. One set of building blocks is used by the live preview
 * beside the builder AND by the animated demos in the type picker, so what you see while you type is
 * what the customer gets.
 */

/* ───────────────────────────── building blocks ───────────────────────────── */

export function ChatPhone({
  children,
  businessName,
  className,
  style,
}: {
  children: ReactNode;
  businessName?: string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={cn(
        "relative w-full max-w-[300px] overflow-hidden rounded-[30px] border-[7px] border-[#1c2a33] bg-[#0b141a] shadow-[0_18px_50px_-18px_rgba(0,0,0,0.55)]",
        className,
      )}
      style={style}
    >
      <div className="flex items-center gap-2 bg-[#1f2c34] px-3 py-2 text-white">
        <div className="flex size-7 items-center justify-center rounded-full bg-[#2a3942] text-[11px] font-bold">
          {(businessName || "R").slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[12.5px] font-semibold">{businessName || "Your business"}</p>
          <p className="text-[10.5px] text-[#8696a0]">Business account</p>
        </div>
      </div>
      <div className="wa-wallpaper relative min-h-[390px] overflow-hidden px-2 pb-4 pt-3">{children}</div>
    </div>
  );
}

export function MsgBubble({
  children,
  time = "12:30",
  className,
  rtl,
  footer,
}: {
  children: ReactNode;
  time?: string;
  className?: string;
  rtl?: boolean;
  footer?: ReactNode;
}) {
  return (
    <div dir={rtl ? "rtl" : "ltr"} className={cn("w-full overflow-hidden rounded-xl rounded-tl-none bg-white text-[12.5px] leading-snug text-[#111b21] shadow-sm", className)}>
      {children}
      <p className={cn("flex items-center justify-end gap-1 px-2.5 pb-1.5 text-[10px] text-[#667781]", rtl && "flex-row-reverse")}>
        {time} <CheckCheck className="size-3 text-[#53bdeb]" aria-hidden />
      </p>
      {footer}
    </div>
  );
}

export function BubbleButton({ icon, label, className, onClick }: { icon?: ReactNode; label: string; className?: string; onClick?: () => void }) {
  const cls = cn("flex items-center justify-center gap-1.5 border-t border-[#e9edef] py-2 text-[12.5px] font-medium text-[#027eb5]", className);
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cn(cls, "w-full cursor-pointer transition-colors hover:bg-[#f0f2f5]")}>
        {icon}
        <span className="truncate">{label}</span>
      </button>
    );
  }
  return (
    <div className={cls}>
      {icon}
      <span className="truncate">{label}</span>
    </div>
  );
}

/**
 * What tapping a Flow button shows in the preview: a stand-in form, so the button is not a dead end.
 * The real form is the Flow published in Meta; WhatsApp draws it when the customer taps the button.
 */
function SampleFlowSheet({ flowId, onClose }: { flowId: string; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex items-end bg-black/35" onClick={onClose}>
      <div className="wa-sheet w-full rounded-t-2xl bg-white p-3 pb-4 text-[12px] text-[#111b21]" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Sample form">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[13px] font-semibold">Your form (sample)</p>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-[#667781] hover:bg-[#f0f2f5]" aria-label="Close sample form">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="space-y-2">
          {["Full name", "Email", "Phone"].map((l) => (
            <div key={l} className="rounded-md border border-[#d1d7db] px-2.5 py-1.5">
              <p className="text-[10px] text-[#667781]">{l}</p>
              <p className="h-4 text-[#b0b8bd]">…</p>
            </div>
          ))}
          <div className="rounded-full bg-[#25d366] py-2 text-center font-semibold text-white">Submit</div>
        </div>
        <p className="mt-2.5 rounded-md bg-[#f0f2f5] p-2 text-[10.5px] leading-snug text-[#54656f]">
          Sample only. On WhatsApp the customer sees the form you build and publish in Meta{flowId ? ` (Flow ${flowId})` : ""}, with your own questions.
        </p>
      </div>
    </div>
  );
}

/** A soft picture stand-in (no stock photos): gradient + icon, or the user's own uploaded preview. */
const TONE_GRAD: Record<string, string> = {
  blue: "from-sky-200 via-blue-100 to-indigo-200",
  amber: "from-amber-200 via-orange-100 to-rose-200",
  rose: "from-rose-200 via-pink-100 to-fuchsia-200",
  green: "from-emerald-200 via-teal-100 to-lime-200",
  purple: "from-violet-200 via-fuchsia-100 to-indigo-200",
  teal: "from-teal-200 via-cyan-100 to-sky-200",
};

/** The sample picture each colour shows until the person adds their own. */
const TONE_EMOJI: Record<string, string> = { blue: "🛍️", amber: "🎁", rose: "👗", green: "🥗", purple: "🧘", teal: "🛒" };

/**
 * A friendly sample picture (soft colours, light blobs, one big illustration) used wherever a preview
 * needs an image and the person has not added one yet. `emoji` picks the illustration.
 */
export function StockPic({
  emoji,
  tone = "blue",
  className,
  emojiClassName = "text-[56px]",
  children,
}: {
  emoji?: string;
  tone?: "blue" | "amber" | "rose" | "green" | "purple" | "teal";
  className?: string;
  emojiClassName?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden bg-gradient-to-br", TONE_GRAD[tone], className)} aria-hidden>
      <span className="absolute -left-6 -top-8 size-24 rounded-full bg-white/45" />
      <span className="absolute -bottom-10 -right-6 size-28 rounded-full bg-white/35" />
      <span className="absolute right-5 top-4 size-3 rounded-full bg-white/70" />
      <span className={cn("relative leading-none drop-shadow-[0_6px_8px_rgba(0,0,0,0.18)]", emojiClassName)}>{emoji ?? TONE_EMOJI[tone]}</span>
      {children}
    </div>
  );
}

export function MediaBlock({
  kind,
  url,
  label,
  className,
  tone = "blue",
  emoji,
}: {
  kind: "image" | "video" | "document";
  url?: string;
  label?: string;
  className?: string;
  tone?: "blue" | "amber" | "rose" | "green" | "purple" | "teal";
  emoji?: string;
}) {
  if (kind === "document") {
    return (
      <div className="m-1.5 flex items-center gap-2 rounded-lg bg-[#f0f2f5] p-2.5 text-[11.5px] text-[#667781]">
        <FileText className="size-4 shrink-0" aria-hidden /> <span className="truncate">{label || "Document.pdf"}</span>
      </div>
    );
  }
  if (url && kind === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className={cn("h-32 w-full object-cover", className)} />;
  }
  return (
    <StockPic emoji={emoji} tone={tone} className={cn("h-32 w-full text-[#4b5b66]", className)} emojiClassName={className?.includes("h-24") ? "text-[44px]" : undefined}>
      {kind === "video" ? (
        <span className="absolute flex size-10 items-center justify-center rounded-full bg-black/50 text-white">
          <Play className="size-4 fill-current" aria-hidden />
        </span>
      ) : null}
      {label ? <span className="absolute bottom-1.5 left-2 rounded bg-white/60 px-1.5 py-0.5 text-[10px] font-medium text-[#4b5b66]">{label}</span> : null}
    </StockPic>
  );
}

export function LocationBlock({ className }: { className?: string }) {
  return (
    <div
      className={cn("relative flex h-28 w-full items-center justify-center overflow-hidden bg-[#dde7e0]", className)}
      style={{
        backgroundImage:
          "linear-gradient(0deg, transparent 47%, rgba(255,255,255,.85) 48%, rgba(255,255,255,.85) 52%, transparent 53%), linear-gradient(90deg, transparent 30%, rgba(255,255,255,.8) 31%, rgba(255,255,255,.8) 34%, transparent 35%), linear-gradient(90deg, transparent 68%, rgba(255,255,255,.8) 69%, rgba(255,255,255,.8) 72%, transparent 73%)",
      }}
    >
      <MapPin className="size-7 fill-rose-500 text-white drop-shadow" aria-hidden />
    </div>
  );
}

/** Body text with WhatsApp formatting and example values filled in. */
export function FormattedText({ text, values, className }: { text: string; values?: string[]; className?: string }) {
  const filled = renderWithValues(text, values ?? []);
  const segs = parseWhatsAppText(filled);
  return (
    <span className={cn("whitespace-pre-wrap break-words", className)}>
      {segs.map((s, i) => (
        <span
          key={i}
          className={cn(
            s.bold && "font-bold",
            s.italic && "italic",
            s.strike && "line-through",
            s.mono && "rounded bg-black/5 px-0.5 font-mono text-[11.5px]",
          )}
        >
          {s.text}
        </span>
      ))}
    </span>
  );
}

export function ButtonIcon({ type }: { type: WaFormButton["type"] }) {
  const cls = "size-3.5";
  if (type === "url") return <ExternalLink className={cls} aria-hidden />;
  if (type === "phone") return <Phone className={cls} aria-hidden />;
  if (type === "quick_reply") return <Reply className={cls} aria-hidden />;
  return <Copy className={cls} aria-hidden />;
}

export function ButtonRows({ buttons }: { buttons: Pick<WaFormButton, "type" | "text">[] }) {
  return (
    <div>
      {orderedButtons(buttons as WaFormButton[]).map((b, i) => (
        <BubbleButton key={i} icon={<ButtonIcon type={b.type} />} label={b.type === "copy_code" ? "Copy code" : b.text || "Button"} />
      ))}
    </div>
  );
}

/** The offer strip of a limited-time-offer template. */
export function OfferStrip({ text, hasExpiration, code }: { text: string; hasExpiration: boolean; code?: string }) {
  return (
    <div className="mx-1.5 mt-1.5 flex items-center gap-2.5 rounded-lg bg-[#f0f2f5] p-2">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#d9fdd3] text-[#1f9d55]">
        <Gift className="size-4.5" aria-hidden />
      </span>
      <div className="min-w-0 leading-tight">
        <p className="truncate text-[13px] font-semibold">{text || "Expiring offer!"}</p>
        {hasExpiration ? (
          <p className="flex items-center gap-1 text-[11px] text-[#667781]">
            <Clock3 className="size-3" aria-hidden /> Offer ends in 2 days
          </p>
        ) : null}
        {code ? <p className="text-[11px] text-[#667781]">Code {code}</p> : null}
      </div>
    </div>
  );
}

/**
 * What tapping "View catalog" / "View items" shows in the preview: a stand-in product list. On WhatsApp
 * the customer sees the real products from the catalog connected in Meta.
 */
function SampleShopSheet({ title, sections, onClose }: { title: string; sections: { name: string; items: [string, string, string][] }[]; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex items-end bg-black/35" onClick={onClose}>
      <div className="wa-sheet max-h-full w-full overflow-y-auto rounded-t-2xl bg-white p-3 pb-4 text-[12px] text-[#111b21]" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Sample products">
        <div className="mb-1.5 flex items-center justify-between">
          <p className="text-[13px] font-semibold">{title}</p>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-[#667781] hover:bg-[#f0f2f5]" aria-label="Close sample products">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        {sections.map((sec) => (
          <div key={sec.name} className="mb-1.5">
            <p className="mb-0.5 text-[11px] font-semibold text-[#027eb5]">{sec.name}</p>
            {sec.items.map(([name, price, emoji]) => (
              <div key={name} className="flex items-center gap-2 py-1">
                <StockPic emoji={emoji} tone="amber" className="size-9 shrink-0 rounded-lg" emojiClassName="text-[18px]" />
                <span className="flex-1 leading-tight">
                  <span className="block font-medium">{name}</span>
                  <span className="text-[11px] text-[#667781]">{price}</span>
                </span>
              </div>
            ))}
          </div>
        ))}
        <p className="mt-1.5 rounded-md bg-[#f0f2f5] p-2 text-[10.5px] leading-snug text-[#54656f]">
          Sample only. On WhatsApp the customer sees the real products from the catalog connected to your WhatsApp number in Meta.
        </p>
      </div>
    </div>
  );
}

const SAMPLE_CATALOG: { name: string; items: [string, string, string][] }[] = [
  { name: "Vegetables", items: [["Carrot", "QAR 9.00", "🥕"], ["Spinach", "QAR 4.00", "🥬"], ["Tomato", "QAR 10.00", "🍅"]] },
];
const SAMPLE_MPM: { name: string; items: [string, string, string][] }[] = [
  { name: "Burgers", items: [["Veggie burger", "QAR 13.50", "🥗"], ["Chicken burger", "QAR 14.90", "🍔"]] },
  { name: "Rolls", items: [["Falafel roll", "QAR 9.00", "🌯"]] },
];

/* ───────────────────────────── live preview ───────────────────────────── */

function CardMedia({ card, i }: { card: WaTemplateForm["carousel"]["cards"][number]; i: number }) {
  return (
    <MediaBlock
      kind={card.headerType}
      url={card.mediaPreview}
      tone={(["rose", "blue", "green", "amber", "purple", "teal"] as const)[i % 6]}
      className="h-24"
    />
  );
}

export function TemplatePreview({
  form,
  businessName,
  className,
}: {
  form: WaTemplateForm;
  businessName?: string;
  className?: string;
}) {
  const type = form.type ?? "custom";
  const [sheet, setSheet] = useState(false);
  const bodyText = form.body;
  const headerText = form.header.type === "text" ? renderWithValues(form.header.text, form.header.textSample ? [form.header.textSample] : []) : "";
  const rtl = isRtlText(`${headerText} ${bodyText}`);

  // Authentication: Meta writes the text.
  if (type === "auth") {
    return (
      <ChatPhone businessName={businessName} className={className}>
        <MsgBubble
          footer={<BubbleButton icon={<Copy className="size-3.5" aria-hidden />} label={form.auth.buttonText || "Copy code"} />}
        >
          <div className="px-2.5 pt-2 pb-1">
            <p>
              <b>797011</b> is your verification code.{form.auth.securityNote ? " For your security, do not share this code." : ""}
            </p>
            <p className="mt-1.5 text-[11.5px] italic text-[#667781]">This code expires in {form.auth.expiryMinutes || 10} minutes.</p>
          </div>
        </MsgBubble>
      </ChatPhone>
    );
  }

  // Carousel: intro bubble, then the swipeable cards.
  if (type === "carousel") {
    return (
      <ChatPhone businessName={businessName} className={className}>
        <MsgBubble className="mb-1.5">
          <div className="px-2.5 pt-2 pb-1">
            <FormattedText text={bodyText || "Your message will appear here…"} values={form.bodySamples} />
          </div>
        </MsgBubble>
        <div className="-mx-2 flex gap-2 overflow-x-auto px-2 pb-1">
          {form.carousel.cards.map((c, i) => (
            <div key={i} className="w-[150px] shrink-0 overflow-hidden rounded-xl bg-white text-[11.5px] text-[#111b21] shadow-sm">
              <CardMedia card={c} i={i} />
              {c.body.trim() ? (
                <p className="px-2 py-1.5">
                  <FormattedText text={c.body} values={c.bodySamples} />
                </p>
              ) : null}
              {c.buttons.map((b, j) => (
                <BubbleButton key={j} icon={<ButtonIcon type={b.type} />} label={b.text || "Button"} className="text-[11.5px]" />
              ))}
            </div>
          ))}
        </div>
      </ChatPhone>
    );
  }

  const fixedButton =
    type === "flows"
      ? { icon: <ClipboardList className="size-3.5" aria-hidden />, label: form.flow.buttonText || "Open form" }
      : type === "catalog"
        ? { icon: <ShoppingBag className="size-3.5" aria-hidden />, label: "View catalog" }
        : type === "mpm"
          ? { icon: <List className="size-3.5" aria-hidden />, label: "View items" }
          : type === "call_permission"
            ? { icon: <PhoneCall className="size-3.5" aria-hidden />, label: "Allow calling" }
            : type === "order_details"
              ? { icon: <ClipboardList className="size-3.5" aria-hidden />, label: "Review and pay" }
              : type === "checkout"
                ? { icon: <ShoppingBag className="size-3.5" aria-hidden />, label: "Buy now" }
                : type === "payment_request"
                  ? { icon: <Copy className="size-3.5" aria-hidden />, label: form.payment.method === "payment_link" ? "Open payment link" : form.payment.method === "boleto" ? "Copy Boleto code" : "Copy Pix code" }
                  : null;

  return (
    <ChatPhone businessName={businessName} className={className}>
      <MsgBubble
        rtl={rtl}
        footer={
          fixedButton ? (
            <BubbleButton icon={fixedButton.icon} label={fixedButton.label} onClick={type === "flows" || type === "catalog" || type === "mpm" ? () => setSheet(true) : undefined} />
          ) : (
            <ButtonRows buttons={form.buttons} />
          )
        }
      >
        {form.header.type === "image" || form.header.type === "video" ? (
          <MediaBlock kind={form.header.type} url={form.header.mediaPreview} label={form.header.mediaFileName} />
        ) : null}
        {form.header.type === "document" ? <MediaBlock kind="document" label={form.header.mediaFileName} /> : null}
        {form.header.type === "location" ? <LocationBlock /> : null}
        {type === "lto" ? <OfferStrip text={form.lto.text} hasExpiration={form.lto.hasExpiration} /> : null}
        <div className="px-2.5 pt-2 pb-1">
          {form.header.type === "text" && headerText ? <p className="mb-1 font-semibold">{headerText}</p> : null}
          {bodyText ? (
            <FormattedText text={bodyText} values={form.bodySamples} />
          ) : (
            <span className="text-[#8696a0]">{type === "call_permission" ? "Can we call you on WhatsApp?" : "Your message will appear here…"}</span>
          )}
          {form.footer && type !== "lto" ? <p className="mt-1.5 text-[11px] text-[#667781]">{form.footer}</p> : null}
        </div>
      </MsgBubble>
      {type === "flows" && sheet ? <SampleFlowSheet flowId={(form.flow?.flowId ?? "").trim()} onClose={() => setSheet(false)} /> : null}
      {type === "catalog" && sheet ? <SampleShopSheet title={businessName || "Your catalog"} sections={SAMPLE_CATALOG} onClose={() => setSheet(false)} /> : null}
      {type === "mpm" && sheet ? <SampleShopSheet title={headerText || "Your products"} sections={SAMPLE_MPM} onClose={() => setSheet(false)} /> : null}
    </ChatPhone>
  );
}

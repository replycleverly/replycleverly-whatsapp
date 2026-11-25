"use client";

import { ExternalLink, FileText, Image as ImageIcon, MapPin, Phone, Plus, Reply, Trash2, Type, Upload, Video, Copy, Loader2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  TEMPLATE_LIMITS,
  trackedLinkTemplateUrl,
  type WaButtonType,
  type WaFormButton,
  type WaHeaderType,
} from "@/lib/whatsapp-campaigns/template-schema";
import { cn } from "@/lib/utils";

/**
 * Small building blocks shared by the template builder and its carousel editor: the numbered section
 * card, an error-aware field, the header-type chips, the media upload box and the button editor.
 */

export function Section({
  num,
  title,
  hint,
  right,
  children,
  id,
}: {
  num?: number;
  title: string;
  hint?: string;
  right?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 shadow-[0_1px_0_rgba(0,0,0,0.02)]">
      <div className="mb-4 flex items-start gap-3">
        {num ? (
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--accent-border)] bg-[var(--accent-soft)] text-[12.5px] font-bold text-[var(--accent)]">
            {num}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[15.5px] font-bold leading-tight">{title}</h3>
          {hint ? <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{hint}</p> : null}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Field({
  name,
  label,
  hint,
  error,
  right,
  children,
  className,
}: {
  name?: string;
  label?: string;
  hint?: string;
  error?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-field={name} className={cn("space-y-1.5", className)}>
      {label ? (
        <div className="flex items-center justify-between gap-2">
          <label className="text-[13px] font-semibold">{label}</label>
          {right}
        </div>
      ) : null}
      {children}
      {error ? <p className="text-[12.5px] font-medium text-red-600 dark:text-red-400">{error}</p> : hint ? <p className="text-[12.5px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function Note({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  return (
    <p className={cn("rounded-lg px-3 py-2.5 text-[12.5px] leading-snug", tone === "warn" ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-[var(--bg-hover)] text-muted-foreground")}>
      {children}
    </p>
  );
}

/* ───────────────────────────── header type chips ───────────────────────────── */

const HEADER_META: Record<WaHeaderType, { label: string; icon: typeof Type }> = {
  none: { label: "None", icon: Type },
  text: { label: "Text", icon: Type },
  image: { label: "Image", icon: ImageIcon },
  video: { label: "Video", icon: Video },
  document: { label: "Document", icon: FileText },
  location: { label: "Location", icon: MapPin },
};

export function HeaderTypeChips({ value, options, onChange }: { value: WaHeaderType; options: WaHeaderType[]; onChange: (t: WaHeaderType) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Header type">
      {options.map((o) => {
        const M = HEADER_META[o];
        return (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={value === o}
            onClick={() => onChange(o)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors",
              value === o ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]",
            )}
          >
            {o !== "none" ? <M.icon className="size-3.5" aria-hidden /> : null}
            {M.label}
          </button>
        );
      })}
    </div>
  );
}

/* ───────────────────────────── media upload ───────────────────────────── */

const ACCEPT: Record<string, { mime: string[]; label: string }> = {
  image: { mime: ["image/jpeg", "image/png"], label: "JPG or PNG" },
  video: { mime: ["video/mp4"], label: "MP4" },
  document: { mime: ["application/pdf"], label: "PDF" },
};
const MAX_BYTES = 4 * 1024 * 1024;

export async function uploadSampleFile(file: File, kind: "image" | "video" | "document", connectionId: string): Promise<{ handle: string; preview: string }> {
  const a = ACCEPT[kind];
  if (!a.mime.includes(file.type)) throw new Error(`Choose a ${a.label} file.`);
  if (file.size > MAX_BYTES) throw new Error("The example file must be 4 MB or smaller.");
  const fd = new FormData();
  fd.append("file", file);
  fd.append("connectionId", connectionId);
  const res = await fetch("/api/whatsapp-campaigns/template-media", { method: "POST", body: fd });
  const json = (await res.json().catch(() => ({}))) as { handle?: string; error?: string };
  if (!res.ok || !json.handle) throw new Error(json.error ?? "Upload failed.");
  return { handle: json.handle, preview: kind === "image" ? URL.createObjectURL(file) : "" };
}

export function MediaUpload({
  kind,
  fileName,
  preview,
  connectionId,
  disabled,
  onUploaded,
  onError,
  compact,
}: {
  kind: "image" | "video" | "document";
  fileName: string;
  preview: string;
  connectionId: string;
  disabled?: boolean;
  onUploaded: (r: { handle: string; fileName: string; preview: string }) => void;
  onError: (message: string) => void;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const a = ACCEPT[kind];
  const done = !!fileName;

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const r = await uploadSampleFile(file, kind, connectionId);
      onUploaded({ handle: r.handle, fileName: file.name, preview: r.preview });
    } catch (e) {
      onError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <button
      type="button"
      disabled={disabled || busy}
      onClick={() => input.current?.click()}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl border border-dashed p-3 text-left transition-colors disabled:opacity-60",
        done ? "border-emerald-500/50 bg-emerald-500/5" : "border-[var(--border)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]",
        compact && "p-2.5",
      )}
    >
      <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--bg-hover)] text-muted-foreground">
        {busy ? (
          <Loader2 className="size-5 animate-spin" aria-hidden />
        ) : preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="" className="size-full object-cover" />
        ) : (
          <Upload className="size-5" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold">{busy ? "Uploading…" : done ? fileName : `Upload an example ${kind}`}</span>
        <span className="block text-[12px] text-muted-foreground">{done ? "Click to replace" : `${a.label}, up to 4 MB. Only an example for Meta's review.`}</span>
      </span>
      <input ref={input} type="file" hidden accept={a.mime.join(",")} onChange={(e) => void pick(e.target.files?.[0])} />
    </button>
  );
}

/* ───────────────────────────── button editor ───────────────────────────── */

export const BUTTON_DEFS: Record<WaButtonType, { label: string; hint: string; icon: typeof Phone; max: number }> = {
  url: { label: "Visit website", hint: "Opens a link", icon: ExternalLink, max: TEMPLATE_LIMITS.urlButtons },
  phone: { label: "Call phone number", hint: "Starts a call", icon: Phone, max: TEMPLATE_LIMITS.phoneButtons },
  quick_reply: { label: "Quick reply", hint: "One-tap answer", icon: Reply, max: TEMPLATE_LIMITS.quickReplyButtons },
  copy_code: { label: "Copy offer code", hint: "Copies a code", icon: Copy, max: TEMPLATE_LIMITS.copyCodeButtons },
};

export function defaultButton(type: WaButtonType, linkBase: string): WaFormButton {
  const tracked = type === "url" && !!linkBase;
  return {
    type,
    text: type === "url" ? "Visit website" : type === "quick_reply" ? "" : "",
    ...(tracked ? { track: true, destination: "", url: trackedLinkTemplateUrl(linkBase), urlSample: "a1b2c3d4e5f6" } : {}),
  };
}

export function ButtonEditor({
  buttons,
  onChange,
  allowed,
  maxTotal = TEMPLATE_LIMITS.buttonsTotal,
  limits,
  linkBase,
  errors,
  prefix,
  compact,
  allowTracking = true,
}: {
  buttons: WaFormButton[];
  onChange: (b: WaFormButton[]) => void;
  allowed: WaButtonType[];
  maxTotal?: number;
  limits?: Partial<Record<WaButtonType, number>>;
  linkBase: string;
  errors: Record<string, string | undefined>;
  /** Key prefix of this editor's errors, e.g. "buttons" or "cards.0.buttons". */
  prefix: string;
  compact?: boolean;
  allowTracking?: boolean;
}) {
  const setAt = (i: number, patch: Partial<WaFormButton>) => onChange(buttons.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const cap = (t: WaButtonType) => Math.min(BUTTON_DEFS[t].max, limits?.[t] ?? BUTTON_DEFS[t].max);

  return (
    <div className="space-y-3" data-field={prefix}>
      <div className="flex flex-wrap items-center gap-2">
        {allowed.map((t) => {
          const n = buttons.filter((b) => b.type === t).length;
          const full = n >= cap(t) || buttons.length >= maxTotal;
          const D = BUTTON_DEFS[t];
          return (
            <button
              key={t}
              type="button"
              disabled={full}
              onClick={() => onChange([...buttons, defaultButton(t, allowTracking ? linkBase : "")])}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1.5 text-[13px] font-medium transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-45"
              title={`${D.hint} · ${n}/${cap(t)} used`}
            >
              <Plus className="size-3.5" aria-hidden />
              <D.icon className="size-3.5" aria-hidden /> {D.label}
              <span className="text-[11px] text-muted-foreground">
                {n}/{cap(t)}
              </span>
            </button>
          );
        })}
        <span className="ml-auto text-[12px] text-muted-foreground">
          {buttons.length}/{maxTotal} buttons
        </span>
      </div>
      {errors[prefix] ? <p className="text-[12.5px] font-medium text-red-600 dark:text-red-400">{errors[prefix]}</p> : null}

      {buttons.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--border)] py-5 text-center text-[13px] text-muted-foreground">No buttons yet. Add one above if you want customers to tap.</p>
      ) : null}

      {buttons.map((b, i) => {
        const D = BUTTON_DEFS[b.type];
        const key = `${prefix}.${i}`;
        const tracked = b.type === "url" && !!b.track;
        return (
          <div key={i} className="rounded-xl border border-[var(--border)] bg-[var(--bg-body)]/40 p-3">
            <div className="mb-2.5 flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <D.icon className="size-3.5" aria-hidden />
              </span>
              <span className="text-[13px] font-semibold">{D.label}</span>
              <button type="button" onClick={() => onChange(buttons.filter((_, j) => j !== i))} className="ml-auto inline-flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-red-600" aria-label="Remove button">
                <Trash2 className="size-3.5" aria-hidden /> Remove
              </button>
            </div>
            <div className={cn("grid gap-2.5", !compact && b.type !== "copy_code" && "sm:grid-cols-2")}>
              {b.type !== "copy_code" ? (
                <Field error={errors[`${key}.text`]} hint={`${b.text.length}/${TEMPLATE_LIMITS.buttonText}`}>
                  <Input className="dashboard-input" value={b.text} placeholder="Button label" onChange={(e) => setAt(i, { text: e.target.value })} aria-invalid={!!errors[`${key}.text`]} />
                </Field>
              ) : null}
              {b.type === "phone" ? (
                <Field error={errors[`${key}.phone`]}>
                  <Input className="dashboard-input" value={b.phone ?? ""} placeholder="+97455123456" onChange={(e) => setAt(i, { phone: e.target.value })} />
                </Field>
              ) : null}
              {b.type === "copy_code" ? (
                <Field error={errors[`${key}.code`]} hint="An example for Meta's review. Each campaign sets the real code.">
                  <Input className="dashboard-input max-w-[280px]" value={b.code ?? ""} placeholder="Example code, e.g. SAVE20" onChange={(e) => setAt(i, { code: e.target.value })} />
                </Field>
              ) : null}
            </div>
            {b.type === "url" ? (
              <div className="mt-2.5 space-y-2.5">
                <Field
                  error={errors[`${key}.url`]}
                  label="Website link"
                  hint={tracked ? "The page this button opens. You can change it for each campaign." : "Opens exactly this page. End it with {{1}} to personalise the link."}
                >
                  <Input
                    className="dashboard-input"
                    value={tracked ? (b.destination ?? "") : (b.url ?? "")}
                    placeholder="https://yourshop.com/offer"
                    inputMode="url"
                    onChange={(e) => setAt(i, tracked ? { destination: e.target.value } : { url: e.target.value })}
                  />
                </Field>
                {!tracked && /\{\{1\}\}$/.test((b.url ?? "").trim()) ? (
                  <Field error={errors[`${key}.urlSample`]} label="Example for {{1}}">
                    <Input className="dashboard-input max-w-[320px]" value={b.urlSample ?? ""} placeholder="e.g. spring-sale" onChange={(e) => setAt(i, { urlSample: e.target.value })} />
                  </Field>
                ) : null}
                {allowTracking && linkBase ? (
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-[var(--accent-soft)]/60 px-3 py-2 text-[12.5px]">
                    <Checkbox
                      className="mt-0.5"
                      checked={tracked}
                      onCheckedChange={(v) =>
                        setAt(
                          i,
                          v === true
                            ? { track: true, destination: (b.url ?? "").trim() && !/\{\{1\}\}/.test(b.url ?? "") ? (b.url ?? "").trim() : (b.destination ?? ""), url: trackedLinkTemplateUrl(linkBase), urlSample: "a1b2c3d4e5f6" }
                            : { track: false, url: b.destination ?? "", urlSample: "" },
                        )
                      }
                    />
                    <span>
                      <b>Count clicks on this button (recommended).</b> Customers tap a short ReplyCleverly link that records the tap, then opens your page. The campaign report shows how many tapped.
                    </span>
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

"use client";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { summarizeComponents, type ComponentsSummary } from "@/lib/whatsapp-campaigns/template-schema";
import {
  BUILT_IN_FIELDS,
  mappingSlots,
  type VariableMapping,
  type VariableSource,
} from "@/lib/whatsapp-campaigns/variables";
import { cn } from "@/lib/utils";

import { SectionsEditor, ThumbnailPicker } from "./product-pickers";

export type ApprovedTemplate = {
  id: string;
  name: string;
  language: string;
  category: string;
  components: unknown;
  /** The WhatsApp number this template belongs to (for reading its product catalog). */
  connectionId?: string;
  /** Pre-filled destinations of click-tracked buttons (`link_<index>` -> https link), from the saved template. */
  defaultLinks?: Record<string, string>;
};

/** A picker of approved templates, showing the wording of the chosen one. */
export function TemplateSelect({
  templates,
  value,
  onChange,
}: {
  templates: ApprovedTemplate[];
  value: string;
  onChange: (id: string) => void;
}) {
  const usable = templates.filter((t) => !summarizeComponents(t.components).unsupportedReason);
  const hidden = templates.length - usable.length;
  templates = usable;
  const chosen = templates.find((t) => t.id === value);
  if (templates.length === 0) {
    return <p className="text-sm text-muted-foreground">You have no approved templates yet. Create one on the Templates page and come back once Meta approves it.</p>;
  }
  return (
    <div className="space-y-2">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="dashboard-input h-10 w-full max-w-[520px]"><SelectValue placeholder="Choose an approved template…" /></SelectTrigger>
        <SelectContent className="max-h-72">
          {templates.map((t) => <SelectItem key={t.id} value={t.id}>{t.name} · {t.language}</SelectItem>)}
        </SelectContent>
      </Select>
      {chosen ? (
        <p className="max-w-[520px] rounded-lg bg-muted/60 p-3 text-[13.5px]" dir="auto">{summarizeComponents(chosen.components).bodyText || "(No text: the template's own button or card is the message.)"}</p>
      ) : null}
      {hidden > 0 ? (
        <p className="max-w-[520px] text-[12.5px] text-muted-foreground">
          {hidden} approved template{hidden === 1 ? " isn't" : "s aren't"} listed: authentication (OTP) and order or payment templates need per-message data, so a campaign can&apos;t send them.
        </p>
      ) : null}
    </div>
  );
}

/**
 * "What goes into each blank of the template" - the same choices as the campaign wizard: a
 * contact field (with an optional fallback), fixed text, the destination of a tracked button,
 * and the file link for a media header.
 */
export function TemplateValuesEditor({
  summary,
  mapping,
  onMapping,
  mediaUrl,
  onMediaUrl,
  customFields,
  connectionId,
}: {
  connectionId?: string;
  summary: ComponentsSummary;
  mapping: VariableMapping;
  onMapping: (m: VariableMapping) => void;
  mediaUrl: string;
  onMediaUrl: (v: string) => void;
  customFields: string[];
}) {
  const slots = mappingSlots(summary);
  const hasMedia = ["IMAGE", "VIDEO", "DOCUMENT"].includes(summary.headerFormat);
  const options = [
    ...BUILT_IN_FIELDS.map((f) => ({ value: f.key, label: f.label })),
    ...customFields.map((f) => ({ value: f, label: `${f} (your column)` })),
  ];
  const set = (key: string, patch: Partial<VariableSource>) =>
    onMapping({ ...mapping, [key]: { ...(mapping[key] ?? { type: "field" as const, value: "" }), ...patch } });

  if (slots.length === 0 && !hasMedia) {
    return <p className="text-sm text-muted-foreground">This template has nothing to fill in - everyone gets exactly the same message.</p>;
  }
  return (
    <div className="space-y-3">
      {slots.map((s) => {
        const src = mapping[s.key];
        return (
          <div key={s.key} className="rounded-xl border border-border p-3.5">
            <div className="mb-2 text-[13.5px] font-semibold">{s.label}{s.optional ? <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">(optional)</span> : null}</div>
            {s.kind === "expiry" ? (
              <>
                <input
                  type="datetime-local"
                  className="dashboard-input h-10 rounded-lg px-3 text-[14px]"
                  value={toLocalInput(src?.value)}
                  onChange={(e) => set(s.key, { type: "text", value: e.target.value ? new Date(e.target.value).toISOString() : "" })}
                />
                <p className="mt-1.5 text-[12.5px] text-muted-foreground">The countdown on the message ends at this time (your device&apos;s time zone). The same end time is shown to every customer.</p>
              </>
            ) : s.kind === "location" ? (
              <Input
                className="dashboard-input max-w-[360px]"
                value={src?.value ?? ""}
                placeholder={s.key === "loc_lat" ? "25.2854" : s.key === "loc_lng" ? "51.5310" : s.key === "loc_name" ? "Lucky Café - West Bay" : "Street, city"}
                inputMode={s.key === "loc_lat" || s.key === "loc_lng" ? "decimal" : "text"}
                onChange={(e) => set(s.key, { type: "text", value: e.target.value })}
              />
            ) : s.kind === "thumb" ? (
              <ThumbnailPicker connectionId={connectionId} value={src?.value ?? ""} onChange={(v) => set(s.key, { type: "text", value: v })} />
            ) : s.kind === "sections" ? (
              <SectionsEditor connectionId={connectionId} value={src?.value ?? ""} onChange={(v) => set(s.key, { type: "text", value: v })} />
            ) : s.kind === "cardmedia" ? (
              <Input className="dashboard-input max-w-[520px]" value={src?.value ?? ""} placeholder="https://yourshop.com/images/card1.jpg" onChange={(e) => set(s.key, { type: "text", value: e.target.value })} />
            ) : s.kind === "link" ? (
              <>
                <Input className="dashboard-input max-w-[520px]" value={src?.value ?? ""} placeholder="https://yourshop.com/offer" onChange={(e) => set(s.key, { type: "text", value: e.target.value })} />
                <p className="mt-1.5 text-[12.5px] text-muted-foreground">Taps on this button are counted, then sent here.</p>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Select value={src?.type === "text" ? "__text" : src?.value || ""} onValueChange={(v) => set(s.key, v === "__text" ? { type: "text", value: "" } : { type: "field", value: v })}>
                  <SelectTrigger className="dashboard-input h-10 w-[230px]"><SelectValue placeholder="Choose…" /></SelectTrigger>
                  <SelectContent>
                    {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                    <SelectItem value="__text">Fixed text for everyone…</SelectItem>
                  </SelectContent>
                </Select>
                {src?.type === "text" ? (
                  <Input className="dashboard-input w-[240px]" value={src.value} placeholder={s.kind === "coupon" ? "e.g. SAVE20" : "Type the text"} onChange={(e) => set(s.key, { value: e.target.value })} />
                ) : src?.value ? (
                  <Input className="dashboard-input w-[200px]" value={src.fallback ?? ""} placeholder="If empty, use… (optional)" onChange={(e) => set(s.key, { fallback: e.target.value })} />
                ) : null}
              </div>
            )}
          </div>
        );
      })}
      {hasMedia ? (
        <div className={cn("rounded-xl border border-border p-3.5")}>
          <div className="mb-2 text-[13.5px] font-semibold">Header {summary.headerFormat.toLowerCase()} (public https:// link)</div>
          <Input className="dashboard-input max-w-[520px]" value={mediaUrl} onChange={(e) => onMediaUrl(e.target.value)} placeholder="https://yourshop.com/images/offer.jpg" />
        </div>
      ) : null}
    </div>
  );
}

/** ISO string -> the value a datetime-local input expects (device time zone). */
function toLocalInput(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

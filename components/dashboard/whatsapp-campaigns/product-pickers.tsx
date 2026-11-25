"use client";

import { Check, Loader2, Package, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Input } from "@/components/ui/input";
import { getCatalogStatusAction, listCatalogProductsAction } from "@/lib/whatsapp-campaigns/catalog-actions";
import type { MetaProduct } from "@/lib/whatsapp-campaigns/meta-client";
import { MPM_LIMITS, parseProductSections, type ProductSection } from "@/lib/whatsapp-campaigns/variables";
import { cn } from "@/lib/utils";

/**
 * Pick the products a Catalog or Multi-product message shows. The products are read from the catalog
 * connected to the business's WhatsApp number in Meta. If Meta can't be asked (no catalog, no permission)
 * the person says so plainly and types the product IDs by hand instead.
 */

type Catalog =
  | { state: "loading" }
  | { state: "ready"; products: MetaProduct[]; note: string | null }
  | { state: "error"; error: string };

function useCatalog(connectionId: string | undefined): Catalog {
  const [c, setC] = useState<Catalog>({ state: "loading" });
  useEffect(() => {
    let live = true;
    (async () => {
      const [status, list] = await Promise.all([getCatalogStatusAction(connectionId), listCatalogProductsAction({ connectionId })]);
      if (!live) return;
      if ("error" in list) setC({ state: "error", error: list.error });
      else setC({ state: "ready", products: list.products, note: "error" in status ? null : status.note });
    })();
    return () => {
      live = false;
    };
  }, [connectionId]);
  return c;
}

const money = (p: MetaProduct) => p.price ?? "";

function ProductRow({ p, selected, disabled, onToggle, single }: { p: MetaProduct; selected: boolean; disabled?: boolean; onToggle: () => void; single?: boolean }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled && !selected}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors",
        selected ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]",
        disabled && !selected && "cursor-not-allowed opacity-45",
      )}
      aria-pressed={selected}
    >
      {p.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.imageUrl} alt="" className="size-11 shrink-0 rounded-lg bg-muted object-cover" />
      ) : (
        <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Package className="size-4" aria-hidden /></span>
      )}
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[13.5px] font-medium">{p.name}</span>
        <span className="block truncate text-[12px] text-muted-foreground">
          {[money(p), p.availability && p.availability !== "in stock" ? p.availability : null, `ID ${p.retailerId}`].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className={cn("flex size-5 shrink-0 items-center justify-center border", single ? "rounded-full" : "rounded-[5px]", selected ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]" : "border-[var(--border)]")}>
        {selected ? <Check className="size-3" aria-hidden /> : null}
      </span>
    </button>
  );
}

function ProductList({
  products,
  selected,
  onToggle,
  taken,
  single,
}: {
  products: MetaProduct[];
  selected: string[];
  onToggle: (id: string) => void;
  /** Products already used elsewhere (can't be picked again). */
  taken?: Set<string>;
  single?: boolean;
}) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? products.filter((p) => `${p.name} ${p.retailerId}`.toLowerCase().includes(t)) : products;
  }, [products, q]);
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input className="dashboard-input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your products" />
      </div>
      <div className="max-h-[280px] space-y-1.5 overflow-y-auto pr-1">
        {shown.length === 0 ? <p className="py-4 text-center text-[13px] text-muted-foreground">No products match.</p> : null}
        {shown.map((p) => (
          <ProductRow key={p.retailerId} p={p} single={single} selected={selected.includes(p.retailerId)} disabled={taken?.has(p.retailerId)} onToggle={() => onToggle(p.retailerId)} />
        ))}
      </div>
    </div>
  );
}

function CatalogNotice({ c }: { c: Catalog }) {
  if (c.state === "loading") return <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Reading your catalog from Meta…</p>;
  if (c.state === "error") return <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-[12.5px] text-amber-800 dark:text-amber-300">{c.error}</p>;
  if (c.note) return <p className="rounded-lg bg-[var(--bg-hover)] px-3 py-2 text-[12.5px] text-muted-foreground">{c.note}</p>;
  return null;
}

/** One product: the picture on the message. */
export function ThumbnailPicker({ connectionId, value, onChange }: { connectionId?: string; value: string; onChange: (v: string) => void }) {
  const c = useCatalog(connectionId);
  return (
    <div className="space-y-2.5">
      <CatalogNotice c={c} />
      {c.state === "ready" ? (
        <ProductList products={c.products} single selected={value ? [value] : []} onToggle={(id) => onChange(id === value ? "" : id)} />
      ) : null}
      {c.state === "error" ? (
        <Input className="dashboard-input max-w-[360px]" value={value} onChange={(e) => onChange(e.target.value.trim())} placeholder="Product ID (retailer ID), e.g. sku_1042" />
      ) : null}
      <p className="text-[12.5px] text-muted-foreground">The picture of this product is shown on the message.</p>
    </div>
  );
}

/** Sections of products for a Multi-product message. The value is the JSON the server checks. */
export function SectionsEditor({ connectionId, value, onChange }: { connectionId?: string; value: string; onChange: (v: string) => void }) {
  const c = useCatalog(connectionId);
  const sections: ProductSection[] = useMemo(() => {
    try {
      const d = JSON.parse(value || "[]");
      return Array.isArray(d) ? d.map((s) => ({ title: String(s?.title ?? ""), productIds: Array.isArray(s?.productIds) ? s.productIds.map(String) : [] })) : [];
    } catch {
      return [];
    }
  }, [value]);
  const [open, setOpen] = useState<number | null>(null);
  const write = (next: ProductSection[]) => onChange(JSON.stringify(next));
  const total = sections.reduce((n, s) => n + s.productIds.length, 0);
  const byId = useMemo(() => new Map(c.state === "ready" ? c.products.map((p) => [p.retailerId, p]) : []), [c]);
  const check = value ? parseProductSections(value) : null;
  const manual = c.state === "error";

  return (
    <div className="space-y-3">
      <CatalogNotice c={c} />
      {sections.map((s, i) => {
        const takenElsewhere = new Set(sections.flatMap((x, at) => (at === i ? [] : x.productIds)));
        return (
          <div key={i} className="rounded-xl border border-border bg-background p-3">
            <div className="flex items-center gap-2">
              <Input className="dashboard-input h-9 max-w-[260px]" value={s.title} maxLength={MPM_LIMITS.sectionTitle} placeholder="Section title, e.g. Burgers" onChange={(e) => write(sections.map((x, at) => (at === i ? { ...x, title: e.target.value } : x)))} />
              <span className="text-[12px] text-muted-foreground">{s.title.length}/{MPM_LIMITS.sectionTitle}</span>
              <button type="button" className="btn-secondary ml-auto !px-2.5 !py-1.5 text-[13px]" onClick={() => { write(sections.filter((_, at) => at !== i)); setOpen(null); }}>
                <Trash2 className="size-3.5" aria-hidden /> Remove section
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {s.productIds.length === 0 ? <span className="text-[12.5px] text-muted-foreground">No products yet.</span> : null}
              {s.productIds.map((id) => (
                <span key={id} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[12.5px]">
                  {byId.get(id)?.name ?? `ID ${id}`}
                  <button type="button" aria-label={`Remove ${id}`} className="text-muted-foreground hover:text-foreground" onClick={() => write(sections.map((x, at) => (at === i ? { ...x, productIds: x.productIds.filter((p) => p !== id) } : x)))}>×</button>
                </span>
              ))}
            </div>
            {manual ? (
              <Input
                className="dashboard-input mt-2"
                defaultValue={s.productIds.join(", ")}
                placeholder="Product IDs separated by commas"
                onBlur={(e) => write(sections.map((x, at) => (at === i ? { ...x, productIds: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) } : x)))}
              />
            ) : c.state === "ready" ? (
              <div className="mt-2">
                <button type="button" className="btn-secondary !px-3 !py-1.5 text-[13px]" onClick={() => setOpen(open === i ? null : i)}>
                  {open === i ? "Done" : "Choose products"}
                </button>
                {open === i ? (
                  <div className="mt-2">
                    <ProductList
                      products={c.products}
                      selected={s.productIds}
                      taken={takenElsewhere}
                      onToggle={(id) => {
                        if (!s.productIds.includes(id) && total >= MPM_LIMITS.products) return;
                        write(sections.map((x, at) => (at === i ? { ...x, productIds: x.productIds.includes(id) ? x.productIds.filter((p) => p !== id) : [...x.productIds, id] } : x)));
                      }}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary !px-3 !py-1.5 text-[13px]" disabled={sections.length >= MPM_LIMITS.sections} onClick={() => { write([...sections, { title: "", productIds: [] }]); setOpen(sections.length); }}>
          <Plus className="size-3.5" aria-hidden /> Add a section
        </button>
        <span className="text-[12.5px] text-muted-foreground">{total} of {MPM_LIMITS.products} products · {sections.length} of {MPM_LIMITS.sections} sections</span>
      </div>
      {check && !check.ok ? <p className="text-[12.5px] font-medium text-amber-700 dark:text-amber-400">{check.error}</p> : null}
    </div>
  );
}

"use client";

import { Check, Copy, Library, Search, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createFromLibraryAction, searchLibraryAction } from "@/lib/whatsapp-campaigns/library-actions";
import {
  humanizeEnum,
  LIBRARY_INDUSTRIES,
  LIBRARY_TOPICS,
  LIBRARY_USECASES,
  libraryNeeds,
  type LibraryTemplate,
} from "@/lib/whatsapp-campaigns/library";
import { STARTER_FOOTER, STARTER_TAGS, STARTERS, starterLanguages, type StarterLang } from "@/lib/whatsapp-campaigns/starters";
import { isRtlText, suggestTemplateName, TEMPLATE_LANGUAGES } from "@/lib/whatsapp-campaigns/template-schema";
import { cn } from "@/lib/utils";

import { WaPageHeader } from "./page-header";
import { BubbleButton, ButtonIcon, FormattedText, MsgBubble, OfferStrip, StockPic } from "./template-preview";

const ANY = "__any";

/** Card art for the starters gallery (decoration only: the message itself stays plain text). */
const STARTER_ART: Record<string, { emoji: string; tone: "blue" | "amber" | "rose" | "green" | "purple" | "teal" }> = {
  seasonal_offer: { emoji: "🏷️", tone: "amber" },
  new_arrivals: { emoji: "🆕", tone: "blue" },
  win_back: { emoji: "💌", tone: "rose" },
  flash_sale: { emoji: "⚡", tone: "amber" },
  eid_greeting: { emoji: "🌙", tone: "purple" },
  ramadan_special: { emoji: "🕌", tone: "teal" },
  weekend_sale: { emoji: "🛍️", tone: "rose" },
  loyalty_points: { emoji: "⭐", tone: "amber" },
  birthday_treat: { emoji: "🎂", tone: "rose" },
  back_in_stock: { emoji: "📦", tone: "blue" },
  cart_reminder: { emoji: "🛒", tone: "green" },
  event_invite: { emoji: "🎟️", tone: "purple" },
  feedback_request: { emoji: "💬", tone: "teal" },
  refer_a_friend: { emoji: "🤝", tone: "green" },
  vip_early_access: { emoji: "👑", tone: "amber" },
};

export function LibraryBrowser({ connected, problem }: { connected: boolean; problem: string | null }) {
  const [tab, setTab] = useState<"marketing" | "meta">("marketing");
  return (
    <>
      <WaPageHeader
        title="Template library"
        description="Start from ready-made wording instead of a blank page."
        actions={
          <Link href="/dashboard/marketing/whatsapp/templates" className="btn-secondary">
            Back to templates
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {([["marketing", "Marketing starters", Sparkles], ["meta", "Meta's pre-approved library", Library]] as const).map(([v, l, Icon]) => (
          <button key={v} type="button" onClick={() => setTab(v)}
            className={cn("inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-[13.5px]", tab === v ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}>
            <Icon className="size-3.5" aria-hidden /> {l}
          </button>
        ))}
      </div>
      {tab === "marketing" ? <Starters /> : <MetaLibrary connected={connected} problem={problem} />}
    </>
  );
}

/* ───────────── marketing starters (ours; NOT pre-approved) ───────────── */

function Starters() {
  const [langs, setLangs] = useState<Record<string, string>>({});
  const [tag, setTag] = useState<string>("all");
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const tags = STARTER_TAGS.filter((t) => STARTERS.some((s) => s.tags.includes(t.id)));
  const shown = STARTERS.filter(
    (s) => (tag === "all" || s.tags.includes(tag)) && (!q || s.title.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.body.en.toLowerCase().includes(q)),
  );
  return (
    <>
      <Alert className="mb-4">
        <AlertTitle>Marketing templates are always reviewed by Meta</AlertTitle>
        <AlertDescription>
          Meta&apos;s pre-approved library only has utility messages (orders, deliveries, payments) - it has no marketing templates.
          These {STARTERS.length} starters save you the typing; after you edit and submit one, Meta reviews it like any marketing template (usually minutes to a day).
          Have someone who speaks the language read the wording first.
        </AlertDescription>
      </Alert>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="dashboard-input w-[240px] pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search starters…" />
        </div>
        {[{ id: "all", label: "All" }, ...tags].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTag(t.id)}
            className={cn("rounded-full border px-3.5 py-1.5 text-[13px] transition-colors", tag === t.id ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}
          >
            {t.label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">No starters match.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((s) => {
            const available = starterLanguages(s);
            const lang = (available.some((l) => l.code === langs[s.id]) ? langs[s.id] : "en") as StarterLang;
            const body = s.body[lang] ?? s.body.en;
            const ltoText = s.lto ? (s.lto[lang] ?? s.lto.en) : null;
            const rtl = isRtlText(body);
            return (
              <div key={s.id} className="flex flex-col rounded-2xl border border-border bg-card p-4">
                <StockPic
                  emoji={STARTER_ART[s.id]?.emoji ?? "💬"}
                  tone={STARTER_ART[s.id]?.tone ?? "blue"}
                  className="mb-3 h-20 rounded-xl"
                  emojiClassName="text-[38px]"
                />
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-bold leading-tight">{s.title}</h2>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">{s.description}</p>
                  </div>
                  {s.lto ? <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-bold tracking-wide text-amber-700 dark:text-amber-300">OFFER</span> : null}
                </div>
                <div className="wa-wallpaper mt-3 flex-1 rounded-xl p-3">
                  <MsgBubble rtl={rtl} footer={s.lto ? <BubbleButton icon={<Copy className="size-3.5" aria-hidden />} label="Copy code" /> : undefined}>
                    {ltoText ? <OfferStrip text={ltoText} hasExpiration /> : null}
                    <div className="px-2.5 pb-1 pt-2">
                      <FormattedText text={body} values={s.samples} />
                      {!s.lto ? <p className="mt-1.5 text-[11px] text-[#667781]">{STARTER_FOOTER[lang]}</p> : null}
                    </div>
                  </MsgBubble>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <Select value={lang} onValueChange={(v) => setLangs((p) => ({ ...p, [s.id]: v }))}>
                    <SelectTrigger className="dashboard-input h-9 w-[150px]"><SelectValue /></SelectTrigger>
                    <SelectContent>{available.map((l) => <SelectItem key={l.code} value={l.code}>{l.label}</SelectItem>)}</SelectContent>
                  </Select>
                  <Link href={`/dashboard/marketing/whatsapp/template-wizard?starter=${s.id}&lang=${lang}`} className="btn-accent flex-1 justify-center">
                    Customise &amp; submit
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p className="mt-4 text-[13px] text-muted-foreground">
        Need another language? The template builder supports all 111 languages Meta offers - write your own text there.
      </p>
    </>
  );
}

/* ───────────── Meta's library (utility; fixed wording) ───────────── */

function MetaLibrary({ connected, problem }: { connected: boolean; problem: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const [topic, setTopic] = useState(ANY);
  const [usecase, setUsecase] = useState(ANY);
  const [industry, setIndustry] = useState(ANY);
  const [language, setLanguage] = useState("en_US");
  const [results, setResults] = useState<LibraryTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<LibraryTemplate | null>(null);

  const run = () =>
    startTransition(async () => {
      setError(null);
      const r = await searchLibraryAction({
        search,
        topic: topic === ANY ? "" : topic,
        usecase: usecase === ANY ? "" : usecase,
        industry: industry === ANY ? "" : industry,
        language,
      });
      if ("error" in r) {
        setResults([]);
        return setError(r.error);
      }
      setResults(r.templates);
    });

  // Load the library as soon as the tab opens, then again whenever a filter changes (typing waits a moment).
  useEffect(() => {
    if (!connected) return;
    const t = setTimeout(run, search ? 400 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `run` reads the current filters
  }, [connected, topic, usecase, industry, language, search]);

  const pick = (label: string, value: string, set: (v: string) => void, opts: { value: string; label: string }[]) => (
    <Select value={value} onValueChange={set}>
      <SelectTrigger className="dashboard-input h-10 w-[190px]"><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent className="max-h-72">
        <SelectItem value={ANY}>{label}</SelectItem>
        {opts.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );

  return (
    <>
      <Alert className="mb-4">
        <AlertTitle>Pre-approved by Meta - utility messages only</AlertTitle>
        <AlertDescription>
          Order, delivery, payment and account updates written and categorised by Meta. The wording is fixed; you fill in your own details.
          Meta&apos;s library has no marketing templates - use the Marketing starters tab for those.
        </AlertDescription>
      </Alert>
      {!connected ? (
        <Alert variant="destructive"><AlertTitle>WhatsApp isn&apos;t connected</AlertTitle><AlertDescription>{problem ?? "Connect your WhatsApp number under Integrations to browse Meta's library."}</AlertDescription></Alert>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input className="dashboard-input w-[240px] pl-9" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} placeholder="Search library…" />
            </div>
            {[{ value: ANY, label: "All" }, ...LIBRARY_TOPICS.map((t) => ({ value: t.value, label: t.label }))].map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => setTopic(t.value)}
                className={cn("rounded-full border px-3.5 py-1.5 text-[13px] transition-colors", topic === t.value ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}
              >
                {t.label}
              </button>
            ))}
            {pick("All use cases", usecase, setUsecase, LIBRARY_USECASES.map((u) => ({ value: u, label: humanizeEnum(u) })))}
            {pick("All industries", industry, setIndustry, LIBRARY_INDUSTRIES.map((i) => ({ value: i.value, label: i.label })))}
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger className="dashboard-input h-10 w-[190px]"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-72">{TEMPLATE_LANGUAGES.map((l) => <SelectItem key={l.code} value={l.code}>{l.label} ({l.code})</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {error ? <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert> : null}
          {results === null || pending ? (
            <p className="rounded-2xl border border-dashed border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">Loading Meta&apos;s templates…</p>
          ) : results.length === 0 && !error ? (
            <p className="rounded-2xl border border-dashed border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">No library templates match.</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {results.map((t) => {
                const needs = libraryNeeds(t);
                const rtl = isRtlText(t.body);
                return (
                  <div key={`${t.name}-${t.language}`} className="flex flex-col rounded-2xl border border-border bg-card p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="font-display text-base font-bold leading-tight">{humanizeEnum(t.usecase || t.name)}</h2>
                        <p className="mt-0.5 text-[13px] text-muted-foreground">{[t.topic ? humanizeEnum(t.topic) : "", t.industry.map(humanizeEnum).join(", ")].filter(Boolean).join(" · ")}</p>
                      </div>
                      <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-bold tracking-wide text-emerald-700 dark:text-emerald-300">PRE-APPROVED</span>
                    </div>
                    <div className="wa-wallpaper mt-3 flex-1 rounded-xl p-3">
                      <MsgBubble
                        rtl={rtl}
                        footer={
                          t.buttons.length ? (
                            <>
                              {t.buttons.map((b, i) => (
                                <BubbleButton key={i} icon={<ButtonIcon type={b.type === "URL" ? "url" : b.type === "PHONE_NUMBER" ? "phone" : "quick_reply"} />} label={b.text || humanizeEnum(b.type)} />
                              ))}
                            </>
                          ) : undefined
                        }
                      >
                        <div className="px-2.5 pb-1 pt-2">
                          {t.header ? <p className="mb-1 font-semibold">{t.header}</p> : null}
                          <FormattedText text={t.body} values={t.bodyParams} />
                        </div>
                      </MsgBubble>
                    </div>
                    <button type="button" className="btn-accent mt-3 justify-center" disabled={!needs.supported} title={needs.reason ?? undefined} onClick={() => setChosen(t)}>
                      <Check className="size-3.5" aria-hidden /> Use this template
                    </button>
                    {!needs.supported ? <p className="mt-1.5 text-[12px] text-muted-foreground">{needs.reason}</p> : null}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      <UseDialog template={chosen} onClose={() => setChosen(null)} onDone={() => { setChosen(null); router.push("/dashboard/marketing/whatsapp/templates"); router.refresh(); }} />
    </>
  );
}

function UseDialog({ template, onClose, onDone }: { template: LibraryTemplate | null; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [phones, setPhones] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const needs = useMemo(() => (template ? libraryNeeds(template) : null), [template]);

  // Suggest a name whenever a different template is opened.
  const [lastName, setLastName] = useState<string | null>(null);
  if (template && lastName !== template.name) {
    setLastName(template.name);
    setName(suggestTemplateName(template.name));
    setUrls({});
    setPhones({});
    setError(null);
  }

  const submit = () =>
    startTransition(async () => {
      if (!template) return;
      setError(null);
      const r = await createFromLibraryAction({ library: template, name, inputs: { urls, phones } });
      if ("error" in r) return setError(r.error);
      toast.success(r.status === "APPROVED" ? "Template created and approved by Meta." : `Template created (status: ${r.status.toLowerCase()}).`);
      onDone();
    });

  return (
    <Dialog open={!!template} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Use “{template ? humanizeEnum(template.usecase || template.name) : ""}”</DialogTitle>
          <DialogDescription>Meta&apos;s wording is fixed. Choose a name for your copy{needs && (needs.urlButtons.length || needs.phoneButtons.length) ? " and fill in the button details" : ""}.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-[13px] text-muted-foreground">Template name (lowercase, numbers, underscores)</div>
            <Input className="dashboard-input" value={name} onChange={(e) => setName(suggestTemplateName(e.target.value))} />
          </div>
          {needs?.urlButtons.map((i) => (
            <div key={`u${i}`}>
              <div className="mb-1.5 text-[13px] text-muted-foreground">Website for “{template?.buttons[i]?.text || "button"}” (e.g. https://yourshop.com/orders)</div>
              <Input className="dashboard-input" dir="ltr" value={urls[i] ?? ""} onChange={(e) => setUrls((p) => ({ ...p, [i]: e.target.value }))} placeholder="https://" />
            </div>
          ))}
          {needs?.phoneButtons.map((i) => (
            <div key={`p${i}`}>
              <div className="mb-1.5 text-[13px] text-muted-foreground">Phone for “{template?.buttons[i]?.text || "call"}” (with country code)</div>
              <Input className="dashboard-input" dir="ltr" value={phones[i] ?? ""} onChange={(e) => setPhones((p) => ({ ...p, [i]: e.target.value }))} placeholder="+97455123456" />
            </div>
          ))}
          {error ? <p role="alert" className="text-[13px] text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-accent" disabled={pending || !name} onClick={submit}>{pending ? "Creating…" : "Create template"}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

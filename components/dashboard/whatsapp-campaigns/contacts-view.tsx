"use client";

import { Download, Plus, Search, ShieldCheck, Tag, Upload, UserPlus } from "lucide-react";
import { useRouter, usePathname } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  addWaContactAction,
  exportContactsCsvAction,
  importContactsCsvAction,
  setOptInAction,
  tagContactsAction,
  type ImportReport,
} from "@/lib/whatsapp-campaigns/contact-actions";
import { parseContactsCsv } from "@/lib/whatsapp-campaigns/csv";
import { COUNTRY_DIAL_CODES, normalizePhone } from "@/lib/whatsapp-campaigns/phone";
import { cn } from "@/lib/utils";

import { downloadTextFile } from "./download";
import { WaPageHeader } from "./page-header";

export type ContactRowView = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  tags: string[];
  status: "opted_in" | "opted_out" | "unknown";
  optInAt: string | null;
  optInSource: string | null;
  optedOutAt: string | null;
};

type Props = {
  rows: ContactRowView[];
  total: number;
  page: number;
  pages: number;
  counts: { optedIn: number; optedOut: number; unknown: number };
  tags: { tag: string; count: number }[];
  filters: { q: string; tag: string; status: string };
};

/** The dates the ready-made journeys use. The key is the column name in a CSV file. */
const DATE_FIELDS = [
  ["birthday", "Birthday"],
  ["anniversary", "Anniversary"],
  ["appointment_date", "Appointment"],
  ["service_date", "Service due"],
  ["renewal_date", "Renewal"],
  ["due_date", "Payment due"],
  ["expiry_date", "Expiry"],
] as const;

const SAMPLE_CSV =
  `name,phone,tags,opted_in,opt_in_source,${DATE_FIELDS.map(([k]) => k).join(",")},plan\n` +
  'Sara Ali,+97455123456,"vip;doha",yes,Website form,31/12/1990,15/06/2020,10/01/2027,,01/03/2027,,,Gold\n' +
  "Omar Khan,+971501234567,doha,yes,Asked in store,15/06/1985,,,20/02/2027,,05/01/2027,30/04/2027,Silver\n";

function StatusBadge({ c }: { c: ContactRowView }) {
  const map = {
    opted_in: ["Opted in", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"],
    opted_out: ["Opted out", "bg-red-500/15 text-red-700 dark:text-red-400"],
    unknown: ["No consent recorded", "bg-muted text-muted-foreground"],
  } as const;
  const [label, cls] = map[c.status];
  const when = c.status === "opted_in" ? c.optInAt : c.optedOutAt;
  const detail = [when ? new Date(when).toLocaleDateString() : null, c.optInSource].filter(Boolean).join(" · ");
  return (
    <div>
      <Badge variant="outline" className={cn("border-0", cls)}>{label}</Badge>
      {detail ? <div className="mt-0.5 text-[12px] text-muted-foreground">{detail}</div> : null}
    </div>
  );
}

export function ContactsView({ rows, total, page, pages, counts, tags, filters }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [consentFor, setConsentFor] = useState<"opted_in" | null>(null);
  const [tagOpen, setTagOpen] = useState(false);
  const [q, setQ] = useState(filters.q);

  const nav = (patch: Record<string, string | number>) => {
    const p = new URLSearchParams();
    const next = { ...filters, page: 1, ...patch } as Record<string, string | number>;
    for (const [k, v] of Object.entries(next)) if (v && v !== "all" && v !== 1) p.set(k, String(v));
    router.push(`${pathname}${p.toString() ? `?${p}` : ""}`);
    setSelected(new Set());
  };

  const exportNow = () =>
    startTransition(async () => {
      const r = await exportContactsCsvAction({ status: (filters.status || undefined) as "opted_in" | "opted_out" | "unknown" | undefined });
      if ("error" in r) return void toast.error(r.error);
      downloadTextFile(r.filename, r.csv);
      toast.success(`Exported ${r.rows.toLocaleString()} contacts.`);
    });

  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const ids = [...selected];

  const run = (fn: () => Promise<{ error: string } | { success: true }>, ok: string) =>
    startTransition(async () => {
      const r = await fn();
      if ("error" in r) return void toast.error(r.error);
      toast.success(ok);
      setSelected(new Set());
      router.refresh();
    });

  return (
    <>
      <WaPageHeader
        title="Contacts"
        description="Only customers who agreed to receive WhatsApp marketing are sent campaigns. Import them from a spreadsheet or add them one by one."
        actions={
          <>
            <button type="button" className="btn-secondary" disabled={pending} onClick={exportNow}
              title={filters.status ? "Export the contacts in this view" : "Export all contacts"}>
              <Download className="size-3.5" aria-hidden /> Export
            </button>
            <button type="button" className="btn-secondary" onClick={() => setAddOpen(true)}>
              <UserPlus className="size-3.5" aria-hidden /> Add contact
            </button>
            <button type="button" className="btn-accent" onClick={() => setImportOpen(true)}>
              <Upload className="size-3.5" aria-hidden /> Import CSV
            </button>
          </>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {[
          { label: "Opted in", value: counts.optedIn, hint: "Will receive campaigns", cls: "text-emerald-600", s: "opted_in" },
          { label: "No consent recorded", value: counts.unknown, hint: "Won't receive campaigns", cls: "", s: "unknown" },
          { label: "Unsubscribed (opted out)", value: counts.optedOut, hint: "Replied STOP · never sent anything", cls: "text-red-600", s: "opted_out" },
        ].map((c) => (
          <button
            key={c.s}
            type="button"
            onClick={() => nav({ status: filters.status === c.s ? "all" : c.s })}
            className={cn(
              "rounded-2xl border bg-card p-4 text-left transition-colors hover:bg-[var(--bg-hover)]",
              filters.status === c.s ? "border-[var(--accent)]" : "border-border",
            )}
          >
            <div className={cn("font-display text-2xl font-extrabold", c.cls)}>{c.value.toLocaleString()}</div>
            <div className="text-[13.5px] font-medium">{c.label}</div>
            <div className="text-[12.5px] text-muted-foreground">{c.hint}</div>
          </button>
        ))}
      </div>
      <form
        className="mb-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          nav({ q });
        }}
      >
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input className="dashboard-input w-[260px] pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone or email" />
        </div>
        <Select value={filters.tag || "all"} onValueChange={(v) => nav({ tag: v })}>
          <SelectTrigger className="dashboard-input h-10 w-[190px]"><SelectValue placeholder="All lists / tags" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All lists / tags</SelectItem>
            {tags.map((t) => <SelectItem key={t.tag} value={t.tag}>{t.tag} ({t.count})</SelectItem>)}
          </SelectContent>
        </Select>
        {filters.q || filters.tag || filters.status ? (
          <button type="button" className="text-[13px] text-muted-foreground hover:underline" onClick={() => { setQ(""); nav({ q: "", tag: "", status: "" }); }}>
            Clear filters
          </button>
        ) : null}
      </form>

      {selected.size > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5">
          <span className="text-[13.5px] font-medium">{selected.size} selected</span>
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => setConsentFor("opted_in")}>
            <ShieldCheck className="size-3.5" aria-hidden /> Mark as opted in
          </button>
          <button type="button" className="btn-secondary" disabled={pending}
            onClick={() => run(() => setOptInAction({ contactIds: ids, status: "opted_out", source: "" }), "Marked as opted out.")}>
            Mark as opted out
          </button>
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => setTagOpen(true)}>
            <Tag className="size-3.5" aria-hidden /> Add tag
          </button>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="flex flex-col items-center wa-card border border-dashed border-border px-6 py-14 text-center">
          <h2 className="font-display text-lg font-bold">{total === 0 && !filters.q && !filters.tag && !filters.status ? "No contacts yet" : "No contacts match"}</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Import a CSV with a phone column (international format, like +97455123456) and say who agreed to receive marketing.
          </p>
          <button type="button" className="btn-accent mt-5" onClick={() => setImportOpen(true)}>
            <Upload className="size-3.5" aria-hidden /> Import CSV
          </button>
        </div>
      ) : (
        <div className="overflow-hidden wa-card border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={allOnPage}
                    onCheckedChange={(v) => setSelected(v ? new Set(rows.map((r) => r.id)) : new Set())}
                    aria-label="Select all on this page"
                  />
                </TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Lists / tags</TableHead>
                <TableHead>WhatsApp marketing</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Checkbox
                      checked={selected.has(r.id)}
                      onCheckedChange={(v) => {
                        const n = new Set(selected);
                        if (v) n.add(r.id); else n.delete(r.id);
                        setSelected(n);
                      }}
                      aria-label={`Select ${r.name ?? r.phone ?? "contact"}`}
                    />
                  </TableCell>
                  <TableCell className="font-medium">{r.name || "—"}</TableCell>
                  <TableCell dir="ltr">{r.phone || "—"}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {r.tags.slice(0, 4).map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}
                    </div>
                  </TableCell>
                  <TableCell><StatusBadge c={r} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {pages > 1 ? (
        <div className="mt-3 flex items-center justify-between text-[13px] text-muted-foreground">
          <span>{total.toLocaleString()} contacts · page {page} of {pages}</span>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => nav({ page: page - 1 })}>Previous</button>
            <button type="button" className="btn-secondary" disabled={page >= pages} onClick={() => nav({ page: page + 1 })}>Next</button>
          </div>
        </div>
      ) : null}

      <ImportDialog open={importOpen} onOpenChange={setImportOpen} onDone={() => router.refresh()} existingLists={tags.map((t) => t.tag)} />
      <AddDialog open={addOpen} onOpenChange={setAddOpen} onDone={() => router.refresh()} />
      <SourceDialog
        open={consentFor !== null}
        onOpenChange={(o) => !o && setConsentFor(null)}
        title={`Mark ${selected.size} contact${selected.size === 1 ? "" : "s"} as opted in`}
        description="Confirm these customers agreed to receive WhatsApp marketing from you, and say how. This is recorded on each contact."
        confirmLabel="Record opt-in"
        onConfirm={(source) => {
          setConsentFor(null);
          run(() => setOptInAction({ contactIds: ids, status: "opted_in", source }), "Opt-in recorded.");
        }}
      />
      <SourceDialog
        open={tagOpen}
        onOpenChange={setTagOpen}
        title="Add a tag"
        description="Tags group your contacts so you can send a campaign to just one group."
        placeholder="e.g. vip"
        confirmLabel="Add tag"
        onConfirm={(tag) => {
          setTagOpen(false);
          run(() => tagContactsAction({ contactIds: ids, tag, mode: "add" }), "Tag added.");
        }}
      />
    </>
  );
}

/** "Numbers without a country code are from ..." - blank means every number already has one. */
function CountrySelect({ value, onChange }: { value: string; onChange: (dial: string) => void }) {
  return (
    <div>
      <div className="mb-1.5 text-[13px] text-muted-foreground">Numbers without a country code are from</div>
      <Select value={value || "none"} onValueChange={(v) => onChange(v === "none" ? "" : v)}>
        <SelectTrigger className="dashboard-input h-10 w-full"><SelectValue /></SelectTrigger>
        <SelectContent className="max-h-72">
          <SelectItem value="none">None - all my numbers start with + and a country code</SelectItem>
          {COUNTRY_DIAL_CODES.map((c) => <SelectItem key={c.dial} value={c.dial}>{c.name} (+{c.dial})</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

/* ───────────── generic one-field dialog (consent source / tag name) ───────────── */

function SourceDialog({
  open, onOpenChange, title, description, placeholder = "e.g. Asked in store, Website form", confirmLabel, onConfirm,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string;
  placeholder?: string; confirmLabel: string; onConfirm: (value: string) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setValue(""); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Input className="dashboard-input" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} />
        <DialogFooter>
          <button type="button" className="btn-secondary" onClick={() => onOpenChange(false)}>Cancel</button>
          <button type="button" className="btn-accent" disabled={value.trim().length < 2} onClick={() => { onConfirm(value.trim()); setValue(""); }}>
            {confirmLabel}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────── add one contact ───────────── */

export function AddDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [tagText, setTagText] = useState("");
  const [consent, setConsent] = useState<"yes" | "no" | "">("");
  const [source, setSource] = useState("");
  const [dial, setDial] = useState("");
  const [dates, setDates] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const r = await addWaContactAction({
        name, phone, tags: tagText.split(/[,;]/), optedIn: consent === "" ? null : consent === "yes", source, defaultDial: dial,
        dates,
      });
      if ("error" in r) return setError(r.error);
      toast.success("Contact added.");
      setName(""); setPhone(""); setTagText(""); setConsent(""); setSource(""); setDates({});
      onOpenChange(false);
      onDone();
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add a contact</DialogTitle>
          <DialogDescription>Add one customer and record whether they agreed to receive WhatsApp marketing.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input className="dashboard-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
          <CountrySelect value={dial} onChange={setDial} />
          <Input className="dashboard-input" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={dial ? "Phone number, e.g. 55123456" : "Phone with country code, e.g. +97455123456"} />
          <Input className="dashboard-input" value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="Lists / tags, separated by commas (optional)" />
          <div className="rounded-xl border border-border p-3">
            <div className="mb-0.5 text-[13.5px] font-semibold">Dates for automatic reminders (optional)</div>
            <p className="mb-2 text-[12.5px] text-muted-foreground">Used by Journey Builder → date starts, e.g. birthday wishes or renewal notices.</p>
            <div className="grid grid-cols-2 gap-2">
              {DATE_FIELDS.map(([key, label]) => (
                <label key={key} className="text-[12.5px] text-muted-foreground">{label}<input type="date" className="dashboard-input mt-1 block h-10 w-full rounded-lg px-3 text-[14px] text-foreground" value={dates[key] ?? ""} onChange={(e) => setDates((d) => ({ ...d, [key]: e.target.value }))} /></label>
              ))}
            </div>
          </div>
          <div className="rounded-xl border border-border p-3">
            <div className="mb-2 text-[13.5px] font-semibold">Did this customer agree to receive WhatsApp marketing?</div>
            <div className="flex gap-2">
              {(["yes", "no"] as const).map((v) => (
                <button key={v} type="button" onClick={() => setConsent(v)}
                  className={cn("rounded-full border px-4 py-1.5 text-[13.5px]", consent === v ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)]")}>
                  {v === "yes" ? "Yes, they agreed" : "No"}
                </button>
              ))}
            </div>
            {consent === "yes" ? (
              <Input className="dashboard-input mt-3" value={source} onChange={(e) => setSource(e.target.value)} placeholder="How? e.g. Asked in store, Website form" />
            ) : null}
          </div>
          {error ? <p role="alert" className="text-[13px] text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <button type="button" className="btn-secondary" onClick={() => onOpenChange(false)}>Cancel</button>
          <button type="button" className="btn-accent" disabled={pending} onClick={submit}>
            <Plus className="size-3.5" aria-hidden /> {pending ? "Adding…" : "Add contact"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────── CSV import ───────────── */

export function ImportDialog({ open, onOpenChange, onDone, existingLists }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void; existingLists: string[] }) {
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [allOptedIn, setAllOptedIn] = useState(false);
  const [source, setSource] = useState("");
  const [dial, setDial] = useState("");
  const [listText, setListText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [pending, startTransition] = useTransition();

  const parsed = useMemo(() => (csv ? parseContactsCsv(csv) : null), [csv]);
  const preview = useMemo(() => {
    if (!parsed || parsed.fileError) return null;
    const bad = parsed.rows.filter((r) => !normalizePhone(r.phone, dial).ok).length;
    return { total: parsed.rows.length, bad, withTags: parsed.rows.filter((r) => r.tags.length).length };
  }, [parsed, dial]);

  const reset = () => { setCsv(""); setFileName(""); setAllOptedIn(false); setSource(""); setDial(""); setListText(""); setError(null); setReport(null); };

  const readFile = (f: File) => {
    const reader = new FileReader();
    reader.onload = () => { setCsv(String(reader.result ?? "")); setFileName(f.name); setError(null); setReport(null); };
    reader.readAsText(f);
  };

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const r = await importContactsCsvAction({ csv, consent: { allOptedIn, source, defaultDial: dial, addTags: listText.split(/[,;]/) } });
      if ("error" in r) return setError(r.error);
      setReport(r.report);
      onDone();
    });

  const needsConsent = parsed && !parsed.fileError && !parsed.hasOptInColumn;
  const blocked = !csv || !!parsed?.fileError || (needsConsent && (!allOptedIn || source.trim().length < 3));

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[620px]">
        <DialogHeader>
          <DialogTitle>Import contacts from CSV</DialogTitle>
          <DialogDescription>
            One row per customer. Needs a <b>phone</b> column in international format. Optional: name, email, tags,
            opted_in (yes/no), opt_in_source, and any extra columns you want to use in messages.
          </DialogDescription>
        </DialogHeader>

        {report ? (
          <div className="space-y-3">
            <Alert>
              <AlertTitle>Import finished</AlertTitle>
              <AlertDescription>
                {report.created} added, {report.updated} updated. {report.optedIn} opted in, {report.notRecorded} with no
                consent recorded, {report.optedOut} opted out.
                {report.keptOptedOut ? ` ${report.keptOptedOut} who had opted out earlier were kept opted out.` : ""}
              </AlertDescription>
            </Alert>
            {report.skippedCount > 0 ? (
              <div className="rounded-xl border border-border p-3 text-[13px]">
                <div className="mb-1 font-semibold">{report.skippedCount} rows were skipped</div>
                <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-muted-foreground">
                  {report.skipped.map((s) => <li key={s.line}>Line {s.line}: {s.reason}</li>)}
                </ul>
              </div>
            ) : null}
            <DialogFooter>
              <button type="button" className="btn-accent" onClick={() => { onOpenChange(false); reset(); }}>Done</button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <label className="btn-secondary cursor-pointer">
                <Upload className="size-3.5" aria-hidden /> {fileName || "Choose CSV file"}
                <input type="file" accept=".csv,text/csv" className="sr-only"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f); e.target.value = ""; }} />
              </label>
              <a className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:underline"
                href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`} download="whatsapp-contacts-sample.csv">
                <Download className="size-3.5" aria-hidden /> Download a sample file
              </a>
            </div>

            <CountrySelect value={dial} onChange={setDial} />
            <div>
              <div className="mb-1.5 text-[13px] text-muted-foreground">Add everyone in this file to a list <span className="text-muted-foreground/70">(optional)</span></div>
              <Input className="dashboard-input" value={listText} onChange={(e) => setListText(e.target.value)} placeholder="e.g. Events contacts, Leads" />
              {existingLists.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {existingLists.slice(0, 12).map((l) => {
                    const on = listText.split(/[,;]/).map((x) => x.trim().toLowerCase()).includes(l.toLowerCase());
                    return (
                      <button key={l} type="button"
                        onClick={() => setListText(on ? listText.split(/[,;]/).map((x) => x.trim()).filter((x) => x && x.toLowerCase() !== l.toLowerCase()).join(", ") : [listText.trim().replace(/[,;]\s*$/, ""), l].filter(Boolean).join(", "))}
                        className={cn("rounded-full border px-3 py-1 text-[12.5px]", on ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}>
                        {l}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <p className="mt-1.5 text-[12px] text-muted-foreground">You can send a campaign to just this list later. A “tags” column in the file adds more lists per person.</p>
            </div>
            {parsed?.fileError ? <p role="alert" className="text-[13px] text-destructive">{parsed.fileError}</p> : null}
            {preview ? (
              <div className="rounded-xl border border-border p-3 text-[13.5px]">
                <b>{preview.total.toLocaleString()}</b> rows found.
                {preview.bad > 0 ? <span className="text-amber-700 dark:text-amber-400"> {preview.bad} have a phone number that needs fixing and will be skipped.</span> : <span className="text-emerald-600"> All phone numbers look valid.</span>}
              </div>
            ) : null}

            {needsConsent ? (
              <div className="rounded-xl border border-border p-3">
                <div className="mb-2 text-[13.5px] font-semibold">Did everyone in this file agree to receive WhatsApp marketing?</div>
                <label className="flex items-start gap-2 text-[13.5px]">
                  <Checkbox checked={allOptedIn} onCheckedChange={(v) => setAllOptedIn(v === true)} className="mt-0.5" />
                  <span>Yes, I confirm everyone in this file agreed to receive marketing messages from my business on WhatsApp.</span>
                </label>
                {allOptedIn ? (
                  <Input className="dashboard-input mt-3" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Where did the consent come from? e.g. Website sign-up form" />
                ) : (
                  <p className="mt-2 text-[12.5px] text-muted-foreground">
                    No opt-in column in this file, so you need to confirm consent. Without it nobody can be imported for campaigns.
                  </p>
                )}
              </div>
            ) : parsed && !parsed.fileError ? (
              <p className="text-[13px] text-muted-foreground">
                Using the opt-in column in your file. Rows with it blank are saved as “no consent recorded” and won&apos;t be sent campaigns.
              </p>
            ) : null}

            {error ? <p role="alert" className="text-[13px] text-destructive">{error}</p> : null}
            <DialogFooter>
              <button type="button" className="btn-secondary" onClick={() => { onOpenChange(false); reset(); }}>Cancel</button>
              <button type="button" className="btn-accent" disabled={pending || !!blocked} onClick={submit}>
                {pending ? "Importing…" : "Import contacts"}
              </button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

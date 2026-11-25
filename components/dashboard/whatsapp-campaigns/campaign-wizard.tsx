"use client";

import { AlertTriangle, CalendarClock, Check, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createCampaignAction,
  previewAudienceAction,
  sendTestMessageAction,
  type AudiencePreview,
} from "@/lib/whatsapp-campaigns/campaign-actions";
import { isValidTimeZone, RETARGET_SEGMENTS, zonedTimeToUtc, type RetargetSegment } from "@/lib/whatsapp-campaigns/engine";
import { summarizeComponents, variableCount } from "@/lib/whatsapp-campaigns/template-schema";
import { formFromComponents } from "@/lib/whatsapp-campaigns/template-status";
import {
  BUILT_IN_FIELDS,
  mappingSlots,
  parseProductSections,
  resolveSendValues,
  type ContactLike,
  type MappingSlot,
  type VariableMapping,
  type VariableSource,
} from "@/lib/whatsapp-campaigns/variables";
import { cn } from "@/lib/utils";

import { SectionsEditor, ThumbnailPicker } from "./product-pickers";
import { TemplatePreview } from "./template-preview";
import { FieldError, StepCard, StepIntro, WizardShell } from "./wizard-shell";

const STEPS = [
  { id: 1, label: "Template" },
  { id: 2, label: "Audience" },
  { id: 3, label: "Message details" },
  { id: 4, label: "Review & send" },
];

export type CampaignTemplateOption = {
  id: string;
  name: string;
  language: string;
  category: string;
  components: unknown;
  /** The WhatsApp number this template belongs to (its product catalog is read for product pickers). */
  connectionId?: string;
  /** Pre-filled destinations of click-tracked buttons (`link_<index>`), from the saved template. */
  defaultLinks?: Record<string, string>;
};

type Props = {
  templates: CampaignTemplateOption[];
  businessName: string;
  initialTemplateId?: string | null;
  /** Earlier campaigns that can be re-targeted. */
  pastCampaigns: { id: string; name: string; when: string; recipients: number }[];
  initialRetarget?: { campaignId: string; segment: RetargetSegment } | null;
};


function localDefaults() {
  const d = new Date(Date.now() + 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:00`,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  };
}

export function CampaignWizard({ templates, businessName, initialTemplateId, pastCampaigns, initialRetarget }: Props) {
  const router = useRouter();
  const defaults = useMemo(localDefaults, []);
  const [step, setStep] = useState(1);
  const [templateId, setTemplateId] = useState(initialTemplateId ?? "");
  const [name, setName] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [source, setSource] = useState<"contacts" | "retarget">(initialRetarget ? "retarget" : "contacts");
  const [retargetId, setRetargetId] = useState(initialRetarget?.campaignId ?? "");
  const [segment, setSegment] = useState<RetargetSegment>(initialRetarget?.segment ?? "not_read");
  const retarget = source === "retarget" && retargetId ? { campaignId: retargetId, segment } : null;
  const retargetKey = retarget ? `${retarget.campaignId}:${retarget.segment}` : "";
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingAud, setLoadingAud] = useState(false);
  const [mapping, setMapping] = useState<VariableMapping>(() => linkDefaults(templates.find((t) => t.id === initialTemplateId)));
  const [mediaUrl, setMediaUrl] = useState("");
  const [sampleIdx, setSampleIdx] = useState(0);
  const [testPhone, setTestPhone] = useState("");
  const [testing, setTesting] = useState(false);
  const [mode, setMode] = useState<"now" | "later">("now");
  const [date, setDate] = useState(defaults.date);
  const [time, setTime] = useState(defaults.time);
  const [tz, setTz] = useState(defaults.tz);
  const [confirm, setConfirm] = useState(false);
  const [shown, setShown] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const sendable = useMemo(() => templates.filter((t) => !summarizeComponents(t.components).unsupportedReason), [templates]);
  const template = templates.find((t) => t.id === templateId) ?? null;
  const summary = useMemo(() => (template ? summarizeComponents(template.components) : null), [template]);
  const slots = useMemo(() => (summary ? mappingSlots(summary) : []), [summary]);
  const hasMedia = !!summary && ["IMAGE", "VIDEO", "DOCUMENT"].includes(summary.headerFormat);
  const zones = useMemo(() => {
    const all: string[] = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    return all.includes(tz) ? all : [tz, ...all];
  }, [tz]);

  /* load the audience preview whenever the tags (or template) change */
  const reqId = useRef(0);
  useEffect(() => {
    if (step < 2) return;
    const id = ++reqId.current;
    setLoadingAud(true);
    previewAudienceAction({ tags, templateId: templateId || null, retarget }).then((r) => {
      if (id !== reqId.current) return;
      setLoadingAud(false);
      if ("error" in r) {
        setPreviewError(r.error);
        setPreview(null);
      } else {
        setPreviewError(null);
        setPreview(r.preview);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- retargetKey stands for `retarget`
  }, [tags, templateId, step, retargetKey]);

  const sample: (ContactLike & { id: string }) | null = preview?.samples[sampleIdx] ?? preview?.samples[0] ?? null;

  const setSlot = (key: string, patch: Partial<VariableSource>) =>
    setMapping((m) => ({
      ...m,
      [key]: { ...(m[key] ?? { type: "field" as const, value: "" }), ...patch },
    }));

  /* ───── validation per step ───── */
  const errors: Record<number, string[]> = { 1: [], 2: [], 3: [], 4: [] };
  if (!template) errors[1].push("Choose an approved template.");
  if (!name.trim()) errors[1].push("Give the campaign a name.");
  if (source === "retarget" && !retargetId) errors[2].push("Choose the earlier campaign to re-send to.");
  if (step >= 2 && preview && preview.eligible === 0) {
    errors[2].push("No contacts in this audience can receive marketing yet. Add or opt in contacts first.");
  }
  if (preview?.tier?.limit != null && preview.eligible + preview.tier.sentToday > preview.tier.limit) {
    errors[2].push(`Your WhatsApp number can message ${preview.tier.limit.toLocaleString()} customers per 24 hours. Choose a smaller audience or schedule for tomorrow.`);
  }
  for (const s of slots) {
    const v = mapping[s.key]?.value?.trim();
    if (!v) {
      if (!s.optional) errors[3].push(`Choose a value for “${s.label}”.`);
    } else if (s.kind === "expiry" && !(Date.parse(v) > Date.now() + 10 * 60_000)) errors[3].push("Pick an offer end time at least 10 minutes from now.");
    else if (s.kind === "cardmedia" && !/^https:\/\/\S+\.\S+/.test(v)) errors[3].push(`“${s.label}” needs a public link starting with https://`);
    else if (s.kind === "link" && !/^https:\/\/\S+\.\S+/.test(v)) errors[3].push(`“${s.label}” needs a full address starting with https://`);
    else if (s.kind === "sections") {
      const r = parseProductSections(v);
      if (!r.ok) errors[3].push(r.error);
    }
  }
  if (hasMedia && !/^https:\/\/\S+\.\S+/.test(mediaUrl.trim())) errors[3].push("Paste the public https:// link of the file to send in the header.");
  let startsAt: Date | null = null;
  if (mode === "later") {
    startsAt = isValidTimeZone(tz) ? zonedTimeToUtc(date, time, tz) : null;
    if (!startsAt) errors[4].push("Enter a valid date and time.");
    else if (startsAt.getTime() < Date.now() + 2 * 60_000) errors[4].push("Pick a time at least a few minutes from now.");
  }
  if (!confirm) errors[4].push("Tick the box to confirm these customers agreed to receive your WhatsApp marketing.");

  const completed = [1, 2, 3].filter((s) => errors[s].length === 0 && (s === 1 || (s === 2 ? !!preview : true)));

  function go(target: number) {
    if (target > step) {
      for (let s = step; s < target; s++) {
        if (errors[s].length > 0 || (s === 2 && !preview)) {
          setShown((p) => ({ ...p, [s]: true }));
          setStep(s);
          return;
        }
      }
    }
    setServerError(null);
    setStep(target);
  }

  /* ───── live preview ───── */
  const previewForm = useMemo(() => {
    if (!summary || !template) return null;
    const contact: ContactLike = sample ?? { name: "Sara Ali", phone: "+97455123456", email: null, country: null };
    const form = formFromComponents({ name: template.name, language: template.language, category: template.category, components: template.components });
    // One value at a time, so a blank slot shows as {{n}} instead of hiding the whole preview.
    const one = (key: string): string => {
      const src = mapping[key];
      if (!src?.value) return "";
      const r = resolveSendValues({ "1": src }, { ...summary, bodyVariableCount: 1, buttons: [], headerVariable: false, headerFormat: "NONE", lto: null, carousel: null }, contact);
      return r.ok ? r.values.body[0] : "";
    };
    form.bodySamples = Array.from({ length: summary.bodyVariableCount }, (_, i) => one(String(i + 1)));
    if (form.header.type === "text") {
      const r = resolveSendValues(mapping, { ...summary, bodyVariableCount: 0, buttons: [], lto: null, carousel: null }, contact);
      form.header.textSample = r.ok ? (r.values.headerText ?? "") : "";
    }
    if (form.header.type === "image") form.header.mediaPreview = mediaUrl;
    form.header.mediaFileName = mediaUrl ? mediaUrl.split("/").pop() ?? "" : "";
    if (form.type === "carousel") {
      form.carousel.cards = form.carousel.cards.map((c, i) => ({
        ...c,
        mediaPreview: c.headerType === "image" ? (mapping[`card_${i}_media`]?.value ?? "") : "",
        bodySamples: Array.from({ length: variableCount(c.body) }, (_, v) => mapping[`card_${i}_b${v + 1}`]?.value ?? ""),
      }));
    }
    return form;
  }, [summary, template, mapping, sample, mediaUrl]);

  async function sendTest() {
    if (!template) return;
    setTesting(true);
    const r = await sendTestMessageAction({ templateId: template.id, phone: testPhone, mapping, headerMediaUrl: mediaUrl, sample });
    setTesting(false);
    if ("error" in r) toast.error(r.error);
    else toast.success("Test sent. Check your WhatsApp.");
  }

  async function submit() {
    if (errors[1].length || errors[2].length || errors[3].length || errors[4].length) {
      setShown({ 1: true, 2: true, 3: true, 4: true });
      const first = [1, 2, 3, 4].find((s) => errors[s].length > 0)!;
      setStep(first);
      return;
    }
    setBusy(true);
    setServerError(null);
    const res = await createCampaignAction({
      name,
      templateId,
      tags,
      retarget,
      mapping,
      headerMediaUrl: mediaUrl || undefined,
      schedule: mode === "now" ? { mode: "now" } : { mode: "later", date, time, timezone: tz },
    });
    setBusy(false);
    if ("error" in res) return void setServerError(res.error);
    toast.success(res.startsAt ? "Campaign scheduled." : "Campaign is sending.");
    router.push(`/dashboard/marketing/whatsapp/campaigns/${res.campaignId}`);
    router.refresh();
  }

  const fieldOptions = [
    ...BUILT_IN_FIELDS.map((f) => ({ value: f.key, label: f.label })),
    ...(preview?.customFields ?? []).map((f) => ({ value: f, label: `${f} (your column)` })),
  ];
  const shownErrors = (s: number) =>
    shown[s] && errors[s].length > 0 ? (
      <Alert variant="destructive" className="mb-4">
        <AlertTitle>Please fix this first</AlertTitle>
        <AlertDescription>
          <ul className="list-disc pl-5">{errors[s].map((e) => <li key={e}>{e}</li>)}</ul>
        </AlertDescription>
      </Alert>
    ) : null;

  const slotRow = (s: MappingSlot) => {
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
              onChange={(e) => setSlot(s.key, { type: "text", value: e.target.value ? new Date(e.target.value).toISOString() : "" })}
            />
            <p className="mt-1.5 text-[12.5px] text-muted-foreground">The countdown on the message ends at this time (your device&apos;s time zone). Every customer sees the same end time.</p>
          </>
        ) : s.kind === "location" ? (
          <Input
            className="dashboard-input max-w-[360px]"
            value={src?.value ?? ""}
            placeholder={s.key === "loc_lat" ? "25.2854" : s.key === "loc_lng" ? "51.5310" : s.key === "loc_name" ? "Lucky Café - West Bay" : "Street, city"}
            inputMode={s.key === "loc_lat" || s.key === "loc_lng" ? "decimal" : "text"}
            onChange={(e) => setSlot(s.key, { type: "text", value: e.target.value })}
          />
        ) : s.kind === "thumb" ? (
          <ThumbnailPicker connectionId={template?.connectionId} value={src?.value ?? ""} onChange={(v) => setSlot(s.key, { type: "text", value: v })} />
        ) : s.kind === "sections" ? (
          <SectionsEditor connectionId={template?.connectionId} value={src?.value ?? ""} onChange={(v) => setSlot(s.key, { type: "text", value: v })} />
        ) : s.kind === "cardmedia" ? (
          <Input className="dashboard-input max-w-[520px]" value={src?.value ?? ""} placeholder="https://yourshop.com/images/card.jpg" onChange={(e) => setSlot(s.key, { type: "text", value: e.target.value })} />
        ) : s.kind === "link" ? (
          <>
            <Input className="dashboard-input max-w-[520px]" value={src?.value ?? ""} placeholder="https://yourshop.com/offer"
              onChange={(e) => setSlot(s.key, { type: "text", value: e.target.value })} />
            <p className="mt-1.5 text-[12.5px] text-muted-foreground">Taps on this button are counted for this campaign, then sent here.</p>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Select value={src?.type === "text" ? "__text" : src?.value || ""} onValueChange={(v) => setSlot(s.key, v === "__text" ? { type: "text", value: "" } : { type: "field", value: v })}>
              <SelectTrigger className="dashboard-input h-10 w-[230px]"><SelectValue placeholder="Choose…" /></SelectTrigger>
              <SelectContent>
                {fieldOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                <SelectItem value="__text">Fixed text for everyone…</SelectItem>
              </SelectContent>
            </Select>
            {src?.type === "text" ? (
              <Input className="dashboard-input w-[240px]" value={src.value} placeholder={s.kind === "coupon" ? "e.g. SAVE20" : "Type the text"} onChange={(e) => setSlot(s.key, { value: e.target.value })} />
            ) : src?.value ? (
              <Input className="dashboard-input w-[200px]" value={src.fallback ?? ""} placeholder="If empty, use… (optional)" onChange={(e) => setSlot(s.key, { fallback: e.target.value })} />
            ) : null}
          </div>
        )}
      </div>
    );
  };

  return (
    <WizardShell
      title="New campaign"
      subtitle={name || "Not sent yet"}
      breadcrumbRoot="WhatsApp Campaign"
      steps={STEPS}
      current={step}
      completed={completed}
      onSelect={go}
      onBack={() => setStep((s) => Math.max(1, s - 1))}
      onNext={() => go(step + 1)}
      busy={busy}
      exitHref="/dashboard/marketing/whatsapp/campaigns"
      preview={previewForm ? <TemplatePreview form={previewForm} businessName={businessName} /> : <p className="mt-10 text-center text-sm text-muted-foreground">Choose a template to see the preview.</p>}
      finalAction={
        <button type="button" className="btn-accent" onClick={() => void submit()} disabled={busy}>
          {mode === "later" ? <CalendarClock className="size-3.5" aria-hidden /> : <Send className="size-3.5" aria-hidden />}
          {busy ? "Working…" : mode === "later" ? "Schedule campaign" : "Send now"}
        </button>
      }
    >
      {serverError ? (
        <Alert variant="destructive" className="mb-4">
          <AlertTitle>The campaign wasn&apos;t created</AlertTitle>
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      ) : null}

      {/* ───────── Step 1: template ───────── */}
      {step === 1 ? (
        <>
          <StepIntro title="Choose a template" description="Only templates Meta has approved can be sent." />
          {shownErrors(1)}
          <StepCard num={1} title="Campaign name" hint="For you only - customers never see it.">
            <Input className="dashboard-input max-w-[420px]" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Eid offer - VIP customers" />
          </StepCard>
          <StepCard num={2} title="Approved templates">
            {sendable.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                You have no approved templates yet. Create one on the Templates page and come back once Meta approves it.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {sendable.map((t) => {
                  const s = summarizeComponents(t.components);
                  const on = t.id === templateId;
                  return (
                    <button key={t.id} type="button" onClick={() => { setTemplateId(t.id); setMapping(linkDefaults(t)); setMediaUrl(""); }}
                      className={cn("rounded-xl border p-4 text-left transition-colors", on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}>
                      <div className="flex items-center justify-between">
                        <span className="text-[14.5px] font-semibold">{t.name}</span>
                        {on ? <Check className="size-4 text-[var(--accent)]" aria-hidden /> : null}
                      </div>
                      <div className="mt-0.5 text-[12.5px] text-muted-foreground">{t.category === "MARKETING" ? "Marketing" : "Utility"} · {t.language}</div>
                      <p className="mt-2 line-clamp-3 text-[13px]" dir="auto">{s.bodyText || (s.carousel ? `Carousel with ${s.carousel.cards.length} cards` : s.callPermission ? "Call permission request" : "")}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </StepCard>
        </>
      ) : null}

      {/* ───────── Step 2: audience ───────── */}
      {step === 2 ? (
        <>
          <StepIntro title="Choose your audience" description="Only customers who opted in receive it. Pick everyone, or one or more of your lists." />
          {shownErrors(2)}
          {previewError ? <Alert variant="destructive" className="mb-4"><AlertDescription>{previewError}</AlertDescription></Alert> : null}
          <StepCard num={1} title="Who should get it?">
            <div className="mb-3 flex flex-wrap gap-2">
              {([["contacts", "My contacts"], ["retarget", "People from an earlier campaign"]] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => setSource(v)} className={cn("rounded-full border px-4 py-1.5 text-[13.5px]", source === v ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)]")}>{l}</button>
              ))}
            </div>
            {source === "retarget" ? (
              <div className="space-y-3">
                {pastCampaigns.length === 0 ? (
                  <p className="text-sm text-muted-foreground">You haven&apos;t sent a campaign yet, so there is nobody to re-target.</p>
                ) : (
                  <>
                    <Select value={retargetId} onValueChange={(v) => { setRetargetId(v); if (!name.trim()) setName(`Follow-up: ${pastCampaigns.find((c) => c.id === v)?.name ?? ""}`); }}>
                      <SelectTrigger className="dashboard-input h-10 w-full max-w-[520px]"><SelectValue placeholder="Choose the earlier campaign…" /></SelectTrigger>
                      <SelectContent className="max-h-72">
                        {pastCampaigns.map((c) => <SelectItem key={c.id} value={c.id}>{c.name} · {c.when} · {c.recipients.toLocaleString()} people</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {RETARGET_SEGMENTS.map((x) => (
                        <button key={x.value} type="button" onClick={() => setSegment(x.value)} className={cn("rounded-xl border p-3 text-left", segment === x.value ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}>
                          <div className="text-[13.5px] font-semibold">{x.label}</div>
                          <div className="text-[12.5px] text-muted-foreground">{x.hint}</div>
                        </button>
                      ))}
                    </div>
                    <p className="text-[12.5px] text-muted-foreground">Anyone who has opted out since is still left out automatically.</p>
                  </>
                )}
              </div>
            ) : null}
            <div className={cn("flex flex-wrap gap-2", source === "retarget" && "hidden")}>
              <button type="button" onClick={() => setTags([])} className={cn("rounded-full border px-3.5 py-1.5 text-[13.5px]", tags.length === 0 ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)]")}>
                All opted-in contacts
              </button>
              {(preview?.tags ?? []).map((t) => {
                const on = tags.includes(t.tag);
                return (
                  <button key={t.tag} type="button" onClick={() => setTags(on ? tags.filter((x) => x !== t.tag) : [...tags, t.tag])}
                    className={cn("rounded-full border px-3.5 py-1.5 text-[13.5px]", on ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)]")}>
                    {t.tag} <span className="text-muted-foreground">({t.count})</span>
                  </button>
                );
              })}
            </div>
            {source === "contacts" && tags.length > 1 ? <p className="mt-2 text-[12.5px] text-muted-foreground">Contacts with any of these tags are included.</p> : null}
          </StepCard>

          <StepCard num={2} title="Who will receive it">
            {loadingAud && !preview ? <p className="text-sm text-muted-foreground">Counting…</p> : null}
            {preview ? (
              <div className={cn(loadingAud && "opacity-60")}>
                <div className="flex items-baseline gap-2">
                  <span className="font-display text-4xl font-extrabold text-emerald-600">{preview.eligible.toLocaleString()}</span>
                  <span className="text-[14px] text-muted-foreground">will receive this campaign (out of {preview.matched.toLocaleString()} matching contacts)</span>
                </div>
                {preview.matched - preview.eligible > 0 ? (
                  <ul className="mt-3 space-y-1 text-[13.5px]">
                    {preview.exclusions.notOptedIn > 0 ? <li><b>{preview.exclusions.notOptedIn.toLocaleString()}</b> left out - no marketing consent recorded</li> : null}
                    {preview.exclusions.optedOut > 0 ? <li><b>{preview.exclusions.optedOut.toLocaleString()}</b> left out - opted out</li> : null}
                    {preview.exclusions.invalidPhone > 0 ? <li><b>{preview.exclusions.invalidPhone.toLocaleString()}</b> left out - phone number missing or not in international format</li> : null}
                    {preview.exclusions.duplicate > 0 ? <li><b>{preview.exclusions.duplicate.toLocaleString()}</b> left out - same number listed twice</li> : null}
                  </ul>
                ) : null}
                {preview.tier ? (
                  <p className="mt-3 text-[13px] text-muted-foreground">
                    Your WhatsApp number can message {preview.tier.limit ? preview.tier.limit.toLocaleString() : "an unlimited number of"} customers per 24 hours; {preview.tier.sentToday.toLocaleString()} already today.
                  </p>
                ) : null}
                {preview.northAmericaNumbers > 0 && template?.category === "MARKETING" ? (
                  <p className="mt-3 flex gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-[13px] text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {preview.northAmericaNumbers.toLocaleString()} numbers start with +1 (US/Canada). Meta&apos;s documentation says WhatsApp currently doesn&apos;t deliver marketing templates to US numbers, so those may fail.
                  </p>
                ) : null}
              </div>
            ) : null}
          </StepCard>
        </>
      ) : null}

      {/* ───────── Step 3: message details ───────── */}
      {step === 3 && summary ? (
        <>
          <StepIntro title="Fill in the message details" description="Decide what goes into each blank in the template. The preview on the right uses a real contact." />
          {shownErrors(3)}
          {preview && preview.samples.length > 1 ? (
            <div className="mb-3 flex items-center gap-2 text-[13.5px]">
              <span className="text-muted-foreground">Preview as</span>
              <Select value={String(sampleIdx)} onValueChange={(v) => setSampleIdx(Number(v))}>
                <SelectTrigger className="dashboard-input h-9 w-[220px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {preview.samples.map((c, i) => <SelectItem key={c.id} value={String(i)}>{c.name || c.phone}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {slots.length === 0 && !hasMedia ? (
            <StepCard title="Nothing to fill in"><p className="text-sm text-muted-foreground">This template has no variables - everyone receives exactly the same message.</p></StepCard>
          ) : null}
          {slots.length > 0 ? <StepCard title="Template values"><div className="space-y-3">{slots.map(slotRow)}</div></StepCard> : null}
          {hasMedia ? (
            <StepCard title={`Header ${summary.headerFormat.toLowerCase()}`} hint="The file customers will see. It must be publicly reachable at an https:// link.">
              <Input className="dashboard-input max-w-[520px]" value={mediaUrl} onChange={(e) => setMediaUrl(e.target.value)} placeholder="https://yourshop.com/images/offer.jpg" />
            </StepCard>
          ) : null}
          <StepCard title="Send yourself a test" hint="Optional. See the real message on your own phone before sending to customers.">
            <div className="flex flex-wrap items-center gap-2">
              <Input className="dashboard-input w-[260px]" dir="ltr" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="Your number, e.g. +97455123456" />
              <button type="button" className="btn-secondary" disabled={testing || !testPhone || errors[3].length > 0} onClick={() => void sendTest()}>
                <Send className="size-3.5" aria-hidden /> {testing ? "Sending…" : "Send test"}
              </button>
            </div>
            {summary.buttons.some((b) => b.tracked) ? <p className="mt-2 text-[12.5px] text-muted-foreground">Tracked links in a test open a “not found” page - only real campaign messages carry a working link.</p> : null}
          </StepCard>
        </>
      ) : null}

      {/* ───────── Step 4: review & send ───────── */}
      {step === 4 && template ? (
        <>
          <StepIntro title="Review and send" description="Check everything, then send now or pick a time." />
          {shownErrors(4)}
          <StepCard num={1} title="Summary">
            <dl className="grid max-w-[560px] grid-cols-[140px_1fr] gap-y-2 text-[14px]">
              <dt className="text-muted-foreground">Campaign</dt><dd className="font-medium">{name}</dd>
              <dt className="text-muted-foreground">Template</dt><dd className="font-medium">{template.name} ({template.language})</dd>
              <dt className="text-muted-foreground">Audience</dt><dd className="font-medium">{retarget ? `${pastCampaigns.find((c) => c.id === retargetId)?.name ?? "Earlier campaign"} - ${RETARGET_SEGMENTS.find((x) => x.value === segment)?.label}` : tags.length ? tags.join(", ") : "All opted-in contacts"}</dd>
              <dt className="text-muted-foreground">Recipients</dt><dd className="font-medium">{preview?.eligible.toLocaleString() ?? "—"}</dd>
            </dl>
          </StepCard>
          <StepCard num={2} title="When should it go out?">
            <div className="mb-3 flex gap-2">
              {(["now", "later"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)} className={cn("rounded-full border px-4 py-1.5 text-[13.5px]", mode === m ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)]")}>
                  {m === "now" ? "Send now" : "Schedule for later"}
                </button>
              ))}
            </div>
            {mode === "later" ? (
              <div className="flex flex-wrap items-center gap-2">
                <Input type="date" className="dashboard-input w-[170px]" value={date} onChange={(e) => setDate(e.target.value)} />
                <Input type="time" className="dashboard-input w-[130px]" value={time} onChange={(e) => setTime(e.target.value)} />
                <Select value={tz} onValueChange={setTz}>
                  <SelectTrigger className="dashboard-input h-10 w-[240px]"><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-72">{zones.map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            ) : null}
            {mode === "later" && startsAt ? <p className="mt-2 text-[12.5px] text-muted-foreground">Sends at {startsAt.toLocaleString()} (your computer&apos;s time).</p> : null}
          </StepCard>
          <StepCard num={3} title="Cost and consent">
            <p className="rounded-lg bg-muted px-3 py-2.5 text-[13.5px]">
              <b>Meta charges per marketing message to your WhatsApp account.</b> It is billed by Meta to the payment method on your WhatsApp Business account, not by ReplyCleverly.
            </p>
            <label className="mt-3 flex items-start gap-2 text-[13.5px]">
              <Checkbox checked={confirm} onCheckedChange={(v) => setConfirm(v === true)} className="mt-0.5" />
              <span>I confirm everyone in this audience agreed to receive WhatsApp marketing from my business.</span>
            </label>
            <FieldError message={shown[4] && !confirm ? "Please confirm to continue." : undefined} />
          </StepCard>
        </>
      ) : null}
    </WizardShell>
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

/** The click-tracked buttons' destinations saved with the template, as campaign mapping entries. */
function linkDefaults(t: { defaultLinks?: Record<string, string> } | undefined): VariableMapping {
  return Object.fromEntries(Object.entries(t?.defaultLinks ?? {}).map(([k, v]) => [k, { type: "text" as const, value: v }]));
}

"use client";

import { AlertTriangle, ArrowLeft, Check, Info, Loader2, Plus, Save, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { listAvailableFlowsAction, type AvailableFlow } from "@/lib/whatsapp-campaigns/flow-actions";
import { checkTemplateNameAction, saveTemplateAction } from "@/lib/whatsapp-campaigns/template-actions";
import {
  ALLOWED_CATEGORIES,
  emptyCarouselCard,
  emptyTemplateForm,
  HEADER_TYPES_BY_TYPE,
  isRtlText,
  suggestTemplateName,
  syncBodySamples,
  TEMPLATE_LANGUAGES,
  TEMPLATE_LIMITS,
  validateTemplateForm,
  variableCount,
  type WaCarouselCard,
  type WaCategory,
  type WaFormButton,
  type WaTemplateForm,
} from "@/lib/whatsapp-campaigns/template-schema";
import { CATEGORY_GUIDE, templateTypeInfo, type WaTemplateType } from "@/lib/whatsapp-campaigns/template-types";
import { cn } from "@/lib/utils";

import { WaPageHeader } from "./page-header";
import { RichTextBox } from "./rich-text-box";
import { ButtonEditor, Field, HeaderTypeChips, MediaUpload, Note, Section } from "./template-fields";
import { ACCENT, TemplatePicker, TypeIcon } from "./template-picker";
import { TemplatePreview } from "./template-preview";

export type ConnectionOption = { id: string; label: string; usable: boolean; problem: string | null };

type Props = {
  connections: ConnectionOption[];
  businessName: string;
  /** Public origin of this app, used for click-tracked links. Empty = tracking unavailable. */
  linkBase: string;
  /** A marketing starter's pre-filled form (not yet saved). */
  starter?: WaTemplateForm | null;
  /** Jump straight into a type (e.g. from the list page's "New offer template"). */
  initialType?: WaTemplateType | null;
  /** Meta Flow id to pre-select in a Flows template (from the Forms page's "Use in a template"). */
  initialFlowId?: string | null;
  initial?: {
    templateId: string;
    form: WaTemplateForm;
    status: string;
    connectionId: string;
    onMeta: boolean;
  } | null;
};

const LIST_PATH = "/dashboard/marketing/whatsapp/templates";
const LIBRARY_PATH = "/dashboard/marketing/whatsapp/library";
const OPT_OUT_LINE = "Reply STOP to unsubscribe";
const FOOTER_TYPES: WaTemplateType[] = ["custom", "flows", "catalog", "mpm", "call_permission", "order_status", "order_details", "checkout", "payment_request"];
/** Marketing-style types get the opt-out line by default; transactional ones (orders, payments) do not. */
const OPT_OUT_TYPES: WaTemplateType[] = ["custom", "flows", "catalog", "mpm", "call_permission", "checkout"];

/** A fresh form for a chosen type, with the sensible defaults for it. */
function formForType(type: WaTemplateType): WaTemplateForm {
  const f = emptyTemplateForm(type);
  const cats = ALLOWED_CATEGORIES[type];
  f.category = cats[0];
  if (OPT_OUT_TYPES.includes(type)) f.footer = OPT_OUT_LINE;
  if (type === "lto") f.lto = { text: "Expiring offer!", hasExpiration: true };
  if (type === "carousel") f.footer = "";
  return f;
}

export function TemplateBuilder({ connections, businessName, linkBase, starter, initialType, initialFlowId, initial }: Props) {
  const router = useRouter();
  const startType = initial?.form.type ?? starter?.type ?? initialType ?? null;
  const [stage, setStage] = useState<"pick" | "build">(startType ? "build" : "pick");
  const [form, setForm] = useState<WaTemplateForm>(
    () => {
      if (initial?.form) return initial.form;
      if (starter) return starter;
      const f = formForType(initialType && ALLOWED_CATEGORIES[initialType] ? initialType : "custom");
      if (f.type === "flows" && initialFlowId && /^\d{5,25}$/.test(initialFlowId)) f.flow = { ...f.flow, flowId: initialFlowId };
      return f;
    },
  );
  const formRef = useRef(form);
  useEffect(() => {
    formRef.current = form;
  });
  const [flowChoices, setFlowChoices] = useState<AvailableFlow[] | null>(null);
  const [flowNote, setFlowNote] = useState<string | null>(null);
  const [flowManual, setFlowManual] = useState(false);
  const [templateId, setTemplateId] = useState<string | null>(initial?.templateId ?? null);
  const [connectionId, setConnectionId] = useState<string>(
    initial?.connectionId ?? connections.find((c) => c.usable)?.id ?? connections[0]?.id ?? "",
  );
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState<null | "draft" | "submit">(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [nameState, setNameState] = useState<"idle" | "checking" | "free" | "taken">("idle");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const type = form.type ?? "custom";
  const info = templateTypeInfo(type);
  const accent = ACCENT[info.accent];
  const locked = initial?.onMeta === true;
  const connection = connections.find((c) => c.id === connectionId);
  const { errors, warnings } = useMemo(() => validateTemplateForm(form), [form]);
  const errorCount = Object.keys(errors).length;
  const showErr = (k: string): string | undefined => (attempted || (k === "name" && form.name.length > 0) ? errors[k] : undefined);
  const visibleErrors = useMemo(() => {
    const out: Record<string, string | undefined> = {};
    for (const k of Object.keys(errors)) out[k] = showErr(k);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors, attempted]);

  const set = (patch: Partial<WaTemplateForm>) => {
    setServerError(null);
    setForm((f) => ({ ...f, ...patch }));
  };
  const setBody = (body: string) => set({ body, bodySamples: syncBodySamples(body, form.bodySamples) });
  const setHeader = (patch: Partial<WaTemplateForm["header"]>) => set({ header: { ...form.header, ...patch } });

  // Live "is this name free" check beside the name field.
  useEffect(() => {
    if (locked || errors.name || !form.name || !connectionId) {
      setNameState("idle");
      return;
    }
    setNameState("checking");
    const t = setTimeout(async () => {
      const r = await checkTemplateNameAction({ name: form.name, language: form.language, connectionId, templateId });
      setNameState("error" in r ? "idle" : r.available ? "free" : "taken");
    }, 450);
    return () => clearTimeout(t);
  }, [form.name, form.language, connectionId, templateId, locked, errors.name]);

  // Flows template: list the published forms to choose from.
  const isFlowsType = (form.type ?? "custom") === "flows";
  useEffect(() => {
    if (!isFlowsType || !connectionId) return;
    let live = true;
    listAvailableFlowsAction(connectionId).then((r) => {
      if (!live) return;
      if ("error" in r) {
        setFlowChoices([]);
        setFlowNote(r.error);
      } else {
        setFlowChoices(r.flows);
        setFlowNote(r.note);
        // A form built here always opens on its FORM screen.
        const pre = r.flows.find((f) => f.metaId === formRef.current.flow.flowId);
        if (pre?.mine && !formRef.current.flow.screen) setForm((f) => ({ ...f, flow: { ...f.flow, screen: "FORM" } }));
      }
    });
    return () => {
      live = false;
    };
  }, [isFlowsType, connectionId]);

  function pickType(t: WaTemplateType) {
    setForm(formForType(t));
    setAttempted(false);
    setStage("build");
    window.scrollTo?.({ top: 0 });
  }

  function scrollToFirstError() {
    const first = Object.keys(errors)[0];
    if (!first) return;
    const parts = first.split(".");
    // try the most specific data-field first, then fall back to its parent group
    for (let n = parts.length; n >= 1; n--) {
      const el = document.querySelector(`[data-field="${parts.slice(0, n).join(".")}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
    }
    topRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  async function save(submit: boolean) {
    setAttempted(true);
    setServerError(null);
    if (!connection?.usable) {
      toast.error(connection?.problem ?? "Connect your WhatsApp number first (Integrations > WhatsApp).");
      return;
    }
    if (submit && errorCount > 0) {
      toast.error(`${errorCount} thing${errorCount === 1 ? "" : "s"} to fix before you can submit.`);
      requestAnimationFrame(scrollToFirstError);
      return;
    }
    if (!submit && (errors.name || errors.language)) {
      requestAnimationFrame(scrollToFirstError);
      return;
    }
    if (nameState === "taken") {
      setServerError("You already have a template with this name and language on this WhatsApp number. Choose a different name.");
      return;
    }
    setBusy(submit ? "submit" : "draft");
    const res = await saveTemplateAction({ templateId, connectionId, form, submit });
    setBusy(null);
    if ("error" in res) {
      setServerError(res.error);
      toast.error(res.error);
      return;
    }
    setTemplateId(res.templateId);
    if (submit) {
      toast.success("Sent to Meta for review. You'll see the result on the Templates page.");
      router.push(LIST_PATH);
      router.refresh();
    } else {
      toast.success("Draft saved.");
    }
  }

  /* ───────────── pick a type ───────────── */
  if (stage === "pick") {
    return (
      <div>
        <WaPageHeader
          title="Create a template"
          description="A template is the message you send to customers. Pick a type, write it once, and Meta reviews it before you can send."
          actions={
            <Link href={LIST_PATH} className="btn-secondary">
              <ArrowLeft className="size-3.5" aria-hidden /> All templates
            </Link>
          }
        />
        <TemplatePicker businessName={businessName} onPick={pickType} libraryHref={LIBRARY_PATH} />
      </div>
    );
  }

  /* ───────────── build ───────────── */
  const headerOptions = HEADER_TYPES_BY_TYPE[type];
  const categories = ALLOWED_CATEGORIES[type];
  const bodyVars = variableCount(form.body);
  const rtl = isRtlText(form.body);
  const hasFooter = FOOTER_TYPES.includes(type);
  const hasCustomButtons = type === "custom" || type === "lto";
  const bodyMax = type === "lto" ? TEMPLATE_LIMITS.ltoBody : TEMPLATE_LIMITS.body;
  let n = 0;
  const nextNum = () => ++n;

  return (
    <div ref={topRef}>
      <WaPageHeader
        title={initial ? "Edit template" : `New ${info.label.toLowerCase()} template`}
        description={info.summary + ". Fill in the sections below and watch the preview on the right."}
        actions={
          <Link href={LIST_PATH} className="btn-secondary">
            <ArrowLeft className="size-3.5" aria-hidden /> All templates
          </Link>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold", accent.chip)}>
          <TypeIcon icon={info.icon} className="size-3.5" /> {info.label}
        </span>
        {!initial ? (
          <button type="button" onClick={() => setStage("pick")} className="text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
            Change type
          </button>
        ) : null}
      </div>

      {!connection?.usable ? (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/5 p-4">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden />
          <div className="text-[13.5px]">
            <p className="font-semibold text-red-700 dark:text-red-400">WhatsApp isn&apos;t ready</p>
            <p className="text-muted-foreground">{connection?.problem ?? "Connect WhatsApp under Integrations before you can save or submit templates. You can still explore the builder."}</p>
          </div>
        </div>
      ) : null}
      {serverError ? (
        <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/5 p-3.5 text-[13.5px] text-red-700 dark:text-red-400">{serverError}</div>
      ) : null}
      {uploadError ? (
        <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/5 p-3.5 text-[13.5px] text-red-700 dark:text-red-400">{uploadError}</div>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_330px]">
        <div className="space-y-4 pb-4">
          {/* ───────── Template details ───────── */}
          <Section num={nextNum()} title="Template details" hint="Name it, pick the category and the language the message is written in.">
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                name="name"
                label="Template name"
                right={<span className="text-[11.5px] tabular-nums text-muted-foreground">{form.name.length}/{TEMPLATE_LIMITS.name}</span>}
                error={visibleErrors.name}
                hint="Lowercase letters, numbers and underscores. Customers never see this."
              >
                <div className="relative">
                  <Input
                    className="dashboard-input pr-24"
                    value={form.name}
                    disabled={locked}
                    placeholder="summer_sale_2026"
                    onChange={(e) => set({ name: suggestTemplateName(e.target.value) })}
                    aria-invalid={!!visibleErrors.name}
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-medium">
                    {nameState === "checking" ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden /> : null}
                    {nameState === "free" ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600">
                        <Check className="size-3.5" aria-hidden /> Available
                      </span>
                    ) : null}
                    {nameState === "taken" ? <span className="text-red-600">Already used</span> : null}
                  </span>
                </div>
              </Field>

              <Field name="language" label="Language" error={visibleErrors.language} hint="Meta doesn't translate. Write the message in this language.">
                <Select value={form.language} onValueChange={(v) => set({ language: v })} disabled={locked}>
                  <SelectTrigger className="dashboard-input h-10 w-full">
                    <SelectValue placeholder="Choose a language" />
                  </SelectTrigger>
                  <SelectContent className="max-h-[320px]">
                    {TEMPLATE_LANGUAGES.map((l) => (
                      <SelectItem key={l.code} value={l.code}>
                        {l.label} <span className="text-muted-foreground">({l.code})</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <div className="mt-4">
              <Field name="category" label="Category" error={visibleErrors.category}>
                {categories.length > 1 ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {categories.map((c) => {
                      const g = CATEGORY_GUIDE.find((x) => x.value === c)!;
                      const on = form.category === c;
                      return (
                        <button
                          key={c}
                          type="button"
                          disabled={locked}
                          onClick={() => set({ category: c as WaCategory })}
                          className={cn(
                            "rounded-xl border p-3 text-left transition-colors disabled:opacity-60",
                            on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]",
                          )}
                        >
                          <span className="flex items-center justify-between">
                            <span className="text-[14px] font-semibold">{g.label}</span>
                            <span className="text-[11px] font-semibold text-muted-foreground">{g.cost}</span>
                          </span>
                          <span className="block text-[12.5px] text-muted-foreground">{g.tagline}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-hover)]/50 px-3.5 py-2.5 text-[13.5px]">
                    <b>{CATEGORY_GUIDE.find((x) => x.value === categories[0])?.label}</b>
                    <span className="text-muted-foreground"> · fixed for this template type</span>
                  </div>
                )}
              </Field>
            </div>

            {connections.length > 1 ? (
              <div className="mt-4">
                <Field label="WhatsApp number" hint="Which of your numbers will send this template.">
                  <Select value={connectionId} onValueChange={setConnectionId} disabled={locked}>
                    <SelectTrigger className="dashboard-input h-10 w-full max-w-[420px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {connections.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            ) : null}
          </Section>

          {/* ───────── Authentication: fixed body ───────── */}
          {type === "auth" ? (
            <Section num={nextNum()} title="Message" hint="Meta writes this message so every business's codes look the same. You only choose the button and how long the code lasts.">
              <div className="rounded-xl bg-[var(--bg-hover)]/60 p-4 text-[14px] leading-relaxed">
                <p>
                  <b>123456</b> is your verification code.{form.auth.securityNote ? " For your security, do not share this code." : ""}
                </p>
                <p className="mt-1 text-[13px] italic text-muted-foreground">This code expires in {form.auth.expiryMinutes || "…"} minutes.</p>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field name="auth.buttonText" label="Button label" error={visibleErrors["auth.buttonText"]} hint={`${form.auth.buttonText.length}/${TEMPLATE_LIMITS.buttonText}`}>
                  <Input className="dashboard-input" value={form.auth.buttonText} onChange={(e) => set({ auth: { ...form.auth, buttonText: e.target.value } })} />
                </Field>
                <Field name="auth.expiryMinutes" label="Code lasts (minutes)" error={visibleErrors["auth.expiryMinutes"]} hint={`Between ${TEMPLATE_LIMITS.otpMinMinutes} and ${TEMPLATE_LIMITS.otpMaxMinutes} minutes.`}>
                  <Input
                    className="dashboard-input"
                    type="number"
                    min={TEMPLATE_LIMITS.otpMinMinutes}
                    max={TEMPLATE_LIMITS.otpMaxMinutes}
                    value={form.auth.expiryMinutes}
                    onChange={(e) => set({ auth: { ...form.auth, expiryMinutes: Number(e.target.value) } })}
                  />
                </Field>
              </div>
              <label className="mt-4 flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-[var(--border)] px-3.5 py-3">
                <span>
                  <span className="block text-[13.5px] font-semibold">Add the security line</span>
                  <span className="block text-[12.5px] text-muted-foreground">&ldquo;For your security, do not share this code.&rdquo;</span>
                </span>
                <Switch checked={form.auth.securityNote} onCheckedChange={(v) => set({ auth: { ...form.auth, securityNote: v } })} />
              </label>
            </Section>
          ) : null}

          {/* ───────── Header ───────── */}
          {headerOptions.length > 1 || type === "mpm" ? (
            <Section
              num={nextNum()}
              title="Header"
              hint={type === "lto" ? "A picture or video above the offer." : type === "mpm" ? "A short title shown above the message, e.g. Today's menu. Meta requires it for multi-product templates." : "Optional. A title, picture, video, document or location above the message."}
              right={<span className="text-[12px] text-muted-foreground">{type === "mpm" ? "required" : "optional"}</span>}
            >
              {headerOptions.length > 1 ? (
                <HeaderTypeChips
                  value={form.header.type}
                  options={headerOptions}
                  onChange={(t) => setHeader({ type: t, text: "", textSample: "", mediaHandle: "", mediaFileName: "", mediaPreview: "" })}
                />
              ) : null}
              <div className={headerOptions.length > 1 ? "mt-4 space-y-3" : "space-y-3"}>
                {form.header.type === "text" ? (
                  <>
                    <Field name="header.text" error={visibleErrors["header.text"]} hint={`${form.header.text.length}/${TEMPLATE_LIMITS.headerText}. One variable ({{1}}) allowed.`}>
                      <Input
                        className="dashboard-input"
                        value={form.header.text}
                        placeholder="Big news, {{1}}!"
                        onChange={(e) => setHeader({ text: e.target.value })}
                        dir={isRtlText(form.header.text) ? "rtl" : "ltr"}
                      />
                    </Field>
                    {/\{\{1\}\}/.test(form.header.text) ? (
                      <Field name="header.sample" error={visibleErrors["header.sample"]}>
                        <Input className="dashboard-input max-w-[320px]" value={form.header.textSample} placeholder="Example for {{1}}, e.g. Sara" onChange={(e) => setHeader({ textSample: e.target.value })} />
                      </Field>
                    ) : null}
                  </>
                ) : null}
                {form.header.type === "image" || form.header.type === "video" || form.header.type === "document" ? (
                  <Field name="header.media" error={visibleErrors["header.media"]}>
                    <MediaUpload
                      kind={form.header.type}
                      fileName={form.header.mediaFileName}
                      preview={form.header.mediaPreview}
                      connectionId={connectionId}
                      disabled={!connection?.usable}
                      onError={setUploadError}
                      onUploaded={(r) => {
                        setUploadError(null);
                        setHeader({ mediaHandle: r.handle, mediaFileName: r.fileName, mediaPreview: r.preview });
                      }}
                    />
                  </Field>
                ) : null}
                {form.header.type === "location" ? <Note>The place (map pin, name and address) is chosen each time you send a campaign, so one template can announce any location.</Note> : null}
              </div>
            </Section>
          ) : null}

          {/* ───────── Message ───────── */}
          {type !== "auth" ? (
            <Section
              num={nextNum()}
              title={type === "carousel" ? "Message above the cards" : "Message"}
              hint={type === "call_permission" ? "Ask why you'd like to call. Optional." : `Up to ${bodyMax} characters. Arabic and other right-to-left text is supported.`}
            >
              <Field name="body" error={visibleErrors.body}>
                <RichTextBox
                  value={form.body}
                  max={bodyMax}
                  rows={6}
                  invalid={!!visibleErrors.body}
                  placeholder={
                    type === "call_permission"
                      ? "Hi {{1}}, can we give you a quick call about your booking?"
                      : type === "order_status"
                        ? "Hi {{1}}, here is an update on your order {{2}}. Thank you for shopping with us."
                        : type === "order_details" || type === "payment_request"
                          ? "Hi {{1}}, your order {{2}} is ready. Tap below to review and pay."
                          : "Hi {{1}}, enjoy *{{2}} off* your next order this week."
                  }
                  onChange={setBody}
                />
              </Field>
              {rtl ? <p className="mt-1 text-[12px] text-muted-foreground">Right-to-left text detected: the preview is flipped to match.</p> : null}
              {bodyVars > 0 ? (
                <div className="mt-4 space-y-2.5" data-field="bodySamples">
                  <div>
                    <p className="text-[13px] font-semibold">Examples for your variables</p>
                    <p className="text-[12.5px] text-muted-foreground">Meta needs a real-looking example for each blank. Customers see their own details when you send.</p>
                  </div>
                  {Array.from({ length: bodyVars }, (_, i) => (
                    <Field key={i} name={`bodySamples.${i + 1}`} error={visibleErrors[`bodySamples.${i + 1}`]}>
                      <div className="flex items-center gap-3">
                        <span className="w-12 shrink-0 rounded-md bg-[var(--bg-hover)] px-2 py-1 text-center font-mono text-[12.5px]">{`{{${i + 1}}}`}</span>
                        <Input
                          className="dashboard-input"
                          value={form.bodySamples[i] ?? ""}
                          placeholder={i === 0 ? "e.g. Sara" : i === 1 ? "e.g. 20%" : "e.g. SAVE20"}
                          onChange={(e) => {
                            const next = [...form.bodySamples];
                            next[i] = e.target.value;
                            set({ bodySamples: next });
                          }}
                        />
                      </div>
                    </Field>
                  ))}
                </div>
              ) : null}
              {warnings.length > 0 ? (
                <div className="mt-4 space-y-1.5">
                  {warnings.slice(0, 3).map((w) => (
                    <Note key={w} tone="warn">
                      {w}
                    </Note>
                  ))}
                </div>
              ) : null}
            </Section>
          ) : null}

          {/* ───────── Limited time offer ───────── */}
          {type === "lto" ? (
            <Section num={nextNum()} title="Offer details" hint="The headline in the highlighted offer strip, and whether it counts down.">
              <Field name="lto.text" label="Offer headline" error={visibleErrors["lto.text"]} hint={`${form.lto.text.length}/${TEMPLATE_LIMITS.ltoText}. For example “Expiring offer!” or “Buy 2 get 1 free”.`}>
                <Input className="dashboard-input max-w-[360px]" value={form.lto.text} maxLength={TEMPLATE_LIMITS.ltoText + 8} onChange={(e) => set({ lto: { ...form.lto, text: e.target.value } })} />
              </Field>
              <label className="mt-4 flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-[var(--border)] px-3.5 py-3">
                <span>
                  <span className="block text-[13.5px] font-semibold">Show an expiry countdown</span>
                  <span className="block text-[12.5px] text-muted-foreground">The end date and time are set when you send each campaign, not here. The timer turns red in the last hour.</span>
                </span>
                <Switch checked={form.lto.hasExpiration} onCheckedChange={(v) => set({ lto: { ...form.lto, hasExpiration: v } })} />
              </label>
              <div className="mt-3">
                <Note>Offer templates are Marketing only, have no footer, and show as a normal message on WhatsApp Web and Desktop.</Note>
              </div>
            </Section>
          ) : null}

          {/* ───────── Flows ───────── */}
          {type === "flows" ? (
            <Section num={nextNum()} title="Flow setup" hint="The form that opens inside WhatsApp when the customer taps the button.">
              <ol className="mb-4 list-decimal space-y-1 rounded-xl bg-[var(--bg-hover)] p-3.5 pl-8 text-[13px] text-muted-foreground">
                <li>
                  Build and publish your questions under <b className="text-foreground">Forms</b>, or use a form you made in Meta&apos;s WhatsApp Manager.
                </li>
                <li>Pick the form below. Tap the button in the preview to see a sample.</li>
                <li>Send this template in a campaign. What customers fill in appears in that campaign&apos;s report.</li>
              </ol>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field name="flow.flowId" label="Form" error={visibleErrors["flow.flowId"]} hint={flowManual ? "Digits only, from Meta's Flow builder." : "Pick one of your published forms."}>
                  {!flowManual && flowChoices && flowChoices.length > 0 ? (
                    <Select
                      value={flowChoices.some((f) => f.metaId === form.flow.flowId) ? form.flow.flowId : undefined}
                      onValueChange={(v) => {
                        const pick = flowChoices.find((f) => f.metaId === v);
                        set({ flow: { ...form.flow, flowId: v, screen: pick?.mine ? "FORM" : "" } });
                      }}
                    >
                      <SelectTrigger className="dashboard-input h-10"><SelectValue placeholder="Choose a form…" /></SelectTrigger>
                      <SelectContent>
                        {flowChoices.map((f) => (
                          <SelectItem key={f.metaId} value={f.metaId}>{f.name}{f.mine ? "" : " (made in Meta)"}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input className="dashboard-input" inputMode="numeric" value={form.flow.flowId} placeholder="1234567890123456" onChange={(e) => set({ flow: { ...form.flow, flowId: e.target.value.replace(/\D/g, "") } })} />
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
                    {flowChoices && flowChoices.length > 0 ? (
                      <button type="button" className="font-medium text-[var(--accent)] hover:underline" onClick={() => setFlowManual((m) => !m)}>
                        {flowManual ? "Choose from my forms" : "Enter a Flow ID instead"}
                      </button>
                    ) : null}
                    <Link href="/dashboard/marketing/whatsapp/flows/builder" className="font-medium text-[var(--accent)] hover:underline">Build a new form</Link>
                    <Link href="/dashboard/marketing/whatsapp/flows" className="font-medium text-[var(--accent)] hover:underline">My forms</Link>
                  </div>
                  {flowChoices && flowChoices.length === 0 ? <p className="mt-1.5 text-[12.5px] text-muted-foreground">{flowNote ?? "You have no published forms yet."} Build and publish a form, or enter the ID of one made in Meta.</p> : null}
                </Field>
                <Field name="flow.buttonText" label="Button label" error={visibleErrors["flow.buttonText"]} hint={`${form.flow.buttonText.length}/${TEMPLATE_LIMITS.buttonText}`}>
                  <Input className="dashboard-input" value={form.flow.buttonText} onChange={(e) => set({ flow: { ...form.flow, buttonText: e.target.value } })} />
                </Field>
              </div>
              <div className="mt-4 max-w-[420px]">
                <Field label="First screen (optional)" hint="The ID of the screen the form should open on. Leave empty to use the Flow's own first screen.">
                  <Input className="dashboard-input" value={form.flow.screen} placeholder="WELCOME_SCREEN" onChange={(e) => set({ flow: { ...form.flow, screen: e.target.value } })} />
                </Field>
              </div>
            </Section>
          ) : null}

          {/* ───────── Carousel cards ───────── */}
          {type === "carousel" ? (
            <Section
              num={nextNum()}
              title="Cards"
              hint="2 to 10 swipeable cards. Every card needs a picture or video; text and buttons are optional but must match across cards."
              right={<span className="rounded-full bg-[var(--bg-hover)] px-2.5 py-1 text-[12px] font-semibold tabular-nums">{form.carousel.cards.length}/{TEMPLATE_LIMITS.carouselMaxCards}</span>}
            >
              <div className="space-y-3" data-field="cards">
                {visibleErrors.cards ? <p className="text-[12.5px] font-medium text-red-600">{visibleErrors.cards}</p> : null}
                {form.carousel.cards.map((card, i) => (
                  <CarouselCardEditor
                    key={i}
                    index={i}
                    card={card}
                    count={form.carousel.cards.length}
                    linkBase={linkBase}
                    connectionId={connectionId}
                    usable={!!connection?.usable}
                    errors={visibleErrors}
                    onError={setUploadError}
                    onChange={(patch) => {
                      const cards = form.carousel.cards.map((c, j) => (j === i ? { ...c, ...patch } : c));
                      // keep every card's button structure identical (Meta's rule)
                      if (patch.buttons) {
                        const src = patch.buttons;
                        for (let j = 0; j < cards.length; j++) {
                          if (j === i) continue;
                          cards[j] = { ...cards[j], buttons: src.map((b, k) => (cards[j].buttons[k]?.type === b.type ? cards[j].buttons[k] : { ...b, text: b.type === "url" ? b.text : "", url: b.type === "url" ? b.url : undefined, urlSample: undefined, phone: undefined })) };
                        }
                      }
                      if (patch.headerType) for (let j = 0; j < cards.length; j++) cards[j] = { ...cards[j], headerType: patch.headerType };
                      set({ carousel: { cards } });
                    }}
                    onRemove={() => set({ carousel: { cards: form.carousel.cards.filter((_, j) => j !== i) } })}
                  />
                ))}
                {form.carousel.cards.length < TEMPLATE_LIMITS.carouselMaxCards ? (
                  <button
                    type="button"
                    onClick={() => {
                      const first = form.carousel.cards[0];
                      const card: WaCarouselCard = { ...emptyCarouselCard(), headerType: first?.headerType ?? "image", buttons: (first?.buttons ?? []).map((b) => ({ ...b, text: b.type === "url" ? b.text : b.text })) };
                      set({ carousel: { cards: [...form.carousel.cards, card] } });
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] py-3 text-[13.5px] font-medium hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    <Plus className="size-4" aria-hidden /> Add another card
                  </button>
                ) : null}
                {warnings.map((w) => (
                  <Note key={w}>{w}</Note>
                ))}
              </div>
            </Section>
          ) : null}

          {/* ───────── Footer ───────── */}
          {hasFooter ? (
            <Section num={nextNum()} title="Footer" hint="A small grey line at the bottom of the message. Optional, no variables." right={<span className="text-[12px] text-muted-foreground">optional</span>}>
              <Field name="footer" error={visibleErrors.footer} hint={`${form.footer.length}/${TEMPLATE_LIMITS.footer}. The opt-out line is recommended for marketing messages.`}>
                <Input className="dashboard-input" value={form.footer} placeholder={OPT_OUT_LINE} onChange={(e) => set({ footer: e.target.value })} dir={isRtlText(form.footer) ? "rtl" : "ltr"} />
              </Field>
              {form.footer !== OPT_OUT_LINE ? (
                <button type="button" onClick={() => set({ footer: OPT_OUT_LINE })} className="mt-2 text-[12.5px] font-medium text-[var(--accent)] hover:underline">
                  Use &ldquo;{OPT_OUT_LINE}&rdquo;
                </button>
              ) : null}
            </Section>
          ) : null}

          {/* ───────── Buttons ───────── */}
          {hasCustomButtons ? (
            <Section num={nextNum()} title="Buttons" hint="Optional. Give customers a quick way to respond." right={<span className="text-[12px] text-muted-foreground">optional</span>}>
              <ButtonEditor
                buttons={form.buttons}
                onChange={(buttons: WaFormButton[]) => set({ buttons })}
                allowed={type === "lto" ? ["url", "copy_code"] : ["url", "phone", "copy_code", "quick_reply"]}
                linkBase={linkBase}
                errors={visibleErrors}
                prefix="buttons"
              />
              {warnings
                .filter((w) => /button/i.test(w))
                .map((w) => (
                  <div key={w} className="mt-3">
                    <Note tone="warn">{w}</Note>
                  </div>
                ))}
            </Section>
          ) : null}

          {type === "payment_request" ? (
            <Section num={nextNum()} title="Payment button" hint="What the customer taps to pay. The real code or link is supplied for each message when you send.">
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Payment method">
                {([["pix_dynamic_code", "Pix code"], ["boleto", "Boleto"], ["payment_link", "Payment link"]] as const).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={form.payment.method === m}
                    onClick={() => set({ payment: { ...form.payment, method: m } })}
                    className={cn("rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors", form.payment.method === m ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]")}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mt-4">
                <Field
                  name="payment.sample"
                  label={form.payment.method === "payment_link" ? "Example payment link" : form.payment.method === "boleto" ? "Example Boleto line" : "Example Pix code"}
                  error={visibleErrors["payment.sample"]}
                  hint="Only an example for Meta's review."
                >
                  <Input
                    className="dashboard-input"
                    value={form.payment.sample}
                    placeholder={form.payment.method === "payment_link" ? "https://pay.yourshop.com/invoice/1042" : form.payment.method === "boleto" ? "03399026944140000002628346101018898510000008848" : "00020101021226700014br.gov.bcb.pix..."}
                    onChange={(e) => set({ payment: { ...form.payment, sample: e.target.value } })}
                  />
                </Field>
              </div>
            </Section>
          ) : null}

          {type === "catalog" || type === "mpm" || type === "call_permission" || type === "order_details" || type === "checkout" || type === "order_status" ? (
            <Section num={nextNum()} title={type === "order_status" ? "Order status" : "Button"} hint={type === "order_status" ? "The status is filled in for each order when you send." : "WhatsApp draws this button itself, so its text and colour are fixed."}>
              <div className="flex items-start gap-3 rounded-xl bg-[var(--bg-hover)]/60 p-4 text-[13.5px]">
                <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <p>
                  {type === "catalog" ? "“View catalog” opens your product catalog. Tap the button in the preview to see a sample. You need a product catalog uploaded to Meta (Commerce Manager) and connected to your WhatsApp number." : null}
                  {type === "mpm" ? "“View items” opens up to 30 products from your catalog in sections. Tap the button in the preview to see a sample. You pick the products each time you send, and a catalog must be connected to your WhatsApp number in Meta." : null}
                  {type === "call_permission" ? "WhatsApp shows the permission sheet (always, just now, or not now) when the customer taps the button." : null}
                  {type === "order_details" ? "“Review and Pay” opens the invoice. Items, totals and payment options are supplied for each order when you send." : null}
                  {type === "checkout" ? "“Buy now” opens checkout for one product. The product, price and payment details are supplied when you send." : null}
                  {type === "order_status" ? "Order status messages have no button. Meta fills in processing, shipped, completed or cancelled for each order you send." : null}
                </p>
              </div>
            </Section>
          ) : null}
        </div>

        {/* ───────── Live preview ───────── */}
        <aside className="lg:sticky lg:top-2">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Live preview</span>
              <span className="text-[11px] text-muted-foreground">Updates as you type</span>
            </div>
            <div className="flex justify-center">
              <TemplatePreview form={form} businessName={businessName} />
            </div>
            <p className="mt-3 text-center text-[12px] text-muted-foreground">Meta reviews every template before you can send it.</p>
          </div>
        </aside>
      </div>

      {/* ───────── Action bar ───────── */}
      <div className="sticky bottom-0 z-30 -mx-2 -mb-2 mt-4 border-t border-[var(--border)] bg-background/90 backdrop-blur md:-mx-3 md:-mb-3">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-3 px-4 py-3">
          <button type="button" onClick={scrollToFirstError} disabled={errorCount === 0} className="mr-auto flex items-center gap-2 text-[13px]">
            {errorCount === 0 ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600">
                <Check className="size-4" aria-hidden /> Ready to submit
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                <AlertTriangle className="size-4" aria-hidden /> {errorCount} thing{errorCount === 1 ? "" : "s"} to fix
                {attempted ? <span className="text-muted-foreground underline">show me</span> : null}
              </span>
            )}
          </button>
          {!initial?.onMeta ? (
            <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void save(false)}>
              {busy === "draft" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Save className="size-3.5" aria-hidden />} Save as draft
            </button>
          ) : null}
          <button type="button" className="btn-accent" disabled={busy !== null} onClick={() => void save(true)}>
            {busy === "submit" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Send className="size-3.5" aria-hidden />}
            {initial?.onMeta ? "Send changes to Meta" : "Submit for approval"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── carousel card ───────────────────────────── */

function CarouselCardEditor({
  index,
  card,
  count,
  linkBase,
  connectionId,
  usable,
  errors,
  onChange,
  onRemove,
  onError,
}: {
  index: number;
  card: WaCarouselCard;
  count: number;
  linkBase: string;
  connectionId: string;
  usable: boolean;
  errors: Record<string, string | undefined>;
  onChange: (patch: Partial<WaCarouselCard>) => void;
  onRemove: () => void;
  onError: (m: string | null) => void;
}) {
  const key = `cards.${index}`;
  const vars = variableCount(card.body);
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-body)]/40 p-3.5" data-field={key}>
      <div className="mb-3 flex items-center gap-2">
        <span className="flex size-6 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[12px] font-bold text-[var(--accent)]">{index + 1}</span>
        <span className="text-[13.5px] font-semibold">Card {index + 1}</span>
        {index === 0 ? (
          <div className="ml-2 inline-flex rounded-lg border border-[var(--border)] p-0.5 text-[12px]">
            {(["image", "video"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => onChange({ headerType: k, mediaHandle: "", mediaFileName: "", mediaPreview: "" })}
                className={cn("rounded-md px-2.5 py-1 font-medium capitalize", card.headerType === k ? "bg-[var(--accent)] text-[var(--accent-fg)]" : "text-muted-foreground")}
              >
                {k}
              </button>
            ))}
          </div>
        ) : null}
        {count > 2 ? (
          <button type="button" onClick={onRemove} className="ml-auto inline-flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-red-600">
            <Trash2 className="size-3.5" aria-hidden /> Remove
          </button>
        ) : null}
      </div>
      <div className="space-y-3">
        <Field name={`${key}.media`} error={errors[`${key}.media`] ?? errors[`${key}.header`]}>
          <MediaUpload
            kind={card.headerType}
            fileName={card.mediaFileName}
            preview={card.mediaPreview}
            connectionId={connectionId}
            disabled={!usable}
            compact
            onError={onError}
            onUploaded={(r) => {
              onError(null);
              onChange({ mediaHandle: r.handle, mediaFileName: r.fileName, mediaPreview: r.preview });
            }}
          />
        </Field>
        <Field
          name={`${key}.body`}
          label="Card text (optional)"
          error={errors[`${key}.body`]}
          hint={`${card.body.length}/${TEMPLATE_LIMITS.carouselCardBody}. If one card has text, every card needs text.`}
        >
          <Input
            className="dashboard-input"
            value={card.body}
            placeholder="Rose sandalwood cream"
            onChange={(e) => onChange({ body: e.target.value, bodySamples: syncBodySamples(e.target.value, card.bodySamples) })}
          />
        </Field>
        {vars > 0
          ? Array.from({ length: vars }, (_, v) => (
              <Field key={v} name={`${key}.bodySamples.${v + 1}`} error={errors[`${key}.bodySamples.${v + 1}`]}>
                <Input
                  className="dashboard-input max-w-[320px]"
                  value={card.bodySamples[v] ?? ""}
                  placeholder={`Example for {{${v + 1}}}`}
                  onChange={(e) => {
                    const next = [...card.bodySamples];
                    next[v] = e.target.value;
                    onChange({ bodySamples: next });
                  }}
                />
              </Field>
            ))
          : null}
        <div>
          <p className="mb-1.5 text-[13px] font-semibold">Buttons (up to {TEMPLATE_LIMITS.carouselCardButtons})</p>
          <ButtonEditor
            buttons={card.buttons}
            onChange={(buttons) => onChange({ buttons })}
            allowed={["quick_reply", "url", "phone"]}
            maxTotal={TEMPLATE_LIMITS.carouselCardButtons}
            limits={{ quick_reply: TEMPLATE_LIMITS.carouselCardButtons, url: TEMPLATE_LIMITS.carouselCardButtons, phone: 1 }}
            linkBase={linkBase}
            errors={errors}
            prefix={`${key}.buttons`}
            compact
            allowTracking={false}
          />
        </div>
      </div>
    </div>
  );
}

"use client";

import { Bell, Building2, Globe, ImageUp, Mail, MapPin, Megaphone, Phone, RefreshCw, ShoppingBag } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { saveAlertSettingsAction, sendTestAlertAction, type AlertSettingsView } from "@/lib/whatsapp-campaigns/alert-actions";
import {
  getWaSettingsAction,
  saveWaCommerceAction,
  saveWaProfileAction,
  setWaCallingAction,
  type WaSettings,
} from "@/lib/whatsapp-campaigns/settings-actions";
import { checkProfileInput, LOGO_MAX_BYTES, PROFILE_CATEGORIES, PROFILE_LIMITS } from "@/lib/whatsapp-campaigns/profile-config";
import { cn } from "@/lib/utils";

import { WaPageHeader } from "./page-header";
import { UnsubscribeCard, type UnsubscribeSettings } from "./unsubscribe-card";

type Connection = { id: string; label: string; usable: boolean; problem: string | null };

function SectionHead({ icon: Icon, title, text }: { icon: typeof Building2; title: string; text: string }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[12px] border-[1.5px] border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0">
        <h2 className="font-display text-[16px] font-bold leading-tight">{title}</h2>
        <p className="text-[13px] text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

function Counter({ value, max }: { value: string; max: number }) {
  return <span className={cn("text-[11.5px] tabular-nums", value.length > max ? "text-destructive" : "text-muted-foreground")}>{value.length}/{max}</span>;
}

function Problem({ text }: { text: string }) {
  return (
    <Alert variant="destructive" className="mb-3">
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

export function WaSettingsView({
  connections,
  initial,
  alerts,
  unsubscribe,
}: {
  connections: Connection[];
  alerts: AlertSettingsView;
  unsubscribe: UnsubscribeSettings;
  /** What the server already asked Meta for, so the page opens filled in. */
  initial: { settings: WaSettings } | { error: string } | null;
}) {
  const usable = connections.filter((c) => c.usable);
  const [connectionId, setConnectionId] = useState<string>(usable[0]?.id ?? "");
  const [settings, setSettings] = useState<WaSettings | null>(initial && "settings" in initial ? initial.settings : null);
  const [loadError, setLoadError] = useState<string | null>(initial && "error" in initial ? initial.error : null);
  const [loading, startLoad] = useTransition();

  const load = (id: string) =>
    startLoad(async () => {
      setLoadError(null);
      const r = await getWaSettingsAction(id || null);
      if ("error" in r) {
        setSettings(null);
        setLoadError(r.error);
      } else setSettings(r.settings);
    });

  if (usable.length === 0) {
    return (
      <>
        <WaPageHeader title="Settings" description="Your WhatsApp business profile and channel switches." />
        <div className="wa-card border border-dashed border-border px-6 py-10 text-center">
          <h2 className="font-display text-lg font-bold">Connect a WhatsApp number first</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{connections[0]?.problem ?? "WhatsApp isn't connected for this business yet. Connect it under Integrations."}</p>
        </div>
        <div className="mt-4"><UnsubscribeCard initial={unsubscribe} /></div>
      </>
    );
  }

  return (
    <>
      <WaPageHeader
        title="Settings"
        description="What customers see on your WhatsApp profile, and the channel switches Meta lets us change for you."
        actions={
          <button type="button" className="btn-secondary" disabled={loading} onClick={() => load(connectionId)}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden /> Refresh from Meta
          </button>
        }
      />

      {usable.length > 1 ? (
        <div className="mb-4 flex items-center gap-2">
          <label className="text-[13px] font-medium" htmlFor="wa-number">WhatsApp number</label>
          <select id="wa-number" className="dashboard-input h-9 rounded-md border px-2 text-sm" value={connectionId}
            onChange={(e) => { setConnectionId(e.target.value); setSettings(null); load(e.target.value); }}>
            {usable.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </div>
      ) : null}

      {loadError ? <Problem text={loadError} /> : null}
      {!settings && !loadError ? <p className="wa-card border border-border px-6 py-10 text-center text-sm text-muted-foreground">Asking Meta for your current settings…</p> : null}

      {settings ? (
        <div className="grid gap-4">
          <ProfileCard key={`p-${connectionId}-${settings.profile?.about}`} connectionId={connectionId} settings={settings} onSaved={() => load(connectionId)} />
          <CommerceCard key={`c-${connectionId}`} connectionId={connectionId} settings={settings} />
          <CallingCard key={`k-${connectionId}`} connectionId={connectionId} settings={settings} />
          <MmLiteCard settings={settings} onCheck={() => load(connectionId)} checking={loading} />
          <AlertsCard initial={alerts} />
        </div>
      ) : null}

      <div className="mt-4"><UnsubscribeCard initial={unsubscribe} /></div>
    </>
  );
}

/* ───────────────────────────── profile ───────────────────────────── */

function ProfileCard({ connectionId, settings, onSaved }: { connectionId: string; settings: WaSettings; onSaved: () => void }) {
  const p = settings.profile;
  const [about, setAbout] = useState(p?.about ?? "");
  const [description, setDescription] = useState(p?.description ?? "");
  const [address, setAddress] = useState(p?.address ?? "");
  const [email, setEmail] = useState(p?.email ?? "");
  const [site1, setSite1] = useState(p?.websites?.[0] ?? "");
  const [site2, setSite2] = useState(p?.websites?.[1] ?? "");
  const [vertical, setVertical] = useState(p?.vertical ?? "UNDEFINED");
  const [logo, setLogo] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  if (!p) {
    return (
      <section className="wa-card border border-border p-5">
        <SectionHead icon={Building2} title="Business profile" text="Logo, category, About and contact details shown on your WhatsApp profile." />
        <Problem text={settings.profileError ?? "Couldn't read your profile from Meta."} />
      </section>
    );
  }

  const input = { about, description, address, email, vertical, websites: [site1, site2] };
  const dirty = logo !== null || about !== p.about || description !== p.description || address !== p.address || email !== p.email ||
    vertical !== p.vertical || site1 !== (p.websites[0] ?? "") || site2 !== (p.websites[1] ?? "");

  const save = () => {
    const c = checkProfileInput(input);
    if (!c.ok) { setError(c.errors[0]); return; }
    setError(null);
    const fd = new FormData();
    fd.set("connectionId", connectionId);
    fd.set("about", about); fd.set("description", description); fd.set("address", address); fd.set("email", email);
    fd.set("vertical", vertical); fd.set("website1", site1); fd.set("website2", site2);
    if (logo) fd.set("logo", logo);
    start(async () => {
      const r = await saveWaProfileAction(fd);
      if ("error" in r) { setError(r.error); toast.error(r.error); return; }
      toast.success(r.pictureChanged ? "Profile and logo updated. The new logo can take a few minutes to appear." : "Profile updated.");
      setLogo(null); setLogoPreview(null);
      onSaved();
    });
  };

  const category = PROFILE_CATEGORIES.find((c) => c.value === vertical)?.label ?? "";
  const shownLogo = logoPreview ?? p.pictureUrl;

  return (
    <section className="wa-card border border-border p-5">
      <SectionHead icon={Building2} title="Business profile" text="Logo, category, About and contact details shown on your WhatsApp profile." />
      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-[var(--accent-soft)] text-lg font-bold text-[var(--accent)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {shownLogo ? <img src={shownLogo} alt="" className="size-full object-cover" /> : "WA"}
            </div>
            <div>
              <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()}><ImageUp className="size-3.5" aria-hidden /> {shownLogo ? "Change logo" : "Upload logo"}</button>
              <p className="mt-1 text-[12px] text-muted-foreground">JPEG or PNG, square, at least 192×192, up to {LOGO_MAX_BYTES / 1024 / 1024} MB.</p>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setLogo(f);
                setLogoPreview(f ? URL.createObjectURL(f) : null);
              }} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="wa-cat" className="mb-1 block text-[13px] font-medium">Business category</label>
              <select id="wa-cat" className="dashboard-input h-10 w-full rounded-md border px-2 text-sm" value={vertical} onChange={(e) => setVertical(e.target.value)}>
                {PROFILE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between"><label htmlFor="wa-about" className="text-[13px] font-medium">About</label><Counter value={about} max={PROFILE_LIMITS.about} /></div>
              <Textarea id="wa-about" className="dashboard-input min-h-[40px]" rows={2} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="A short line about your business" />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between"><label htmlFor="wa-desc" className="text-[13px] font-medium">Description</label><Counter value={description} max={PROFILE_LIMITS.description} /></div>
            <Textarea id="wa-desc" className="dashboard-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe your business" />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between"><label htmlFor="wa-addr" className="text-[13px] font-medium">Address</label><Counter value={address} max={PROFILE_LIMITS.address} /></div>
            <Textarea id="wa-addr" className="dashboard-input" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Your business address" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="wa-mail" className="mb-1 block text-[13px] font-medium">Email</label>
              <Input id="wa-mail" className="dashboard-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="info@yourbusiness.com" />
            </div>
            <div>
              <label htmlFor="wa-site1" className="mb-1 block text-[13px] font-medium">Website</label>
              <Input id="wa-site1" className="dashboard-input" value={site1} onChange={(e) => setSite1(e.target.value)} placeholder="https://yourbusiness.com" />
            </div>
          </div>
          <div className="sm:w-1/2 sm:pe-2">
            <label htmlFor="wa-site2" className="mb-1 block text-[13px] font-medium">Second website <span className="font-normal text-muted-foreground">(optional)</span></label>
            <Input id="wa-site2" className="dashboard-input" value={site2} onChange={(e) => setSite2(e.target.value)} placeholder="https://shop.yourbusiness.com" />
            <p className="mt-1 text-[12px] text-muted-foreground">https:// is added for you if you leave it out.</p>
          </div>

          {error ? <Problem text={error} /> : null}
          <div className="flex gap-2">
            <button type="button" className="btn-accent" disabled={pending || !dirty} onClick={save}>{pending ? "Saving…" : "Update profile"}</button>
            {dirty ? <button type="button" className="btn-secondary" disabled={pending} onClick={onSaved}>Discard changes</button> : null}
          </div>
        </div>

        {/* what customers see */}
        <aside aria-label="Preview" className="self-start overflow-hidden rounded-2xl border border-border bg-card">
          <div className="h-16 bg-[var(--accent-soft)]" />
          <div className="-mt-8 flex flex-col items-center px-4 pb-4 text-center">
            <div className="flex size-16 items-center justify-center overflow-hidden rounded-full border-4 border-card bg-[var(--accent-soft)] text-lg font-bold text-[var(--accent)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {shownLogo ? <img src={shownLogo} alt="" className="size-full object-cover" /> : "WA"}
            </div>
            <p className="mt-2 text-[12px] text-muted-foreground">Your display name is set in WhatsApp Manager. Meta reviews every change.</p>
            {category && vertical !== "UNDEFINED" ? <span className="mt-2 rounded-full border border-border px-2.5 py-0.5 text-[11.5px]">{category}</span> : null}
            <div className="mt-3 w-full space-y-2 border-t border-border pt-3 text-start text-[12.5px]">
              {about ? <p dir="auto" className="break-words">{about}</p> : <p className="text-muted-foreground">No About text yet.</p>}
              {description ? <p dir="auto" className="break-words text-muted-foreground">{description}</p> : null}
              {address ? <p className="flex gap-1.5"><MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span dir="auto" className="break-words">{address}</span></p> : null}
              {email ? <p className="flex gap-1.5"><Mail className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span className="break-all">{email}</span></p> : null}
              {[site1, site2].filter(Boolean).map((w) => <p key={w} className="flex gap-1.5"><Globe className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span className="break-all">{w}</span></p>)}
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}

/* ───────────────────────────── catalogue and cart ───────────────────────────── */

function CommerceCard({ connectionId, settings }: { connectionId: string; settings: WaSettings }) {
  const c = settings.commerce;
  const [visible, setVisible] = useState(c?.catalogVisible ?? false);
  const [cart, setCart] = useState(c?.cartEnabled ?? false);
  const [pending, start] = useTransition();

  const change = (next: { catalogVisible: boolean; cartEnabled: boolean }) => {
    const before = { catalogVisible: visible, cartEnabled: cart };
    setVisible(next.catalogVisible); setCart(next.cartEnabled);
    start(async () => {
      const r = await saveWaCommerceAction({ connectionId, ...next });
      if ("error" in r) { setVisible(before.catalogVisible); setCart(before.cartEnabled); toast.error(r.error); }
      else toast.success("Saved.");
    });
  };

  return (
    <section className="wa-card border border-border p-5">
      <SectionHead icon={ShoppingBag} title="Catalogue and cart" text="Control how your product catalogue appears to customers in WhatsApp." />
      {!c ? <Problem text={settings.commerceError ?? "Couldn't read your catalogue settings."} /> : (
        <div className="divide-y divide-border">
          <div className="flex items-center justify-between gap-4 py-3">
            <div><p className="text-[14px] font-medium">Show catalogue icon in chat header</p><p className="text-[12.5px] text-muted-foreground">Adds a storefront icon to your chat header and profile so customers can open your catalogue.</p></div>
            <Switch checked={visible} disabled={pending} aria-label="Show catalogue icon" onCheckedChange={(v) => change({ catalogVisible: v, cartEnabled: cart })} />
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <div><p className="text-[14px] font-medium">Show “Add to cart” button</p><p className="text-[12.5px] text-muted-foreground">Lets customers add items to a cart while browsing your catalogue. Carts already sent are not affected.</p></div>
            <Switch checked={cart} disabled={pending} aria-label="Show add to cart" onCheckedChange={(v) => change({ catalogVisible: visible, cartEnabled: v })} />
          </div>
        </div>
      )}
    </section>
  );
}

/* ───────────────────────────── calling ───────────────────────────── */

function CallingCard({ connectionId, settings }: { connectionId: string; settings: WaSettings }) {
  const [on, setOn] = useState(settings.calling === "ENABLED");
  const [pending, start] = useTransition();
  const toggle = (next: boolean) => {
    setOn(next);
    start(async () => {
      const r = await setWaCallingAction({ connectionId, enabled: next });
      if ("error" in r) { setOn(!next); toast.error(r.error); }
      else toast.success(next ? "Calling turned on." : "Calling turned off.");
    });
  };
  return (
    <section className="wa-card border border-border p-5">
      <SectionHead icon={Phone} title="Voice calling" text="Let customers call your business from inside WhatsApp." />
      {settings.calling === null ? <Problem text={settings.callingError ?? "Meta did not report a calling setting for this number."} /> : (
        <div className="flex items-center justify-between gap-4">
          <div><p className="text-[14px] font-medium">{on ? "Calling is on" : "Calling is off"}</p><p className="text-[12.5px] text-muted-foreground">Calls are between WhatsApp users and your business only. Call recording and transcription are not available yet.</p></div>
          <Switch checked={on} disabled={pending} aria-label="Voice calling" onCheckedChange={toggle} />
        </div>
      )}
      <ul className="mt-3 list-disc space-y-0.5 ps-5 text-[12.5px] text-muted-foreground">
        <li>Your Meta business must be verified, and the number must be able to send at least 2,000 business messages a day.</li>
        <li>Outbound calling isn’t available in the USA, Canada, Egypt, Vietnam and Nigeria.</li>
      </ul>
    </section>
  );
}

/* ───────────────────────────── marketing messages (MM Lite) ───────────────────────────── */

function MmLiteCard({ settings, onCheck, checking }: { settings: WaSettings; onCheck: () => void; checking: boolean }) {
  const status = settings.mmLite;
  const label = status ? status.replace(/_/g, " ").toLowerCase() : "unknown";
  return (
    <section className="wa-card border border-border p-5">
      <SectionHead icon={Megaphone} title="Marketing Messages API (MM Lite)" text="Meta's optimised route for marketing templates: same number, better delivery for promotions." />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="rounded-full border border-border px-3 py-1 text-[12.5px] font-medium capitalize">Status: {label}</span>
        <button type="button" className="btn-secondary" disabled={checking} onClick={onCheck}><RefreshCw className={cn("size-3.5", checking && "animate-spin")} aria-hidden /> Check status</button>
      </div>
      {settings.mmLiteError ? <Problem text={settings.mmLiteError} /> : null}
      <p className="mb-1 text-[13px] font-medium">How to switch it on</p>
      <ol className="list-decimal space-y-1 ps-5 text-[12.5px] text-muted-foreground">
        <li>Open WhatsApp Manager in Meta, signed in as an admin of the business that owns this WhatsApp account.</li>
        <li>On the Overview tab, open “Accept terms to get started” for Marketing Messages API and sign the terms.</li>
        <li>Come back here and press Check status. Meta usually updates within a minute or two.</li>
      </ol>
      <p className="mt-2 text-[12px] text-muted-foreground">Meta handles the sign-up. Nothing changes for your customers or your templates.</p>
    </section>
  );
}

/* ───────────────────────────── WhatsApp alerts to the owner ───────────────────────────── */

function AlertsCard({ initial }: { initial: AlertSettingsView }) {
  const [v, setV] = useState<AlertSettingsView>(initial);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof AlertSettingsView>(k: K, val: AlertSettingsView[K]) => setV((p) => ({ ...p, [k]: val }));

  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveAlertSettingsAction(v);
      if ("error" in r) { setError(r.error); toast.error(r.error); } else toast.success("Alert settings saved.");
    });
  const test = () =>
    start(async () => {
      setError(null);
      const saved = await saveAlertSettingsAction(v);
      if ("error" in saved) { setError(saved.error); return; }
      const r = await sendTestAlertAction();
      if ("error" in r) { setError(r.error); toast.error("The test alert wasn't delivered."); }
      else toast.success(r.via === "template" ? "Test alert sent with your template." : "Test alert sent. Check your WhatsApp.");
    });

  return (
    <section className="wa-card border border-border p-5">
      <SectionHead icon={Bell} title="WhatsApp alerts" text="Get a WhatsApp message when something happens in your campaigns." />
      <div className="max-w-xl space-y-4">
        <div>
          <label htmlFor="wa-alert-phone" className="mb-1 block text-[13px] font-medium">Send alerts to this WhatsApp number</label>
          <Input id="wa-alert-phone" className="dashboard-input" value={v.recipientPhone} onChange={(e) => set("recipientPhone", e.target.value)} placeholder="+97455123456" inputMode="tel" />
          <p className="mt-1 text-[12px] text-muted-foreground">Include the country code. Usually the owner&apos;s own number.</p>
        </div>
        <div className="divide-y divide-border rounded-xl border border-border">
          <div className="flex items-center justify-between gap-4 p-3">
            <div><p className="text-[14px] font-medium">Templates</p><p className="text-[12.5px] text-muted-foreground">When Meta approves or rejects a template.</p></div>
            <Switch checked={v.notifyTemplates} aria-label="Template alerts" onCheckedChange={(x) => set("notifyTemplates", x)} />
          </div>
          <div className="flex items-center justify-between gap-4 p-3">
            <div><p className="text-[14px] font-medium">Campaigns</p><p className="text-[12.5px] text-muted-foreground">When a campaign finishes, fails or is paused.</p></div>
            <Switch checked={v.notifyCampaigns} aria-label="Campaign alerts" onCheckedChange={(x) => set("notifyCampaigns", x)} />
          </div>
        </div>
        <div>
          <p className="mb-1 text-[13px] font-medium">When WhatsApp&apos;s 24-hour window is closed</p>
          <p className="mb-2 text-[12.5px] text-muted-foreground">WhatsApp only delivers a plain message if that number wrote to your business in the last 24 hours. To reach it at any time, name an approved template with one variable, <code>{"{{1}}"}</code>, in its body. The alert sentence goes into that variable.</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_120px]">
            <Input className="dashboard-input" value={v.fallbackTemplate} onChange={(e) => set("fallbackTemplate", e.target.value)} placeholder="template_name (optional)" aria-label="Fallback template name" />
            <Input className="dashboard-input" value={v.fallbackLanguage} onChange={(e) => set("fallbackLanguage", e.target.value)} placeholder="en" aria-label="Template language" />
          </div>
        </div>
        {error ? <Problem text={error} /> : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-accent" disabled={pending} onClick={save}>{pending ? "Working…" : "Save alert settings"}</button>
          <button type="button" className="btn-secondary" disabled={pending || !v.recipientPhone.trim()} onClick={test}>Send a test alert</button>
        </div>
      </div>
    </section>
  );
}

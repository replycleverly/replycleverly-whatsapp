"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import { METRIC_INFO } from "@/lib/questionnaires/analytics";
import {
  FORM_LAYOUTS,
  HEADLINE_METRICS,
  QUESTIONNAIRE_LIMITS as L,
  type CollectField,
  type FormLayout,
  type FormLook,
  type HeadlineMetric,
} from "@/lib/questionnaires/definitions";
import { LIBRARY, LIBRARY_CATEGORIES } from "@/lib/questionnaires/library";

import { LIBRARY_DRAG_TYPE, type Draft } from "./types";
import { TYPE_META } from "./type-meta";

const BRAND_SWATCHES = ["#1A35D8", "#0F9D68", "#7B3FE4", "#E5484D", "#E07A1F", "#0B8FA8"];
const FORM_SWATCHES = ["#FFFFFF", "#F1F5F9", "#FFF7ED", "#ECFDF5", "#0F1F3D"];
const BACKGROUND_SWATCHES = ["#F1F5F9", "#E5EBFD", "#FEF3C7", "#DCFCE7", "#111827"];

const LAYOUT_LABELS: Record<FormLayout, string> = {
  clean: "Clean",
  banner: "Banner",
  centered: "Centred",
};

type PanelTab = "rec" | "look" | "settings";

export function BuilderSidePanel({
  draft,
  businessName,
  readOnly,
  onDraft,
  onAddLibrary,
}: {
  draft: Draft;
  businessName: string;
  readOnly: boolean;
  onDraft: (patch: Partial<Draft>) => void;
  onAddLibrary: (id: string) => void;
}) {
  const [tab, setTab] = useState<PanelTab>("rec");
  const tabs: [PanelTab, string][] = [
    ["rec", "Questions"],
    ["look", "Look"],
    ["settings", "Settings"],
  ];

  return (
    <aside className="panel side" aria-label="Question library, look and settings">
      <Tabs value={tab} onValueChange={(value) => setTab(value as PanelTab)}>
        <TabsList className="grid w-full grid-cols-3">
          {tabs.map(([key, label]) => (
            <TabsTrigger key={key} value={key}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {tab === "rec" && (
        <LibraryTab draft={draft} readOnly={readOnly} onAddLibrary={onAddLibrary} />
      )}
      {tab === "look" && (
        <LookTab draft={draft} businessName={businessName} readOnly={readOnly} onDraft={onDraft} />
      )}
      {tab === "settings" && <SettingsTab draft={draft} readOnly={readOnly} onDraft={onDraft} />}
    </aside>
  );
}

/* ── Questions: the recommended library ──────────────────────────────── */

function LibraryTab({
  draft,
  readOnly,
  onAddLibrary,
}: {
  draft: Draft;
  readOnly: boolean;
  onAddLibrary: (id: string) => void;
}) {
  const [category, setCategory] = useState<string>("All");
  const entries = LIBRARY.filter((entry) => category === "All" || entry.category === category);

  return (
    <div>
      <h3>Recommended questions</h3>
      <p className="sub">
        Proven questions for feedback surveys. Drag one onto the form or press +.
      </p>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={2}
        className="mb-3 flex-wrap"
        value={category}
        onValueChange={(value) => value && setCategory(value)}
        aria-label="Question category"
      >
        {["All", ...LIBRARY_CATEGORIES].map((name) => (
          <ToggleGroupItem key={name} value={name}>
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div>
        {entries.map((entry) => {
          const used = draft.questions.filter(
            (q) =>
              q.type === entry.type &&
              q.label.startsWith(entry.label.split("{company}")[0]),
          ).length;
          const company = draft.settings.look.company?.trim() || "your business";
          return (
            <div
              key={entry.id}
              className="rec"
              draggable={!readOnly}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "copy";
                event.dataTransfer.setData(LIBRARY_DRAG_TYPE, entry.id);
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <span className="tag">
                  {entry.category} · {TYPE_META[entry.type].label}
                  {used > 0 ? ` · in form ×${used}` : ""}
                </span>
                <p>{entry.label.replace(/\{company\}/g, company)}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={`Add: ${entry.label}`}
                disabled={readOnly}
                onClick={() => onAddLibrary(entry.id)}
              >
                <Plus />
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Look ────────────────────────────────────────────────────────────── */

function Swatches({
  label,
  value,
  swatches,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  swatches: string[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <div className="sws">
        {swatches.map((color) => (
          <button
            key={color}
            type="button"
            disabled={disabled}
            aria-label={`${label} ${color}`}
            aria-pressed={value.toUpperCase() === color}
            style={{ background: color }}
            onClick={() => onChange(color)}
          />
        ))}
        <label className="cust" title="Pick any colour">
          +
          <input
            type="color"
            value={value}
            disabled={disabled}
            aria-label={`Custom ${label.toLowerCase()}`}
            onChange={(event) => onChange(event.target.value.toUpperCase())}
          />
        </label>
      </div>
    </div>
  );
}

function LookTab({
  draft,
  businessName,
  readOnly,
  onDraft,
}: {
  draft: Draft;
  businessName: string;
  readOnly: boolean;
  onDraft: (patch: Partial<Draft>) => void;
}) {
  const look = draft.settings.look;
  const setLook = (patch: Partial<FormLook>) =>
    onDraft({ settings: { ...draft.settings, look: { ...look, ...patch } } });

  return (
    <div>
      <Swatches label="Brand colour" value={look.accent} swatches={BRAND_SWATCHES} disabled={readOnly} onChange={(accent) => setLook({ accent })} />
      <Swatches label="Form colour" value={look.formColor} swatches={FORM_SWATCHES} disabled={readOnly} onChange={(formColor) => setLook({ formColor })} />
      <Swatches label="Background colour" value={look.backgroundColor} swatches={BACKGROUND_SWATCHES} disabled={readOnly} onChange={(backgroundColor) => setLook({ backgroundColor })} />

      <div className="field">
        <span className="label">Header style</span>
        <ToggleGroup
          type="single"
          variant="outline"
          className="w-full"
          value={look.layout}
          disabled={readOnly}
          onValueChange={(layout) => layout && setLook({ layout: layout as FormLayout })}
          aria-label="Header style"
        >
          {FORM_LAYOUTS.map((layout) => (
            <ToggleGroupItem key={layout} value={layout} className="flex-1">
              {LAYOUT_LABELS[layout]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <p className="hint">
        The company name and title are edited on the form itself
        {businessName ? `. Without a company name it shows “${businessName}”.` : "."}
      </p>
    </div>
  );
}

/* ── Settings ────────────────────────────────────────────────────────── */

function SettingsTab({
  draft,
  readOnly,
  onDraft,
}: {
  draft: Draft;
  readOnly: boolean;
  onDraft: (patch: Partial<Draft>) => void;
}) {
  const { settings } = draft;
  const [newField, setNewField] = useState("");
  const set = (patch: Partial<typeof settings>) => onDraft({ settings: { ...settings, ...patch } });

  const setField = (id: string, patch: Partial<CollectField>) =>
    set({
      collect: settings.collect.map((field) => {
        if (field.id !== id) return field;
        const next = { ...field, ...patch };
        if (!next.enabled) next.required = false;
        return next;
      }),
    });

  const addField = () => {
    const label = newField.trim();
    if (!label) return;
    if (settings.collect.length >= L.collectFieldsMax) {
      toast.error(`You can ask for at most ${L.collectFieldsMax} contact details.`);
      return;
    }
    set({
      collect: [
        ...settings.collect,
        { id: `x${Date.now().toString(36)}`, label: label.slice(0, L.collectLabelMax), enabled: true, required: false, custom: true },
      ],
    });
    setNewField("");
  };

  return (
    <div>
      <div className="field" style={{ marginTop: 0 }}>
        <span className="label">Headline score</span>
        <p className="hint">The main number at the top of your report.</p>
        <ToggleGroup
          type="single"
          variant="outline"
          className="w-full"
          value={settings.metric}
          disabled={readOnly}
          onValueChange={(metric) => metric && set({ metric: metric as HeadlineMetric })}
          aria-label="Headline score"
        >
          {HEADLINE_METRICS.map((metric) => (
            <ToggleGroupItem key={metric} value={metric} className="flex-1">
              {metric === "none" ? "None" : METRIC_INFO[metric].name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="hint">
          {settings.metric === "none"
            ? "No headline score. The report shows the answers to each question."
            : `${METRIC_INFO[settings.metric].long}: ${METRIC_INFO[settings.metric].how} Needs ${METRIC_INFO[settings.metric].needs}.`}
        </p>
      </div>

      <Toggle label="Progress bar" hint="Shows how far along people are" checked={settings.showProgress} disabled={readOnly} onChange={(showProgress) => set({ showProgress })} />
      <Toggle label="Shuffle questions" hint="A different order inside each section" checked={settings.shuffle} disabled={readOnly} onChange={(shuffle) => set({ shuffle })} />

      <div className="field">
        <span className="label">Information to collect</span>
        <p className="hint">Choose what you ask each customer. Answers appear in the Customers tab.</p>
        <div className="fields">
          {settings.collect.map((field) => (
            <div className="frow" key={field.id}>
              <label className="fk">
                <input
                  type="checkbox"
                  checked={field.enabled}
                  disabled={readOnly}
                  onChange={(event) => setField(field.id, { enabled: event.target.checked })}
                />
                {field.label}
              </label>
              <label className="freq">
                <input
                  type="checkbox"
                  checked={field.required}
                  disabled={readOnly || !field.enabled}
                  onChange={(event) => setField(field.id, { required: event.target.checked })}
                />
                Required
              </label>
              {field.custom && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="text-destructive hover:text-destructive"
                  aria-label={`Remove ${field.label}`}
                  disabled={readOnly}
                  onClick={() => set({ collect: settings.collect.filter((f) => f.id !== field.id) })}
                >
                  <X />
                </Button>
              )}
            </div>
          ))}
        </div>
        <div className="fadd">
          <input
            type="text"
            value={newField}
            placeholder="Add a field, e.g. Company"
            aria-label="New field name"
            disabled={readOnly}
            maxLength={L.collectLabelMax}
            onChange={(event) => setNewField(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addField();
              }
            }}
          />
          <Button type="button" variant="outline" size="sm" disabled={readOnly || !newField.trim()} onClick={addField}>
            Add
          </Button>
        </div>
      </div>

      <div className="field">
        <label htmlFor="s-close">Stop accepting answers on</label>
        <input
          id="s-close"
          type="date"
          value={settings.closeOn ?? ""}
          disabled={readOnly}
          onChange={(event) => set({ closeOn: event.target.value || null })}
        />
      </div>

      <div className="field">
        <label htmlFor="s-thanks">
          Thank-you message <span className="hint" style={{ display: "inline" }}>(shown after submission)</span>
        </label>
        <textarea
          id="s-thanks"
          rows={3}
          value={draft.thankYouMessage}
          maxLength={L.thankYouMax}
          placeholder="Thank you! Your feedback helps us improve."
          disabled={readOnly}
          onChange={(event) => onDraft({ thankYouMessage: event.target.value })}
        />
      </div>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="toggle">
      <span>
        {label}
        <small>{hint}</small>
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

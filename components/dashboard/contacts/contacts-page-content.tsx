"use client";

import type { CSSProperties } from "react";
import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";

import type { ContactRow } from "@/lib/db/schema";
import {
  getContactDetailAction,
  applyLabelToContactAction,
  removeLabelFromContactAction,
  createContactAction,
  updateContactAction,
  deleteContactAction,
  importContactsAction,
  listContactsPageAction,
} from "@/lib/contacts/actions";
import type { ContactImportRow } from "@/lib/contacts/actions";
import type {
  ContactDetail,
  ContactConversationThread,
  ContactDiscussionMessage,
} from "@/lib/contacts/queries";
import type { ConversationLabel } from "@/lib/labels/types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Props = {
  /** First page of contacts (server-side search already applied). */
  contacts: ContactRow[];
  /** Keyset cursor for the next page, null when everything is loaded. */
  nextCursor: string | null;
  /** Total contacts matching the search, across all pages. */
  totalCount: number;
  initialSearch: string;
  labels: ConversationLabel[];
  /**
   * Whether the plan includes contact export/import (downloadContacts, Starter+).
   * Defaults to true so a missing prop never blocks the feature unexpectedly.
   */
  canDownloadContacts?: boolean;
};

// ─── Label helpers ───
/** Read applied label ids from a contact's jsonb metadata. */
function contactLabelIds(c: ContactRow): string[] {
  const meta = c.metadata;
  if (
    meta &&
    typeof meta === "object" &&
    !Array.isArray(meta) &&
    Array.isArray((meta as Record<string, unknown>).labels)
  ) {
    return ((meta as Record<string, unknown>).labels as unknown[]).filter(
      (id): id is string => typeof id === "string",
    );
  }
  return [];
}

/** Convert a hex color to a translucent rgba background for chips. */
function chipBg(hex: string): string {
  const value = hex.trim().replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : value;
  if (full.length !== 6) return "rgba(0,0,0,0.06)";
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return "rgba(0,0,0,0.06)";
  return `rgba(${r}, ${g}, ${b}, 0.14)`;
}

function LabelChip({
  label,
  onRemove,
}: {
  label: ConversationLabel;
  onRemove?: () => void;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "2px 8px",
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 600,
        lineHeight: 1.5,
        color: label.color,
        background: chipBg(label.color),
        border: `1px solid ${label.color}`,
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: label.color,
          flexShrink: 0,
        }}
      />
      {label.name}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          title={`Remove ${label.name}`}
          style={{
            display: "inline-flex",
            alignItems: "center",
            border: "none",
            background: "transparent",
            cursor: "pointer",
            padding: 0,
            color: label.color,
            opacity: 0.75,
          }}
        >
          <i className="ti ti-x" style={{ fontSize: 11 }} />
        </button>
      ) : null}
    </span>
  );
}

// ─── Channel display helpers ───
type ChannelStyle = { label: string; icon: string; color: string };

const CHANNEL_STYLES: Record<string, ChannelStyle> = {
  // Dialog option values (see ADD_CHANNEL_OPTIONS).
  website: { label: "Website", icon: "ti-world", color: "#26A69A" },
  social_media: { label: "Social Media", icon: "ti-share", color: "#E1306C" },
  calls: { label: "Calls", icon: "ti-phone", color: "#9575CD" },
  email: { label: "Email", icon: "ti-mail", color: "#EA4335" },
  walk_in: { label: "Walk-in", icon: "ti-door-enter", color: "#F59E0B" },
  // Legacy stored values (chat-created contacts, older dialog options) keep
  // their platform-specific display.
  whatsapp: { label: "WhatsApp", icon: "ti-brand-whatsapp", color: "#25D366" },
  instagram: {
    label: "Instagram",
    icon: "ti-brand-instagram",
    color: "#E1306C",
  },
  facebook: { label: "Facebook", icon: "ti-brand-facebook", color: "#1877F2" },
  messenger: { label: "Messenger", icon: "ti-brand-messenger", color: "#0084FF" },
  threads: { label: "Threads", icon: "ti-brand-threads", color: "#000000" },
  youtube: { label: "YouTube", icon: "ti-brand-youtube", color: "#FF0000" },
  sms: { label: "SMS", icon: "ti-message-2", color: "#5C8DEE" },
  voice: { label: "Calls", icon: "ti-phone", color: "#9575CD" },
  web: { label: "Website", icon: "ti-world", color: "#26A69A" },
  website_chat: { label: "Website", icon: "ti-world", color: "#26A69A" },
};

function channelStyle(channel: string | null | undefined): ChannelStyle {
  const key = (channel ?? "").toLowerCase().trim();
  return (
    CHANNEL_STYLES[key] ?? {
      label: channel?.trim() || "—",
      icon: "ti-message-circle",
      color: "var(--text-medium)",
    }
  );
}

// ─── Country flag (best-effort) ───
const COUNTRY_FLAGS: Record<string, string> = {
  qatar: "🇶🇦",
  qa: "🇶🇦",
  "united states": "🇺🇸",
  usa: "🇺🇸",
  us: "🇺🇸",
  "united kingdom": "🇬🇧",
  uk: "🇬🇧",
  gb: "🇬🇧",
  india: "🇮🇳",
  in: "🇮🇳",
  "united arab emirates": "🇦🇪",
  uae: "🇦🇪",
  ae: "🇦🇪",
  "saudi arabia": "🇸🇦",
  sa: "🇸🇦",
  canada: "🇨🇦",
  ca: "🇨🇦",
  australia: "🇦🇺",
  au: "🇦🇺",
  germany: "🇩🇪",
  de: "🇩🇪",
  france: "🇫🇷",
  fr: "🇫🇷",
  spain: "🇪🇸",
  es: "🇪🇸",
  italy: "🇮🇹",
  it: "🇮🇹",
  pakistan: "🇵🇰",
  pk: "🇵🇰",
  egypt: "🇪🇬",
  eg: "🇪🇬",
  kuwait: "🇰🇼",
  kw: "🇰🇼",
  bahrain: "🇧🇭",
  bh: "🇧🇭",
  oman: "🇴🇲",
  om: "🇴🇲",
};

function countryFlag(country: string | null | undefined): string {
  if (!country) return "";
  return COUNTRY_FLAGS[country.toLowerCase().trim()] ?? "";
}

// ─── Avatar helpers ───
const AVATAR_COLORS = [
  "av-yellow",
  "av-green",
  "av-purple",
  "av-blue",
  "av-red",
  "av-teal",
];

function avatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

function initials(name: string | null | undefined, fallback: string): string {
  const value = (name ?? "").trim();
  if (!value) return fallback.slice(0, 2).toUpperCase() || "?";
  const parts = value.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return value.slice(0, 2).toUpperCase();
}

function displayName(c: ContactRow): string {
  return c.name?.trim() || c.email?.trim() || c.phone?.trim() || "Unknown";
}

// ─── Date helpers ───
function fmtDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function fmtDateTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtTime(value: Date | string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dateOnly(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

// ─── Export row mapping ───
const EXPORT_HEADERS = [
  "Name",
  "Company",
  "Email",
  "Phone",
  "Country",
  "Date Created",
  "Last Chat",
  "Channel",
] as const;

function companyOf(c: ContactRow): string {
  const meta = c.metadata;
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    const company = (meta as Record<string, unknown>).company;
    if (typeof company === "string") return company.trim();
  }
  return "";
}

function exportRow(c: ContactRow): string[] {
  return [
    displayName(c),
    companyOf(c),
    c.email ?? "",
    c.phone ? `${c.countryCode ? `${c.countryCode} ` : ""}${c.phone}` : "",
    c.country ?? "",
    fmtDate(c.createdAt),
    fmtDate(c.lastContactedAt),
    channelStyle(c.channel).label,
  ];
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── CSV import parsing ───
/**
 * Parse a single CSV line into cells, honouring double-quoted fields (with ""
 * as an escaped quote). Tolerant of plain comma-separated values.
 */
function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells.map((c) => c.trim());
}

/**
 * Parse CSV text into import rows. Expects a header row containing some of
 * name/email/phone (order-independent). Blank rows are skipped.
 */
function parseContactsCsv(text: string): ContactImportRow[] {
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) return [];

  const header = parseCsvLine(lines[0]!).map((h) =>
    h.toLowerCase().replace(/^﻿/, "").trim(),
  );
  const nameIdx = header.findIndex((h) => h === "name" || h === "full name");
  const emailIdx = header.findIndex((h) => h === "email" || h === "e-mail");
  const phoneIdx = header.findIndex(
    (h) => h === "phone" || h === "phone number" || h === "mobile",
  );

  // If no recognizable header columns, assume the first row is data with
  // positional columns name,email,phone.
  const hasHeader = nameIdx >= 0 || emailIdx >= 0 || phoneIdx >= 0;
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const nIdx = hasHeader ? nameIdx : 0;
  const eIdx = hasHeader ? emailIdx : 1;
  const pIdx = hasHeader ? phoneIdx : 2;

  const rows: ContactImportRow[] = [];
  for (const line of dataLines) {
    const cells = parseCsvLine(line);
    if (cells.every((c) => c.length === 0)) continue;
    const name = nIdx >= 0 ? (cells[nIdx] ?? "").trim() : "";
    const email = eIdx >= 0 ? (cells[eIdx] ?? "").trim() : "";
    const phone = pIdx >= 0 ? (cells[pIdx] ?? "").trim() : "";
    if (!name && !email && !phone) continue;
    rows.push({ name, email, phone });
  }
  return rows;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// ─── Styled checkbox ───
// The mockup `ct-check` class relies on the browser's native checkbox, which can
// render as a solid dark box (unchecked) in some themes. This renders a clean
// white box with a grey border when unchecked and an accent box with a check
// when checked, without depending on global CSS.
function CtCheckbox({
  checked,
  onChange,
  title,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title?: string;
}) {
  return (
    <span
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 16,
        height: 16,
        verticalAlign: "middle",
      }}
    >
      <input
        type="checkbox"
        className="size-[15px] cursor-pointer accent-[var(--accent)]"
        checked={checked}
        title={title}
        onChange={(e) => onChange(e.target.checked)}
        style={{
          appearance: "none",
          WebkitAppearance: "none",
          MozAppearance: "none",
          width: 16,
          height: 16,
          margin: 0,
          borderRadius: 4,
          border: checked
            ? "1px solid var(--accent)"
            : "1px solid var(--border, #cbd5e1)",
          background: checked ? "var(--accent)" : "#ffffff",
          cursor: "pointer",
          display: "block",
        }}
      />
      {checked ? (
        <i
          className="ti ti-check"
          style={{
            position: "absolute",
            fontSize: 12,
            lineHeight: 1,
            color: "#ffffff",
            pointerEvents: "none",
          }}
        />
      ) : null}
    </span>
  );
}

const addFieldStyle: CSSProperties = {
  width: "100%",
  padding: "9px 11px",
  fontSize: 14,
  // Override .dashboard-input's grey --bg-input: inside the white dialog the
  // grey fill reads as disabled — use the card background so fields look
  // plainly editable (in dark mode --card keeps them theme-correct).
  background: "var(--card, #fff)",
  color: "var(--text-primary)",
};

const addLabelStyle: CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 600,
  color: "var(--text-primary)",
  marginBottom: 5,
};

// Sentinel for the "No label" choice — Radix Select forbids an empty value.
const NO_LABEL_OPTION = "__none__";

// ─── Add-contact dialog channel options ───
const ADD_CHANNEL_OPTIONS = [
  { value: "website", label: "Website" },
  { value: "social_media", label: "Social Media" },
  { value: "calls", label: "Calls" },
  { value: "email", label: "Email" },
  { value: "walk_in", label: "Walk-in" },
] as const;

/**
 * Map a stored channel value onto one of the dialog select option values so
 * the Edit dialog pre-selects the correct channel. Legacy per-platform values
 * (from chat-created contacts and the old option list) collapse into the new
 * buckets: website variants → "website", messaging/social platforms →
 * "social_media", voice/phone → "calls". Unknown values stay unselected.
 */
function normalizeChannelValue(channel: string | null | undefined): string {
  const key = (channel ?? "").toLowerCase().trim();
  if (!key) return "";
  if (key === "web" || key === "website" || key === "website_chat") {
    return "website";
  }
  if (
    [
      "social_media",
      "whatsapp",
      "instagram",
      "facebook",
      "messenger",
      "threads",
      "telegram",
      "tiktok",
      "line",
      "twitter",
      "youtube",
      "sms",
    ].includes(key)
  ) {
    return "social_media";
  }
  if (["calls", "voice", "call", "phone"].includes(key)) {
    return "calls";
  }
  if (key === "walk_in" || key === "walkin" || key === "walk-in") {
    return "walk_in";
  }
  const match = ADD_CHANNEL_OPTIONS.find((opt) => opt.value === key);
  return match ? match.value : "";
}

export function ContactsPageContent(props: Props) {
  // useSearchParams (read inside ContactsPageBody) must sit under a Suspense
  // boundary so this page never bails out of static rendering.
  return (
    <Suspense fallback={null}>
      <ContactsPageBody {...props} />
    </Suspense>
  );
}

function ContactsPageBody({
  contacts,
  nextCursor: initialNextCursor,
  totalCount,
  initialSearch,
  labels,
  canDownloadContacts = true,
}: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // A `?label=<id>` query param (set by the sidebar CRM label rows) pre-filters
  // the contact table to that label on load.
  const labelParam = searchParams.get("label");
  const [search, setSearch] = useState(initialSearch);
  const [filterOpen, setFilterOpen] = useState(false);

  // Loaded rows: the server-rendered first page plus any pages appended via
  // "Load more". A server refresh (search change, router.refresh() after a
  // mutation) resets back to the fresh first page.
  const [rows, setRows] = useState<ContactRow[]>(contacts);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [isLoadingMore, startLoadMore] = useTransition();
  useEffect(() => {
    setRows(contacts);
  }, [contacts]);
  useEffect(() => {
    setNextCursor(initialNextCursor);
  }, [initialNextCursor]);

  // Server-side search: typing updates `?q=` (debounced), and the server
  // re-renders the first page with the ILIKE filter applied — so matches are
  // found across the whole team, not just the loaded rows.
  useEffect(() => {
    const handle = setTimeout(() => {
      const q = search.trim().slice(0, 200);
      if (q === initialSearch) return;
      const params = new URLSearchParams(searchParams.toString());
      if (q) {
        params.set("q", q);
      } else {
        params.delete("q");
      }
      const query = params.toString();
      router.replace(`/dashboard/contacts${query ? `?${query}` : ""}`, {
        scroll: false,
      });
    }, 350);
    return () => clearTimeout(handle);
  }, [search, initialSearch, router, searchParams]);

  function loadMore() {
    if (!nextCursor || isLoadingMore) return;
    startLoadMore(async () => {
      const result = await listContactsPageAction({
        search: initialSearch,
        cursor: nextCursor,
      });
      if ("error" in result) return;
      setRows((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...result.items.filter((c) => !seen.has(c.id))];
      });
      // Seed label chips for the appended rows without clobbering local
      // (drawer-applied) changes on rows already loaded.
      setContactLabels((prev) => {
        const next = { ...prev };
        for (const c of result.items) {
          if (!(c.id in next)) next[c.id] = contactLabelIds(c);
        }
        return next;
      });
      setNextCursor(result.nextCursor);
    });
  }

  // Lookup of labelId -> label for rendering chips.
  const labelById = useMemo(() => {
    const map = new Map<string, ConversationLabel>();
    for (const l of labels) map.set(l.id, l);
    return map;
  }, [labels]);

  // Locally-tracked applied label ids per contact (seeded from metadata),
  // updated in place when the drawer applies/removes a label.
  const [contactLabels, setContactLabels] = useState<Record<string, string[]>>(
    () => {
      const init: Record<string, string[]> = {};
      for (const c of contacts) init[c.id] = contactLabelIds(c);
      return init;
    },
  );

  // Reseed from the server rows whenever the first page refreshes
  // (router.refresh() after add/edit, or a new search) so labels applied in
  // the dialogs show up on new/updated rows. Appended "Load more" pages are
  // merged separately inside loadMore().
  useEffect(() => {
    setContactLabels(() => {
      const next: Record<string, string[]> = {};
      for (const c of contacts) next[c.id] = contactLabelIds(c);
      return next;
    });
  }, [contacts]);

  function labelsForContact(contactId: string): ConversationLabel[] {
    const ids = contactLabels[contactId] ?? [];
    return ids
      .map((id) => labelById.get(id))
      .filter((l): l is ConversationLabel => Boolean(l));
  }

  // Active label filter (label ids the user is filtering by). Clicking a
  // legend chip toggles it; the `?label=` param seeds it on load.
  const [labelFilter, setLabelFilter] = useState<string[]>(() =>
    labelParam ? [labelParam] : [],
  );

  // Keep the filter in sync when the `?label=` param changes (e.g. navigating
  // between sidebar CRM label rows). Only applies a known label.
  useEffect(() => {
    if (labelParam && labelById.has(labelParam)) {
      setLabelFilter([labelParam]);
    }
  }, [labelParam, labelById]);

  function toggleLabelFilter(labelId: string) {
    setLabelFilter((prev) =>
      prev.includes(labelId)
        ? prev.filter((id) => id !== labelId)
        : [...prev, labelId],
    );
  }

  // Applied filter state
  const [channelFilter, setChannelFilter] = useState<string[]>([]);
  const [countryFilter, setCountryFilter] = useState<string[]>([]);
  const [createdFrom, setCreatedFrom] = useState("");
  const [createdTo, setCreatedTo] = useState("");
  const [lastChatFrom, setLastChatFrom] = useState("");
  const [lastChatTo, setLastChatTo] = useState("");

  // Draft (panel) filter state
  const [draftChannels, setDraftChannels] = useState<string[]>([]);
  const [draftCountries, setDraftCountries] = useState<string[]>([]);
  const [draftCreatedFrom, setDraftCreatedFrom] = useState("");
  const [draftCreatedTo, setDraftCreatedTo] = useState("");
  const [draftLastChatFrom, setDraftLastChatFrom] = useState("");
  const [draftLastChatTo, setDraftLastChatTo] = useState("");
  const [countrySearch, setCountrySearch] = useState("");

  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Add-contact dialog
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addEmail, setAddEmail] = useState("");
  const [addPhone, setAddPhone] = useState("");
  const [addCountry, setAddCountry] = useState("");
  const [addCompany, setAddCompany] = useState("");
  const [addChannel, setAddChannel] = useState("");
  const [addLabelId, setAddLabelId] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [isSaving, startSave] = useTransition();

  function openAddDialog() {
    setAddName("");
    setAddEmail("");
    setAddPhone("");
    setAddCountry("");
    setAddCompany("");
    setAddChannel("");
    setAddLabelId("");
    setAddError(null);
    setAddOpen(true);
  }

  function closeAddDialog() {
    if (isSaving) return;
    setAddOpen(false);
  }

  function submitAddContact() {
    setAddError(null);
    if (!addName.trim() && !addEmail.trim() && !addPhone.trim()) {
      setAddError("Enter at least a name, email, or phone.");
      return;
    }
    startSave(async () => {
      const result = await createContactAction({
        name: addName,
        email: addEmail,
        phone: addPhone,
        country: addCountry,
        company: addCompany,
        channel: addChannel || null,
        labelId: addLabelId || null,
      });
      if ("error" in result) {
        setAddError(result.error);
        return;
      }
      setAddOpen(false);
      // The server action revalidates /dashboard/contacts; refresh to pull the
      // new contact into the list.
      router.refresh();
    });
  }

  // Edit-contact dialog
  const [editContact, setEditContact] = useState<ContactRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editCountry, setEditCountry] = useState("");
  const [editCompany, setEditCompany] = useState("");
  const [editChannel, setEditChannel] = useState("");
  const [editLabelId, setEditLabelId] = useState("");
  // What the Label dropdown was seeded with — the label is only written back
  // on save when the user actually changed the selection, so a contact's
  // multi-label set (managed in the drawer) is never clobbered by an
  // unrelated edit.
  const [editInitialLabelId, setEditInitialLabelId] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [isEditing, startEdit] = useTransition();

  function openEditDialog(contact: ContactRow) {
    setEditContact(contact);
    setEditName(contact.name ?? "");
    setEditEmail(contact.email ?? "");
    setEditPhone(contact.phone ?? "");
    setEditCountry(contact.country ?? "");
    setEditCompany(companyOf(contact));
    // Normalize the stored channel to one of the select option values.
    setEditChannel(normalizeChannelValue(contact.channel));
    const currentLabelId =
      (contactLabels[contact.id] ?? contactLabelIds(contact))[0] ?? "";
    setEditLabelId(currentLabelId);
    setEditInitialLabelId(currentLabelId);
    setEditError(null);
  }

  function closeEditDialog() {
    if (isEditing) return;
    setEditContact(null);
  }

  function submitEditContact() {
    if (!editContact) return;
    setEditError(null);
    if (!editName.trim() && !editEmail.trim() && !editPhone.trim()) {
      setEditError("Enter at least a name, email, or phone.");
      return;
    }
    const contactId = editContact.id;
    const labelChanged = editLabelId !== editInitialLabelId;
    startEdit(async () => {
      const result = await updateContactAction(contactId, {
        name: editName,
        email: editEmail,
        phone: editPhone,
        country: editCountry,
        company: editCompany,
        channel: editChannel || null,
        // Only sent when changed — an untouched dropdown leaves the
        // contact's label set (possibly several, via the drawer) alone.
        ...(labelChanged ? { labelId: editLabelId || null } : {}),
      });
      if ("error" in result) {
        setEditError(result.error);
        return;
      }
      if (labelChanged) {
        handleContactLabelsChange(contactId, editLabelId ? [editLabelId] : []);
      }
      setEditContact(null);
      // Server action revalidates /dashboard/contacts; refresh so the row and
      // drawer reflect the new values.
      router.refresh();
    });
  }

  // Drawer
  const [drawerContact, setDrawerContact] = useState<ContactRow | null>(null);
  const [detail, setDetail] = useState<ContactDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [isLoadingDetail, startDetail] = useTransition();

  const availableChannels = useMemo(() => {
    const set = new Map<string, string>();
    for (const c of rows) {
      const key = (c.channel ?? "").toLowerCase().trim();
      if (key) set.set(key, channelStyle(c.channel).label);
    }
    return Array.from(set.entries()).map(([value, label]) => ({
      value,
      label,
    }));
  }, [rows]);

  const availableCountries = useMemo(() => {
    const set = new Set<string>();
    for (const c of rows) {
      const country = c.country?.trim();
      if (country) set.add(country);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const filteredCountries = useMemo(() => {
    const q = countrySearch.toLowerCase().trim();
    if (!q) return availableCountries;
    return availableCountries.filter((c) => c.toLowerCase().includes(q));
  }, [availableCountries, countrySearch]);

  const hasActiveFilter =
    channelFilter.length > 0 ||
    countryFilter.length > 0 ||
    labelFilter.length > 0 ||
    Boolean(createdFrom || createdTo || lastChatFrom || lastChatTo);

  // Text search is server-side (the `?q=` param — see the debounce effect
  // above); this memo applies only the secondary filters to the loaded rows.
  const filtered = useMemo(() => {
    const cFrom = createdFrom ? new Date(createdFrom) : null;
    const cTo = createdTo ? new Date(createdTo) : null;
    const lFrom = lastChatFrom ? new Date(lastChatFrom) : null;
    const lTo = lastChatTo ? new Date(lastChatTo) : null;

    return rows.filter((c) => {
      if (channelFilter.length > 0) {
        const key = (c.channel ?? "").toLowerCase().trim();
        if (!channelFilter.includes(key)) return false;
      }

      if (countryFilter.length > 0) {
        if (!c.country || !countryFilter.includes(c.country.trim())) {
          return false;
        }
      }

      if (labelFilter.length > 0) {
        const ids = contactLabels[c.id] ?? [];
        // Match contacts that have ALL selected labels.
        if (!labelFilter.every((id) => ids.includes(id))) return false;
      }

      const created = dateOnly(c.createdAt);
      if (cFrom && (!created || created < cFrom)) return false;
      if (cTo && (!created || created > cTo)) return false;

      const lastChat = dateOnly(c.lastContactedAt);
      if (lFrom && (!lastChat || lastChat < lFrom)) return false;
      if (lTo && (!lastChat || lastChat > lTo)) return false;

      return true;
    });
  }, [
    rows,
    channelFilter,
    countryFilter,
    labelFilter,
    contactLabels,
    createdFrom,
    createdTo,
    lastChatFrom,
    lastChatTo,
  ]);

  function openFilter() {
    setDraftChannels(channelFilter);
    setDraftCountries(countryFilter);
    setDraftCreatedFrom(createdFrom);
    setDraftCreatedTo(createdTo);
    setDraftLastChatFrom(lastChatFrom);
    setDraftLastChatTo(lastChatTo);
    setFilterOpen((v) => !v);
  }

  function applyFilter() {
    setChannelFilter(draftChannels);
    setCountryFilter(draftCountries);
    setCreatedFrom(draftCreatedFrom);
    setCreatedTo(draftCreatedTo);
    setLastChatFrom(draftLastChatFrom);
    setLastChatTo(draftLastChatTo);
    setFilterOpen(false);
  }

  function resetFilter() {
    setDraftChannels([]);
    setDraftCountries([]);
    setDraftCreatedFrom("");
    setDraftCreatedTo("");
    setDraftLastChatFrom("");
    setDraftLastChatTo("");
    setChannelFilter([]);
    setCountryFilter([]);
    setCreatedFrom("");
    setCreatedTo("");
    setLastChatFrom("");
    setLastChatTo("");
    setCountrySearch("");
    setLabelFilter([]);
  }

  function toggleDraftChannel(value: string) {
    setDraftChannels((prev) =>
      prev.includes(value)
        ? prev.filter((v) => v !== value)
        : [...prev, value],
    );
  }

  function toggleDraftCountry(value: string) {
    setDraftCountries((prev) =>
      prev.includes(value)
        ? prev.filter((v) => v !== value)
        : [...prev, value],
    );
  }

  function toggleSelectAll(checked: boolean) {
    setSelected(checked ? new Set(filtered.map((c) => c.id)) : new Set());
  }

  function toggleSelect(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function rowsToExport(): ContactRow[] {
    if (selected.size > 0) {
      return filtered.filter((c) => selected.has(c.id));
    }
    return filtered;
  }

  function exportCSV() {
    const rows = rowsToExport();
    const lines = [
      EXPORT_HEADERS.join(","),
      ...rows.map((c) => exportRow(c).map(csvCell).join(",")),
    ];
    const blob = new Blob(["﻿" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    downloadBlob(blob, "contacts.csv");
  }

  // ── CSV import ──
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [isImporting, startImport] = useTransition();

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(null), 4000);
  }

  function openImportPicker() {
    fileInputRef.current?.click();
  }

  function handleImportFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Reset so selecting the same file again re-triggers onChange.
    event.target.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      let rows: ContactImportRow[] = [];
      try {
        rows = parseContactsCsv(text);
      } catch {
        showToast("Could not read the CSV file.");
        return;
      }
      if (rows.length === 0) {
        showToast("No contacts found in the file.");
        return;
      }
      startImport(async () => {
        const result = await importContactsAction(rows);
        if ("error" in result) {
          showToast(result.error);
          return;
        }
        const parts = [`Imported ${result.imported} contact${result.imported === 1 ? "" : "s"}`];
        if (result.skipped > 0) parts.push(`${result.skipped} skipped`);
        showToast(parts.join(" · "));
        router.refresh();
      });
    };
    reader.onerror = () => showToast("Could not read the CSV file.");
    reader.readAsText(file);
  }

  // ── Delete contact ──
  const [isDeleting, startDelete] = useTransition();

  function deleteContact(contact: ContactRow) {
    const name = displayName(contact);
    if (!window.confirm(`Delete contact "${name}"? This cannot be undone.`)) {
      return;
    }
    startDelete(async () => {
      const result = await deleteContactAction(contact.id);
      if ("error" in result) {
        showToast(result.error);
        return;
      }
      if (drawerContact?.id === contact.id) closeDrawer();
      if (editContact?.id === contact.id) setEditContact(null);
      showToast("Contact deleted.");
      router.refresh();
    });
  }

  function exportExcel() {
    // No SheetJS dependency available — emit SpreadsheetML (Excel-readable
    // HTML table) with a .xls extension. Opens natively in Excel/Numbers.
    const rows = rowsToExport();
    const header = EXPORT_HEADERS.map((h) => `<th>${escapeHtml(h)}</th>`).join(
      "",
    );
    const body = rows
      .map(
        (c) =>
          `<tr>${exportRow(c)
            .map((v) => `<td>${escapeHtml(v)}</td>`)
            .join("")}</tr>`,
      )
      .join("");
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="UTF-8"><style>th{background:#f0f0f0;font-weight:bold}td,th{border:1px solid #ccc;padding:6px 10px;text-align:left}</style></head><body><table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></body></html>`;
    const blob = new Blob([html], { type: "application/vnd.ms-excel" });
    downloadBlob(blob, "contacts.xls");
  }

  function openDrawer(contact: ContactRow) {
    setDrawerContact(contact);
    setDetail(null);
    setDetailError(null);
    startDetail(async () => {
      const result = await getContactDetailAction(contact.id);
      if ("error" in result) {
        setDetailError(result.error);
        return;
      }
      setDetail(result.detail);
    });
  }

  function closeDrawer() {
    setDrawerContact(null);
    setDetail(null);
    setDetailError(null);
  }

  function handleContactLabelsChange(contactId: string, labelIds: string[]) {
    setContactLabels((prev) => ({ ...prev, [contactId]: labelIds }));
  }

  const allSelected =
    filtered.length > 0 && filtered.every((c) => selected.has(c.id));

  return (
    <div>
      <div className="page-header flex-wrap gap-y-3">
        <div className="page-title">
          Contacts{" "}
          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: "var(--text-muted)",
              marginLeft: 6,
            }}
          >
            ({hasActiveFilter ? filtered.length : totalCount})
          </span>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative w-full sm:w-[300px] [&_i]:absolute [&_i]:left-[9px] [&_i]:top-1/2 [&_i]:-translate-y-1/2 [&_i]:text-sm [&_i]:text-content-muted [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-border [&_input]:bg-surface-input [&_input]:py-[7px] [&_input]:pl-[30px] [&_input]:pr-2.5 [&_input]:text-[13.5px] [&_input]:text-content-primary [&_input]:outline-none [&_input:focus]:border-[var(--accent)]">
            <i className="ti ti-search" />
            <input
              type="text"
              placeholder="Search contacts..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="relative">
            <button
              type="button"
              className={`flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-base text-content-medium transition-colors hover:bg-surface-hover hover:text-content-primary ${hasActiveFilter ? "!border-[var(--accent)] !bg-[var(--accent-soft)] !text-[var(--accent)]" : ""}`}
              title="Filter"
              onClick={openFilter}
            >
              <i className="ti ti-adjustments" />
            </button>
            <div
              className={`absolute right-0 top-[calc(100%+6px)] z-[300] w-72 rounded-xl border border-border bg-surface-elevated p-4 shadow-[0_8px_32px_rgba(0,0,0,0.4)] ${filterOpen ? "block" : "hidden"}`}
            >
              <div className="mb-3.5">
                <div className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.08em] text-content-dim">Channel</div>
                <div className="flex flex-col gap-1.5">
                  {availableChannels.length === 0 ? (
                    <div className="px-0.5 py-1 text-[13px] text-content-muted">No channels</div>
                  ) : (
                    availableChannels.map((ch) => (
                      <label key={ch.value} className="flex cursor-pointer items-center gap-2 py-[3px] text-[13.5px] text-content-body [&_input[type=checkbox]]:size-3.5 [&_input[type=checkbox]]:shrink-0 [&_input[type=checkbox]]:cursor-pointer [&_input[type=checkbox]]:accent-[var(--accent)]">
                        <input
                          type="checkbox"
                          checked={draftChannels.includes(ch.value)}
                          onChange={() => toggleDraftChannel(ch.value)}
                        />
                        {ch.label}
                      </label>
                    ))
                  )}
                </div>
              </div>

              <div className="mb-3.5">
                <div className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.08em] text-content-dim">Country</div>
                <div className="relative mb-[7px]">
                  <i className="ti ti-search pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-content-muted" />
                  <input
                    type="text"
                    className="w-full rounded-[7px] border border-border bg-surface-input py-[5px] pl-[26px] pr-2 text-[13px] text-content-primary outline-none transition-colors focus:border-[var(--accent)]"
                    placeholder="Search country…"
                    value={countrySearch}
                    onChange={(e) => setCountrySearch(e.target.value)}
                    autoComplete="off"
                  />
                </div>
                <div className="flex max-h-36 flex-col gap-1.5 overflow-y-auto pr-0.5">
                  {filteredCountries.length === 0 ? (
                    <div className="px-0.5 py-1 text-[13px] text-content-muted">No countries</div>
                  ) : (
                    filteredCountries.map((country) => (
                      <label key={country} className="flex cursor-pointer items-center gap-2 py-[3px] text-[13.5px] text-content-body [&_input[type=checkbox]]:size-3.5 [&_input[type=checkbox]]:shrink-0 [&_input[type=checkbox]]:cursor-pointer [&_input[type=checkbox]]:accent-[var(--accent)]">
                        <input
                          type="checkbox"
                          checked={draftCountries.includes(country)}
                          onChange={() => toggleDraftCountry(country)}
                        />
                        {country}
                      </label>
                    ))
                  )}
                </div>
              </div>

              <div className="mb-3.5">
                <div className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.08em] text-content-dim">Date Created</div>
                <div className="grid grid-cols-2 gap-2 [&_input[type=date]]:w-full [&_input[type=date]]:rounded-[7px] [&_input[type=date]]:border [&_input[type=date]]:border-border [&_input[type=date]]:bg-surface-input [&_input[type=date]]:px-2 [&_input[type=date]]:py-1.5 [&_input[type=date]]:text-[13px] [&_input[type=date]]:text-content-body [&_input[type=date]]:outline-none [&_input[type=date]:focus]:border-[var(--accent)]">
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text-muted)",
                        marginBottom: 4,
                      }}
                    >
                      From
                    </div>
                    <input
                      type="date"
                      value={draftCreatedFrom}
                      onChange={(e) => setDraftCreatedFrom(e.target.value)}
                    />
                  </div>
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text-muted)",
                        marginBottom: 4,
                      }}
                    >
                      To
                    </div>
                    <input
                      type="date"
                      value={draftCreatedTo}
                      onChange={(e) => setDraftCreatedTo(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="mb-3.5" style={{ marginBottom: 0 }}>
                <div className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.08em] text-content-dim">Last Chat</div>
                <div className="grid grid-cols-2 gap-2 [&_input[type=date]]:w-full [&_input[type=date]]:rounded-[7px] [&_input[type=date]]:border [&_input[type=date]]:border-border [&_input[type=date]]:bg-surface-input [&_input[type=date]]:px-2 [&_input[type=date]]:py-1.5 [&_input[type=date]]:text-[13px] [&_input[type=date]]:text-content-body [&_input[type=date]]:outline-none [&_input[type=date]:focus]:border-[var(--accent)]">
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text-muted)",
                        marginBottom: 4,
                      }}
                    >
                      From
                    </div>
                    <input
                      type="date"
                      value={draftLastChatFrom}
                      onChange={(e) => setDraftLastChatFrom(e.target.value)}
                    />
                  </div>
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text-muted)",
                        marginBottom: 4,
                      }}
                    >
                      To
                    </div>
                    <input
                      type="date"
                      value={draftLastChatTo}
                      onChange={(e) => setDraftLastChatTo(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-3.5 flex gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ flex: 1, fontSize: 13 }}
                  onClick={resetFilter}
                >
                  Reset
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ flex: 1, fontSize: 13 }}
                  onClick={applyFilter}
                >
                  Apply Filter
                </button>
              </div>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleImportFile}
            style={{ display: "none" }}
          />
          <button
            type="button"
            className="inline-flex cursor-pointer items-center gap-[5px] whitespace-nowrap rounded-lg border border-border bg-surface-input px-3 py-1.5 text-[13px] font-semibold text-content-medium transition-all hover:border-[#22C55E] hover:bg-[#14532D20] hover:text-[#22C55E]"
            onClick={canDownloadContacts ? openImportPicker : undefined}
            title={
              canDownloadContacts
                ? "Import contacts from CSV"
                : "Contact import is available on the Starter plan and above."
            }
            disabled={!canDownloadContacts || isImporting}
          >
            <i
              className={`ti ${canDownloadContacts ? "ti-upload" : "ti-lock"}`}
              style={{ fontSize: 14 }}
            />{" "}
            {isImporting ? "Importing…" : "Import"}
          </button>
          <button
            type="button"
            className="inline-flex cursor-pointer items-center gap-[5px] whitespace-nowrap rounded-lg border border-border bg-surface-input px-3 py-1.5 text-[13px] font-semibold text-content-medium transition-all hover:border-[#22C55E] hover:bg-[#14532D20] hover:text-[#22C55E]"
            onClick={canDownloadContacts ? exportCSV : undefined}
            title={
              canDownloadContacts
                ? "Download as CSV"
                : "Contact export is available on the Starter plan and above."
            }
            disabled={!canDownloadContacts}
          >
            <i
              className={`ti ${
                canDownloadContacts ? "ti-file-type-csv" : "ti-lock"
              }`}
              style={{ fontSize: 14 }}
            />{" "}
            CSV
          </button>
          <button
            type="button"
            className="inline-flex cursor-pointer items-center gap-[5px] whitespace-nowrap rounded-lg border border-border bg-surface-input px-3 py-1.5 text-[13px] font-semibold text-content-medium transition-all hover:border-[#2196F3] hover:bg-[#1565C020] hover:text-[#2196F3]"
            onClick={canDownloadContacts ? exportExcel : undefined}
            title={
              canDownloadContacts
                ? "Download as Excel"
                : "Contact export is available on the Starter plan and above."
            }
            disabled={!canDownloadContacts}
          >
            <i
              className={`ti ${
                canDownloadContacts ? "ti-file-spreadsheet" : "ti-lock"
              }`}
              style={{ fontSize: 14 }}
            />{" "}
            Excel
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={openAddDialog}
            title="Add a contact"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 13,
            }}
          >
            <i className="ti ti-plus" style={{ fontSize: 14 }} /> Add contact
          </button>
        </div>
      </div>

      {/* ── Labels legend / filter (reflects Settings → Labels) ── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          padding: "12px 0 0",
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: 0.4,
            color: "var(--text-muted)",
            marginRight: 2,
          }}
        >
          Labels
        </span>
        {labels.length === 0 ? (
          <span style={{ fontSize: 13, color: "var(--text-muted)" }}>
            No labels yet — create them in Settings → Labels.
          </span>
        ) : (
          <>
            {labels.map((label) => {
              const active = labelFilter.includes(label.id);
              return (
                <button
                  key={label.id}
                  type="button"
                  onClick={() => toggleLabelFilter(label.id)}
                  title={
                    active
                      ? `Clear "${label.name}" filter`
                      : `Filter by "${label.name}"`
                  }
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "3px 10px",
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    color: label.color,
                    background: chipBg(label.color),
                    border: `1px solid ${label.color}`,
                    outline: active ? `2px solid ${label.color}` : "none",
                    outlineOffset: 1,
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: label.color,
                      flexShrink: 0,
                    }}
                  />
                  {label.name}
                  {active ? (
                    <i className="ti ti-check" style={{ fontSize: 12 }} />
                  ) : null}
                </button>
              );
            })}
            {labelFilter.length > 0 ? (
              <button
                type="button"
                onClick={() => setLabelFilter([])}
                style={{
                  fontSize: 12,
                  color: "var(--text-muted)",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
              >
                Clear
              </button>
            ) : null}
          </>
        )}
      </div>

      <div className="page-body" style={{ padding: "20px 0" }}>
        <div className="w-full overflow-x-auto rounded-xl border border-border bg-surface-elevated">
          <table className="w-full min-w-[880px] border-collapse [&_tbody_tr:hover]:bg-surface-hover [&_tbody_tr:last-child]:border-b-0 [&_tbody_tr]:border-b [&_tbody_tr]:border-[var(--border-soft)] [&_td:first-child]:pl-3.5 [&_td]:px-[13px] [&_td]:py-[11px] [&_td]:align-middle [&_td]:text-[13.5px] [&_td]:text-content-body [&_thead_th:first-child]:pl-3.5 [&_thead_th]:select-none [&_thead_th]:whitespace-nowrap [&_thead_th]:border-b [&_thead_th]:border-border [&_thead_th]:bg-surface-panel [&_thead_th]:px-3 [&_thead_th]:py-[9px] [&_thead_th]:text-left [&_thead_th]:text-[10.5px] [&_thead_th]:font-bold [&_thead_th]:uppercase [&_thead_th]:tracking-[0.07em] [&_thead_th]:text-content-dim">
            <thead>
              <tr>
                <th style={{ width: 36, paddingRight: 4 }}>
                  <CtCheckbox
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    title="Select all"
                  />
                </th>
                <th style={{ width: 38 }}>SR</th>
                <th>Name</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Country</th>
                <th>Labels</th>
                <th>Date Created</th>
                <th>Last Chat</th>
                <th>Channel</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={11}
                    style={{
                      padding: "40px 14px",
                      textAlign: "center",
                      color: "var(--text-muted)",
                    }}
                  >
                    No contacts found.
                  </td>
                </tr>
              ) : (
                filtered.map((c, idx) => {
                  const name = displayName(c);
                  const ch = channelStyle(c.channel);
                  const company = companyOf(c);
                  const flag = countryFlag(c.country);
                  const rowLabels = labelsForContact(c.id);
                  const isSelected = selected.has(c.id);
                  return (
                    <tr
                      key={c.id}
                      className={isSelected ? "bg-[var(--accent-softest)]" : undefined}
                    >
                      <td style={{ paddingRight: 4 }}>
                        <CtCheckbox
                          checked={isSelected}
                          onChange={(checked) => toggleSelect(c.id, checked)}
                          title="Select contact"
                        />
                      </td>
                      <td>{idx + 1}</td>
                      <td>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                          }}
                        >
                          <div
                            className={`avatar ${avatarColor(c.id)}`}
                            style={{ width: 34, height: 34, fontSize: 12 }}
                          >
                            {initials(c.name, name)}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 600,
                                color: "var(--text-primary)",
                              }}
                            >
                              {name}
                            </div>
                            {company ? (
                              <div
                                style={{
                                  fontSize: 12,
                                  color: "var(--text-muted)",
                                }}
                              >
                                {company}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td>{c.email || "—"}</td>
                      <td>
                        {c.phone
                          ? `${c.countryCode ? `${c.countryCode} ` : ""}${c.phone}`
                          : "—"}
                      </td>
                      <td>
                        {c.country
                          ? `${flag ? `${flag} ` : ""}${c.country}`
                          : "—"}
                      </td>
                      <td>
                        {rowLabels.length === 0 ? (
                          <span style={{ color: "var(--text-muted)" }}>—</span>
                        ) : (
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: 4,
                            }}
                          >
                            {rowLabels.map((label) => (
                              <LabelChip key={label.id} label={label} />
                            ))}
                          </div>
                        )}
                      </td>
                      <td>{fmtDate(c.createdAt)}</td>
                      <td>{fmtDate(c.lastContactedAt)}</td>
                      <td>
                        {c.channel ? (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border bg-surface-input px-2 py-0.5 text-[11px] font-semibold text-content-medium">
                            <i
                              className={`ti ${ch.icon}`}
                              style={{ fontSize: 11, color: ch.color }}
                            />{" "}
                            {ch.label}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          <button
                            type="button"
                            className="flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-base text-content-medium transition-colors hover:bg-surface-hover hover:text-content-primary"
                            title="View details"
                            onClick={() => openDrawer(c)}
                          >
                            <i className="ti ti-eye" />
                          </button>
                          <button
                            type="button"
                            className="flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-base text-content-medium transition-colors hover:bg-surface-hover hover:text-content-primary"
                            title="Delete contact"
                            onClick={() => deleteContact(c)}
                            disabled={isDeleting}
                            style={{ color: "var(--danger, #dc2626)" }}
                          >
                            <i className="ti ti-trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Cursor-based "Load more" — fetches the next keyset page via a
            server action and appends it to the loaded rows. */}
        {nextCursor ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              padding: "12px 0 4px",
            }}
          >
            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: 13 }}
              onClick={loadMore}
              disabled={isLoadingMore}
            >
              {isLoadingMore ? "Loading…" : "Load more"}
            </button>
            <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
              {rows.length.toLocaleString()} of {totalCount.toLocaleString()}{" "}
              loaded
            </span>
          </div>
        ) : null}
      </div>

      {/* ── Add Contact Dialog ── */}
      {addOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add contact"
          onClick={closeAddDialog}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgba(15, 23, 42, 0.45)",
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "center",
            padding: "60px 16px",
            overflowY: "auto",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 460,
              background: "var(--card, #fff)",
              border: "1px solid var(--border, #e5e7eb)",
              borderRadius: 14,
              boxShadow: "0 20px 60px rgba(0,0,0,0.22)",
              padding: 22,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 16,
              }}
            >
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  color: "var(--text-primary)",
                }}
              >
                Add contact
              </div>
              <button
                type="button"
                className="flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-base text-content-medium transition-colors hover:bg-surface-hover hover:text-content-primary"
                title="Close"
                onClick={closeAddDialog}
              >
                <i className="ti ti-x" />
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label style={addLabelStyle} htmlFor="add-contact-name">
                  Name
                </label>
                <input
                  id="add-contact-name"
                  className="dashboard-input"
                  type="text"
                  placeholder="Full name"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  style={addFieldStyle}
                  autoFocus
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="add-contact-email">
                  Email
                </label>
                <input
                  id="add-contact-email"
                  className="dashboard-input"
                  type="email"
                  placeholder="name@example.com"
                  value={addEmail}
                  onChange={(e) => setAddEmail(e.target.value)}
                  style={addFieldStyle}
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="add-contact-phone">
                  Phone
                </label>
                <input
                  id="add-contact-phone"
                  className="dashboard-input"
                  type="tel"
                  placeholder="+1 555 123 4567"
                  value={addPhone}
                  onChange={(e) => setAddPhone(e.target.value)}
                  style={addFieldStyle}
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="add-contact-country">
                  Country
                </label>
                <input
                  id="add-contact-country"
                  className="dashboard-input"
                  type="text"
                  placeholder="Country"
                  value={addCountry}
                  onChange={(e) => setAddCountry(e.target.value)}
                  style={addFieldStyle}
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="add-contact-company">
                  Company
                </label>
                <input
                  id="add-contact-company"
                  className="dashboard-input"
                  type="text"
                  placeholder="Company"
                  value={addCompany}
                  onChange={(e) => setAddCompany(e.target.value)}
                  style={addFieldStyle}
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="add-contact-channel">
                  Channel
                </label>
                <Select value={addChannel} onValueChange={setAddChannel}>
                  <SelectTrigger
                    id="add-contact-channel"
                    className="dashboard-input"
                    style={addFieldStyle}
                  >
                    <SelectValue placeholder="Select a channel…" />
                  </SelectTrigger>
                  <SelectContent>
                    {ADD_CHANNEL_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="add-contact-label">
                  Label
                </label>
                <Select
                  value={addLabelId || NO_LABEL_OPTION}
                  onValueChange={(v) =>
                    setAddLabelId(v === NO_LABEL_OPTION ? "" : v)
                  }
                >
                  <SelectTrigger
                    id="add-contact-label"
                    className="dashboard-input"
                    style={addFieldStyle}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_LABEL_OPTION}>No label</SelectItem>
                    {labels.map((label) => (
                      <SelectItem key={label.id} value={label.id}>
                        {label.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {addError ? (
              <div
                style={{
                  marginTop: 12,
                  fontSize: 13,
                  color: "var(--danger, #dc2626)",
                }}
              >
                {addError}
              </div>
            ) : null}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 18,
              }}
            >
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 13 }}
                onClick={closeAddDialog}
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ fontSize: 13 }}
                onClick={submitAddContact}
                disabled={isSaving}
              >
                {isSaving ? "Saving…" : "Add contact"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── Edit Contact Dialog ── */}
      {editContact ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit contact"
          onClick={closeEditDialog}
          style={{
            position: "fixed",
            inset: 0,
            // Above the contact drawer (z-901): Edit opens FROM the drawer,
            // and below it the drawer's black overlay dims the whole dialog
            // into an unreadable grey and swallows its clicks.
            zIndex: 950,
            background: "rgba(15, 23, 42, 0.45)",
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "center",
            padding: "60px 16px",
            overflowY: "auto",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 460,
              background: "var(--card, #fff)",
              border: "1px solid var(--border, #e5e7eb)",
              borderRadius: 14,
              boxShadow: "0 20px 60px rgba(0,0,0,0.22)",
              padding: 22,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 16,
              }}
            >
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  color: "var(--text-primary)",
                }}
              >
                Edit contact
              </div>
              <button
                type="button"
                className="flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-base text-content-medium transition-colors hover:bg-surface-hover hover:text-content-primary"
                title="Close"
                onClick={closeEditDialog}
              >
                <i className="ti ti-x" />
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label style={addLabelStyle} htmlFor="edit-contact-name">
                  Name
                </label>
                <input
                  id="edit-contact-name"
                  className="dashboard-input"
                  type="text"
                  placeholder="Full name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  style={addFieldStyle}
                  autoFocus
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="edit-contact-email">
                  Email
                </label>
                <input
                  id="edit-contact-email"
                  className="dashboard-input"
                  type="email"
                  placeholder="name@example.com"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  style={addFieldStyle}
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="edit-contact-phone">
                  Phone
                </label>
                <input
                  id="edit-contact-phone"
                  className="dashboard-input"
                  type="tel"
                  placeholder="+1 555 123 4567"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  style={addFieldStyle}
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="edit-contact-country">
                  Country
                </label>
                <input
                  id="edit-contact-country"
                  className="dashboard-input"
                  type="text"
                  placeholder="Country"
                  value={editCountry}
                  onChange={(e) => setEditCountry(e.target.value)}
                  style={addFieldStyle}
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="edit-contact-company">
                  Company
                </label>
                <input
                  id="edit-contact-company"
                  className="dashboard-input"
                  type="text"
                  placeholder="Company"
                  value={editCompany}
                  onChange={(e) => setEditCompany(e.target.value)}
                  style={addFieldStyle}
                />
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="edit-contact-channel">
                  Channel
                </label>
                <Select value={editChannel} onValueChange={setEditChannel}>
                  <SelectTrigger
                    id="edit-contact-channel"
                    className="dashboard-input"
                    style={addFieldStyle}
                  >
                    <SelectValue placeholder="Select a channel…" />
                  </SelectTrigger>
                  <SelectContent>
                    {ADD_CHANNEL_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label style={addLabelStyle} htmlFor="edit-contact-label">
                  Label
                </label>
                <Select
                  value={editLabelId || NO_LABEL_OPTION}
                  onValueChange={(v) =>
                    setEditLabelId(v === NO_LABEL_OPTION ? "" : v)
                  }
                >
                  <SelectTrigger
                    id="edit-contact-label"
                    className="dashboard-input"
                    style={addFieldStyle}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_LABEL_OPTION}>No label</SelectItem>
                    {labels.map((label) => (
                      <SelectItem key={label.id} value={label.id}>
                        {label.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {editError ? (
              <div
                style={{
                  marginTop: 12,
                  fontSize: 13,
                  color: "var(--danger, #dc2626)",
                }}
              >
                {editError}
              </div>
            ) : null}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 18,
              }}
            >
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 13 }}
                onClick={closeEditDialog}
                disabled={isEditing}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ fontSize: 13 }}
                onClick={submitEditContact}
                disabled={isEditing}
              >
                {isEditing ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── Contact Detail Drawer ── */}
      <div
        className={`fixed inset-0 z-[900] bg-black/50 transition-opacity [transition-duration:250ms] ${drawerContact ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"}`}
        onClick={closeDrawer}
      />
      <div className={`fixed right-0 top-0 z-[901] flex h-screen w-[460px] max-w-[96vw] flex-col overflow-hidden border-l border-border bg-surface-panel transition-transform duration-300 ${drawerContact ? "translate-x-0" : "translate-x-full"}`}>
        {drawerContact ? (
          <ContactDrawer
            contact={drawerContact}
            detail={detail}
            loading={isLoadingDetail}
            error={detailError}
            onClose={closeDrawer}
            onEdit={() => openEditDialog(drawerContact)}
            onDelete={() => deleteContact(drawerContact)}
            isDeleting={isDeleting}
            allLabels={labels}
            appliedLabelIds={contactLabels[drawerContact.id] ?? []}
            onLabelsChange={(ids) =>
              handleContactLabelsChange(drawerContact.id, ids)
            }
          />
        ) : null}
      </div>

      {/* ── Toast ── */}
      {toast ? (
        <div
          role="status"
          style={{
            position: "fixed",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 90,
            background: "var(--text-primary, #0f172a)",
            color: "#fff",
            padding: "10px 16px",
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 500,
            boxShadow: "0 8px 24px rgba(0,0,0,0.22)",
            maxWidth: "90vw",
          }}
        >
          {toast}
        </div>
      ) : null}
    </div>
  );
}

// ─── Drawer body ───
function ContactDrawer({
  contact,
  detail,
  loading,
  error,
  onClose,
  onEdit,
  onDelete,
  isDeleting,
  allLabels,
  appliedLabelIds,
  onLabelsChange,
}: {
  contact: ContactRow;
  detail: ContactDetail | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  isDeleting: boolean;
  allLabels: ConversationLabel[];
  appliedLabelIds: string[];
  onLabelsChange: (labelIds: string[]) => void;
}) {
  const name = displayName(contact);
  const company = companyOf(contact);
  const ch = channelStyle(contact.channel);
  const location =
    contact.country?.trim() ||
    (contact.countryCode ? contact.countryCode : "") ||
    "—";

  const threads = detail?.threads ?? [];
  const lastDiscussion = detail?.lastDiscussion ?? null;

  const [labelError, setLabelError] = useState<string | null>(null);
  const [isSavingLabel, startSaveLabel] = useTransition();
  const [addOpen, setAddOpen] = useState(false);

  const labelById = useMemo(() => {
    const map = new Map<string, ConversationLabel>();
    for (const l of allLabels) map.set(l.id, l);
    return map;
  }, [allLabels]);

  const appliedLabels = appliedLabelIds
    .map((id) => labelById.get(id))
    .filter((l): l is ConversationLabel => Boolean(l));

  const availableToAdd = allLabels.filter(
    (l) => !appliedLabelIds.includes(l.id),
  );

  function applyLabel(labelId: string) {
    setLabelError(null);
    setAddOpen(false);
    startSaveLabel(async () => {
      const result = await applyLabelToContactAction(contact.id, labelId);
      if ("error" in result) {
        setLabelError(result.error);
        return;
      }
      onLabelsChange(result.labels);
    });
  }

  function removeLabel(labelId: string) {
    setLabelError(null);
    startSaveLabel(async () => {
      const result = await removeLabelFromContactAction(contact.id, labelId);
      if ("error" in result) {
        setLabelError(result.error);
        return;
      }
      onLabelsChange(result.labels);
    });
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-3.5 border-b border-border bg-surface-elevated px-5 pb-4 pt-[18px]">
        <div
          className={`avatar ${avatarColor(contact.id)}`}
          style={{ width: 46, height: 46, fontSize: 16, flexShrink: 0 }}
        >
          {initials(contact.name, name)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-[3px] font-display text-[17px] font-extrabold text-content-primary">{name}</div>
          <div className="flex items-center gap-[5px] text-[13.5px] text-content-muted">
            <i className="ti ti-building" style={{ fontSize: 13 }} />
            <span>{company || "—"}</span> &nbsp;·&nbsp;
            {contact.channel ? (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border bg-surface-input px-2 py-0.5 text-[11px] font-semibold text-content-medium">
                <i
                  className={`ti ${ch.icon}`}
                  style={{ fontSize: 11, color: ch.color }}
                />{" "}
                {ch.label}
              </span>
            ) : null}
          </div>
          {appliedLabels.length > 0 ? (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 5,
                marginTop: 8,
              }}
            >
              {appliedLabels.map((label) => (
                <LabelChip key={label.id} label={label} />
              ))}
            </div>
          ) : null}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="btn-secondary"
            title="Edit contact"
            onClick={onEdit}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 13,
              padding: "6px 12px",
            }}
          >
            <i className="ti ti-pencil" style={{ fontSize: 14 }} /> Edit
          </button>
          <button
            type="button"
            className="btn-secondary"
            title="Delete contact"
            onClick={onDelete}
            disabled={isDeleting}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 13,
              padding: "6px 12px",
              color: "var(--danger, #dc2626)",
            }}
          >
            <i className="ti ti-trash" style={{ fontSize: 14 }} /> Delete
          </button>
          <button type="button" className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface-input text-content-muted transition-all hover:border-[var(--accent)] hover:bg-[var(--accent-softest)] hover:text-[var(--accent)]" onClick={onClose}>
            <i className="ti ti-x" style={{ fontSize: 15 }} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* Labels */}
        <div className="border-b border-border px-5 py-[18px] last:border-b-0">
          <div className="mb-3 text-[10.5px] font-bold uppercase tracking-[0.09em] text-content-dim">Labels</div>
          {allLabels.length === 0 ? (
            <div className="px-0.5 py-1 text-[13px] text-content-muted">
              No labels yet — create them in Settings → Labels.
            </div>
          ) : (
            <>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 6,
                  alignItems: "center",
                }}
              >
                {appliedLabels.length === 0 ? (
                  <span
                    style={{ fontSize: 13, color: "var(--text-muted)" }}
                  >
                    No labels applied.
                  </span>
                ) : (
                  appliedLabels.map((label) => (
                    <LabelChip
                      key={label.id}
                      label={label}
                      onRemove={
                        isSavingLabel
                          ? undefined
                          : () => removeLabel(label.id)
                      }
                    />
                  ))
                )}

                <div style={{ position: "relative" }}>
                  <button
                    type="button"
                    className="flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-base text-content-medium transition-colors hover:bg-surface-hover hover:text-content-primary"
                    title="Add label"
                    disabled={isSavingLabel || availableToAdd.length === 0}
                    onClick={() => setAddOpen((v) => !v)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      width: "auto",
                      padding: "2px 8px",
                      fontSize: 12,
                      borderRadius: 999,
                    }}
                  >
                    <i className="ti ti-plus" style={{ fontSize: 12 }} />
                    Add label
                  </button>
                  {addOpen && availableToAdd.length > 0 ? (
                    <div
                      style={{
                        position: "absolute",
                        top: "calc(100% + 4px)",
                        left: 0,
                        zIndex: 10,
                        minWidth: 180,
                        maxHeight: 220,
                        overflowY: "auto",
                        background: "var(--card, #fff)",
                        border: "1px solid var(--border, #e5e7eb)",
                        borderRadius: 10,
                        boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
                        padding: 6,
                      }}
                    >
                      {availableToAdd.map((label) => (
                        <button
                          key={label.id}
                          type="button"
                          onClick={() => applyLabel(label.id)}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            width: "100%",
                            padding: "6px 8px",
                            border: "none",
                            background: "transparent",
                            cursor: "pointer",
                            borderRadius: 6,
                            fontSize: 13,
                            color: "var(--text-primary)",
                            textAlign: "left",
                          }}
                        >
                          <span
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: "50%",
                              background: label.color,
                              flexShrink: 0,
                            }}
                          />
                          {label.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
              {labelError ? (
                <div
                  className="px-0.5 py-1 text-[13px] text-content-muted"
                  style={{ marginTop: 8, color: "var(--danger, #dc2626)" }}
                >
                  {labelError}
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Contact Information */}
        <div className="border-b border-border px-5 py-[18px] last:border-b-0">
          <div className="mb-3 text-[10.5px] font-bold uppercase tracking-[0.09em] text-content-dim">Contact Information</div>
          <div className="mb-[9px] flex items-center gap-2.5 text-[13.5px] text-content-body last:mb-0 [&_i]:w-[18px] [&_i]:shrink-0 [&_i]:text-center [&_i]:text-[15px] [&_i]:text-content-dim">
            <i className="ti ti-mail" />
            <span>{contact.email || "—"}</span>
          </div>
          <div className="mb-[9px] flex items-center gap-2.5 text-[13.5px] text-content-body last:mb-0 [&_i]:w-[18px] [&_i]:shrink-0 [&_i]:text-center [&_i]:text-[15px] [&_i]:text-content-dim">
            <i className="ti ti-phone" />
            <span>
              {contact.phone
                ? `${contact.countryCode ? `${contact.countryCode} ` : ""}${contact.phone}`
                : "—"}
            </span>
          </div>
          <div className="mb-[9px] flex items-center gap-2.5 text-[13.5px] text-content-body last:mb-0 [&_i]:w-[18px] [&_i]:shrink-0 [&_i]:text-center [&_i]:text-[15px] [&_i]:text-content-dim">
            <i className="ti ti-map-pin" />
            <span>{location}</span>
          </div>
          <div className="mb-[9px] flex items-center gap-2.5 text-[13.5px] text-content-body last:mb-0 [&_i]:w-[18px] [&_i]:shrink-0 [&_i]:text-center [&_i]:text-[15px] [&_i]:text-content-dim">
            <i className="ti ti-building" />
            <span>{company || "—"}</span>
          </div>
          <div className="mb-[9px] flex items-center gap-2.5 text-[13.5px] text-content-body last:mb-0 [&_i]:w-[18px] [&_i]:shrink-0 [&_i]:text-center [&_i]:text-[15px] [&_i]:text-content-dim">
            <i className="ti ti-calendar" />
            <span>First contact: {fmtDate(contact.createdAt)}</span>
          </div>
        </div>

        {/* Activity Overview */}
        <div className="border-b border-border px-5 py-[18px] last:border-b-0">
          <div className="mb-3 text-[10.5px] font-bold uppercase tracking-[0.09em] text-content-dim">Activity Overview</div>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-[10px] border border-border bg-surface-body px-2.5 py-[11px] text-center">
              <div className="font-display text-xl font-extrabold text-content-primary">
                {detail ? detail.conversationCount : loading ? "…" : "—"}
              </div>
              <div className="mt-0.5 text-[10.5px] leading-tight text-content-muted">Conversations</div>
            </div>
            <div className="rounded-[10px] border border-border bg-surface-body px-2.5 py-[11px] text-center">
              <div className="font-display text-xl font-extrabold text-content-primary">—</div>
              <div className="mt-0.5 text-[10.5px] leading-tight text-content-muted">Avg Response</div>
            </div>
            <div className="rounded-[10px] border border-border bg-surface-body px-2.5 py-[11px] text-center">
              <div
                className="font-display text-xl font-extrabold text-content-primary"
                style={{ fontSize: 13, paddingTop: 4 }}
              >
                {fmtDate(contact.lastContactedAt)}
              </div>
              <div className="mt-0.5 text-[10.5px] leading-tight text-content-muted">Last Seen</div>
            </div>
          </div>
        </div>

        {/* Conversation History */}
        <div className="border-b border-border px-5 py-[18px] last:border-b-0">
          <div className="mb-3 text-[10.5px] font-bold uppercase tracking-[0.09em] text-content-dim">
            Conversation History ({threads.length})
          </div>
          {error ? (
            <div className="px-0.5 py-1 text-[13px] text-content-muted">{error}</div>
          ) : loading && !detail ? (
            <div className="px-0.5 py-1 text-[13px] text-content-muted">Loading…</div>
          ) : threads.length === 0 ? (
            <div className="px-0.5 py-1 text-[13px] text-content-muted">No conversations yet.</div>
          ) : (
            threads.map((thread: ContactConversationThread) => {
              const tch = channelStyle(thread.channel);
              return (
                <div key={thread.id} className="flex cursor-pointer items-start gap-2.5 border-b border-[var(--border-soft)] py-[11px] transition-opacity last:border-b-0 hover:opacity-80">
                  <div className="mt-px flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#1A4730]">
                    <i
                      className={`ti ${tch.icon}`}
                      style={{ color: tch.color, fontSize: 16 }}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 6,
                      }}
                    >
                      <div className="mb-[3px] overflow-hidden text-ellipsis whitespace-nowrap text-[13.5px] font-semibold text-content-primary">{thread.title}</div>
                      <div className="mt-px whitespace-nowrap text-[11px] text-content-muted">
                        {fmtDate(thread.createdAt)}
                      </div>
                    </div>
                    <div className="overflow-hidden text-ellipsis whitespace-nowrap text-[13px] text-content-muted">
                      {thread.preview || "No messages"}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Last Discussion */}
        {lastDiscussion ? (
          <div className="border-b border-border px-5 py-[18px] last:border-b-0">
            <div className="mb-3 text-[10.5px] font-bold uppercase tracking-[0.09em] text-content-dim" style={{ marginBottom: 14 }}>
              Last Discussion ·{" "}
              <span
                style={{
                  textTransform: "none",
                  fontWeight: 500,
                  color: "var(--text-muted)",
                }}
              >
                {fmtDateTime(lastDiscussion.date)}
              </span>
            </div>
            {lastDiscussion.messages.length === 0 ? (
              <div className="px-0.5 py-1 text-[13px] text-content-muted">No messages in this conversation.</div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {lastDiscussion.messages.map((m: ContactDiscussionMessage) => (
                  <div key={m.id}>
                    <div
                      className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[82%] px-3.5 py-2.5 text-[13.5px] leading-relaxed ${
                          m.direction === "out"
                            ? "rounded-[12px_4px_12px_12px] bg-[var(--accent)] text-[var(--accent-fg)]"
                            : "rounded-[4px_12px_12px_12px] border border-border bg-surface-elevated text-content-body"
                        }`}
                      >
                        {m.text}
                      </div>
                    </div>
                    <div className="mt-1 text-[10.5px] text-content-dim">
                      {fmtTime(m.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}

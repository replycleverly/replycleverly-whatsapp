"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { contacts } from "@/lib/db/schema";

import { cleanTagList, formatCsv, parseContactsCsv, type ImportRow } from "./csv";
import { requireWaAccess, type ActionResult } from "./guard";
import { normalizePhone, phoneKey } from "./phone";

const CONTACTS_PATH = "/dashboard/marketing/whatsapp/contacts";

export type ImportConsent = {
  /**
   * Treat rows with NO opt-in value as opted in. Only valid together with a
   * written `source`: the sender is stating that everyone in the file agreed.
   */
  allOptedIn: boolean;
  source: string;
  /**
   * Country code (digits, e.g. "974") for numbers in the file that don't have one.
   * Empty = every number must already be international.
   */
  defaultDial?: string;
  /**
   * List(s) to put EVERY contact in this file into (e.g. "Events contacts", "Leads").
   * Lists are tags: they are added on top of any tags the file already carries, and
   * existing contacts keep the lists they already have. At most 15 per import.
   */
  addTags?: string[];
};


export type ImportReport = {
  created: number;
  updated: number;
  optedIn: number;
  optedOut: number;
  notRecorded: number;
  skipped: { line: number; reason: string }[];
  skippedCount: number;
  /** Contacts who had opted out earlier are never silently opted back in. */
  keptOptedOut: number;
};

function parseDate(v: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Import contacts from CSV text. Server-side on purpose: the browser previews the
 * file, but the rows that are saved are the ones THIS function parses.
 */
export async function importContactsCsvAction(input: {
  csv: string;
  consent: ImportConsent;
}): Promise<ActionResult<{ report: ImportReport }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId } = g.ctx;

  const source = input.consent.source.trim();
  if (input.consent.allOptedIn && source.length < 3) {
    return { error: "Say where the consent came from (for example “Website sign-up form”). It's recorded against each contact." };
  }
  const parsed = parseContactsCsv(input.csv ?? "");
  if (parsed.fileError) return { error: parsed.fileError };
  if (parsed.rows.length === 0) return { error: "The file has no contact rows." };

  const report: ImportReport = {
    created: 0, updated: 0, optedIn: 0, optedOut: 0, notRecorded: 0,
    skipped: [], skippedCount: 0, keptOptedOut: 0,
  };
  const skip = (line: number, reason: string) => {
    report.skippedCount++;
    if (report.skipped.length < 25) report.skipped.push({ line, reason });
  };

  const addTags = cleanTagList(input.consent.addTags);
  const db = getDb();
  const existingRows = await db
    .select({
      id: contacts.id, phone: contacts.phone, name: contacts.name, email: contacts.email,
      tags: contacts.tags, metadata: contacts.metadata, status: contacts.waOptInStatus,
    })
    .from(contacts)
    .where(and(eq(contacts.teamId, teamId), eq(contacts.isDeleted, false)));
  const byPhone = new Map<string, (typeof existingRows)[number]>();
  const emails = new Set<string>();
  for (const r of existingRows) {
    const k = phoneKey(r.phone);
    if (k && !byPhone.has(k)) byPhone.set(k, r);
    if (r.email) emails.add(r.email.toLowerCase());
  }

  type Plan = { row: ImportRow; e164: string; digits: string; status: "opted_in" | "opted_out" | "unknown" };
  const plans: Plan[] = [];
  const seenInFile = new Set<string>();
  for (const row of parsed.rows) {
    const p = normalizePhone(row.phone, input.consent.defaultDial);
    if (!p.ok) { skip(row.line, p.error); continue; }
    if (seenInFile.has(p.digits)) { skip(row.line, "Same number appears earlier in the file."); continue; }
    seenInFile.add(p.digits);
    const status: Plan["status"] =
      row.optedIn === true ? "opted_in"
      : row.optedIn === false ? "opted_out"
      : input.consent.allOptedIn ? "opted_in" : "unknown";
    plans.push({ row, e164: p.e164, digits: p.digits, status });
  }

  const now = new Date();
  const toInsert: (typeof contacts.$inferInsert)[] = [];

  for (const p of plans) {
    const { row } = p;
    const ex = byPhone.get(p.digits);
    const optInAt = parseDate(row.optInDate) ?? now;
    const rowSource = row.optInSource ?? (input.consent.allOptedIn ? source : null) ?? "CSV import";

    if (!ex) {
      let email = row.email;
      if (email) {
        if (emails.has(email.toLowerCase())) email = null; // email already used by another contact
        else emails.add(email.toLowerCase());
      }
      toInsert.push({
        teamId,
        name: row.name,
        phone: p.e164,
        email,
        tags: cleanTagList([...row.tags, ...addTags], 60),
        metadata: { wa_custom: row.custom },
        waOptInStatus: p.status,
        waOptInAt: p.status === "opted_in" ? optInAt : null,
        waOptInSource: p.status === "unknown" ? null : rowSource,
        waOptedOutAt: p.status === "opted_out" ? now : null,
      });
      report.created++;
      continue;
    }

    // Existing contact: merge, never overwrite what is already there.
    const tags = cleanTagList([...(ex.tags ?? []), ...row.tags, ...addTags], 200);
    const meta = (ex.metadata && typeof ex.metadata === "object" ? ex.metadata : {}) as Record<string, unknown>;
    const wa = { ...((meta.wa_custom as Record<string, string> | undefined) ?? {}), ...row.custom };
    const patch: Partial<typeof contacts.$inferInsert> = {
      tags,
      metadata: { ...meta, wa_custom: wa },
      name: ex.name || row.name,
      updatedAt: now,
    };
    if (ex.status === "opted_out" && p.status === "opted_in") {
      // They told us to stop (or a team member recorded it). A CSV must not undo that.
      report.keptOptedOut++;
    } else if (p.status !== "unknown" && ex.status !== p.status) {
      patch.waOptInStatus = p.status;
      patch.waOptInAt = p.status === "opted_in" ? optInAt : null;
      patch.waOptInSource = rowSource;
      patch.waOptedOutAt = p.status === "opted_out" ? now : null;
    }
    await db.update(contacts).set(patch).where(and(eq(contacts.id, ex.id), eq(contacts.teamId, teamId)));
    report.updated++;
  }

  for (let i = 0; i < toInsert.length; i += 500) {
    await db.insert(contacts).values(toInsert.slice(i, i + 500));
  }

  for (const p of plans) {
    if (p.status === "opted_in") report.optedIn++;
    else if (p.status === "opted_out") report.optedOut++;
    else report.notRecorded++;
  }

  revalidatePath(CONTACTS_PATH);
  return { success: true, report };
}

/** Add one contact by hand. The opt-in choice is required - there is no default. */
export async function addWaContactAction(input: {
  name: string;
  phone: string;
  email?: string;
  tags: string[];
  optedIn: boolean | null;
  source: string;
  /** Country code for a number typed without one (see ImportConsent.defaultDial). */
  defaultDial?: string;
  /** Optional dates kept on the contact for reminders, e.g. { birthday: "1990-05-17" } (YYYY-MM-DD). */
  dates?: Record<string, string>;
}): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId } = g.ctx;

  const dates: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.dates ?? {})) {
    const val = (v ?? "").trim();
    if (!val) continue;
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(k) || !/^\d{4}-\d{2}-\d{2}$/.test(val) || Number.isNaN(Date.parse(val))) {
      return { error: "Enter the date as a real calendar date." };
    }
    dates[k] = val;
  }

  const p = normalizePhone(input.phone, input.defaultDial);
  if (!p.ok) return { error: p.error };
  if (input.optedIn === null) {
    return { error: "Choose whether this customer has agreed to receive WhatsApp marketing." };
  }
  const source = input.source.trim();
  if (input.optedIn && source.length < 3) {
    return { error: "Say how they agreed (for example “Asked in store” or “Website form”)." };
  }

  const db = getDb();
  const all = await db
    .select({ id: contacts.id, phone: contacts.phone, status: contacts.waOptInStatus })
    .from(contacts)
    .where(and(eq(contacts.teamId, teamId), eq(contacts.isDeleted, false)));
  const existing = all.find((r) => phoneKey(r.phone) === p.digits);
  if (existing) {
    return { error: "A contact with this number already exists. Find them in the list and change their opt-in there." };
  }

  const now = new Date();
  const email = input.email?.trim() || null;
  try {
    await db.insert(contacts).values({
      teamId,
      name: input.name.trim() || null,
      phone: p.e164,
      email,
      tags: [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))],
      waOptInStatus: input.optedIn ? "opted_in" : "opted_out",
      waOptInAt: input.optedIn ? now : null,
      waOptInSource: input.optedIn ? source : "Recorded as not agreed",
      waOptedOutAt: input.optedIn ? null : now,
      ...(Object.keys(dates).length ? { metadata: { wa_custom: dates } } : {}),
    });
  } catch {
    return { error: "Couldn't add the contact. If you entered an email, it may already belong to another contact." };
  }
  revalidatePath(CONTACTS_PATH);
  return { success: true };
}

/** Record an opt-in / opt-out for selected contacts (staff action, always sourced). */
export async function setOptInAction(input: {
  contactIds: string[];
  status: "opted_in" | "opted_out";
  source: string;
}): Promise<ActionResult<{ changed: number }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId } = g.ctx;
  const ids = [...new Set(input.contactIds)].slice(0, 5000);
  if (ids.length === 0) return { error: "Select at least one contact." };
  const source = input.source.trim();
  if (input.status === "opted_in" && source.length < 3) {
    return { error: "Say how they agreed (for example “Asked in store”). It's recorded for each contact." };
  }

  const db = getDb();
  const now = new Date();
  const res = await db
    .update(contacts)
    .set(
      input.status === "opted_in"
        ? { waOptInStatus: "opted_in", waOptInAt: now, waOptInSource: source, waOptedOutAt: null, updatedAt: now }
        : { waOptInStatus: "opted_out", waOptedOutAt: now, waOptInSource: source || "Opted out by a team member", updatedAt: now },
    )
    .where(and(eq(contacts.teamId, teamId), eq(contacts.isDeleted, false), inArray(contacts.id, ids)))
    .returning({ id: contacts.id });
  revalidatePath(CONTACTS_PATH);
  return { success: true, changed: res.length };
}

/** Add or remove one tag on selected contacts (tags are the segments). */
export async function tagContactsAction(input: {
  contactIds: string[];
  tag: string;
  mode: "add" | "remove";
}): Promise<ActionResult<{ changed: number }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId } = g.ctx;
  const tag = input.tag.trim().slice(0, 40);
  if (!tag) return { error: "Enter a tag name." };
  const ids = [...new Set(input.contactIds)].slice(0, 5000);
  if (ids.length === 0) return { error: "Select at least one contact." };

  const db = getDb();
  const rows = await db
    .select({ id: contacts.id, tags: contacts.tags })
    .from(contacts)
    .where(and(eq(contacts.teamId, teamId), eq(contacts.isDeleted, false), inArray(contacts.id, ids)));
  for (const r of rows) {
    const cur = r.tags ?? [];
    const next = input.mode === "add" ? [...new Set([...cur, tag])] : cur.filter((t) => t !== tag);
    await db.update(contacts).set({ tags: next, updatedAt: new Date() }).where(and(eq(contacts.id, r.id), eq(contacts.teamId, teamId)));
  }
  revalidatePath(CONTACTS_PATH);
  return { success: true, changed: rows.length };
}


/** Download the business's WhatsApp contacts (optionally only one opt-in status) as a CSV. */
export async function exportContactsCsvAction(input: {
  status?: "opted_in" | "opted_out" | "unknown";
}): Promise<ActionResult<{ csv: string; filename: string; rows: number }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const { teamId } = g.ctx;

  const rows = await getDb()
    .select({
      name: contacts.name, phone: contacts.phone, email: contacts.email, tags: contacts.tags,
      status: contacts.waOptInStatus, optInAt: contacts.waOptInAt, source: contacts.waOptInSource, optedOutAt: contacts.waOptedOutAt,
    })
    .from(contacts)
    .where(
      and(
        eq(contacts.teamId, teamId),
        eq(contacts.isDeleted, false),
        input.status ? eq(contacts.waOptInStatus, input.status) : undefined,
      ),
    )
    .orderBy(contacts.createdAt)
    .limit(100_000);

  const iso = (d: Date | null) => (d ? d.toISOString() : "");
  const headers = ["name", "phone", "email", "tags", "opted_in", "opt_in_date", "opt_in_source", "opted_out_date"];
  const csv = formatCsv(
    headers,
    rows.map((r) => [
      r.name, r.phone, r.email, (r.tags ?? []).join(";"),
      r.status === "opted_in" ? "yes" : r.status === "opted_out" ? "no" : "",
      iso(r.optInAt), r.source, iso(r.optedOutAt),
    ]),
    ["phone", "opt_in_date", "opted_out_date"],
  );
  const label = input.status === "opted_out" ? "unsubscribers" : input.status === "opted_in" ? "opted-in" : "contacts";
  return { success: true, csv, filename: `whatsapp-${label}.csv`, rows: rows.length };
}

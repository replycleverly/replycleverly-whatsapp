"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { contacts, conversationLabels } from "@/lib/db/schema";
import { getDashboardAuthSession } from "@/lib/auth/queries";
import { requireActionPermission } from "@/lib/access/route-guard";
import {
  getContactDetail,
  getContactsPage,
  type ContactDetail,
} from "@/lib/contacts/queries";
import type { ContactRow } from "@/lib/db/schema";
import { getTeamLabels } from "@/lib/labels/queries";
import type { ConversationLabel } from "@/lib/labels/types";

export type ContactActionResult = { success: true } | { error: string };

export type ContactsPageActionResult =
  | { items: ContactRow[]; nextCursor: string | null }
  | { error: string };

/**
 * Team-scoped "load more" for the Contacts page: returns the page after
 * `cursor` for the current search, both applied server-side (see
 * getContactsPage — cursor-based, not offset-based).
 */
export async function listContactsPageAction(input: {
  search?: string;
  cursor?: string | null;
}): Promise<ContactsPageActionResult> {
  const denied = await requireActionPermission("crm.view");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  const page = await getContactsPage(teamId, {
    search: input.search,
    cursor: input.cursor ?? null,
  });
  return { items: page.items, nextCursor: page.nextCursor };
}

export type ContactFormInput = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  countryCode?: string | null;
  country?: string | null;
  channel?: string | null;
  company?: string | null;
  notes?: string | null;
  tags?: string[];
  /**
   * Single label from the add/edit dialog's Label dropdown. `undefined` =
   * leave the contact's label set untouched; `null` = clear it; an id =
   * REPLACE the set with just that label (multi-label management lives in
   * the contact drawer).
   */
  labelId?: string | null;
};

async function resolveActiveTeamId(): Promise<string | null> {
  const auth = await getDashboardAuthSession();
  if (!auth) return null;
  return auth.teamState.initialSelectedTeamId ?? null;
}

function clean(value?: string | null): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length ? trimmed : null;
}

/** True when `labelId` is a usable label belonging to this team. */
async function labelBelongsToTeam(
  teamId: string,
  labelId: string,
): Promise<boolean> {
  const [label] = await getDb()
    .select({ id: conversationLabels.id })
    .from(conversationLabels)
    .where(
      and(
        eq(conversationLabels.id, labelId),
        eq(conversationLabels.teamId, teamId),
        eq(conversationLabels.isDeleted, false),
      ),
    )
    .limit(1);
  return Boolean(label);
}

export async function createContactAction(
  input: ContactFormInput,
): Promise<ContactActionResult> {
  const denied = await requireActionPermission("crm.manage");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  if (!clean(input.name) && !clean(input.email) && !clean(input.phone)) {
    return { error: "Enter at least a name, email, or phone." };
  }

  const company = clean(input.company);
  const metadata: Record<string, unknown> = {};
  if (company) metadata.company = company;

  const labelId = clean(input.labelId);
  if (labelId) {
    if (!(await labelBelongsToTeam(teamId, labelId))) {
      return { error: "Label not found." };
    }
    metadata.labels = [labelId];
  }

  const db = getDb();
  await db.insert(contacts).values({
    teamId,
    name: clean(input.name),
    email: clean(input.email),
    phone: clean(input.phone),
    countryCode: clean(input.countryCode),
    country: clean(input.country),
    channel: clean(input.channel),
    notes: clean(input.notes),
    tags: Array.isArray(input.tags) ? input.tags : [],
    metadata,
  });

  revalidatePath("/dashboard/contacts");
  return { success: true };
}

export type ContactImportRow = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
};

export type ContactImportResult =
  | { success: true; imported: number; skipped: number }
  | { error: string };

export async function importContactsAction(
  rows: ContactImportRow[],
): Promise<ContactImportResult> {
  const denied = await requireActionPermission("crm.manage");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  if (!Array.isArray(rows) || rows.length === 0) {
    return { error: "No rows to import." };
  }

  const db = getDb();

  try {
    // Existing emails in this team, used to dedupe within the import and against
    // already-stored contacts.
    const existingRows = await db
      .select({ email: contacts.email })
      .from(contacts)
      .where(and(eq(contacts.teamId, teamId), eq(contacts.isDeleted, false)));

    const seenEmails = new Set<string>();
    for (const row of existingRows) {
      const email = clean(row.email);
      if (email) seenEmails.add(email.toLowerCase());
    }

    const toInsert: Array<{
      teamId: string;
      name: string | null;
      email: string | null;
      phone: string | null;
      tags: string[];
      metadata: Record<string, unknown>;
    }> = [];
    let skipped = 0;

    for (const row of rows) {
      const name = clean(row.name);
      const email = clean(row.email);
      const phone = clean(row.phone);

      // Skip rows with neither email nor name.
      if (!email && !name) {
        skipped += 1;
        continue;
      }

      // Dedupe by email within the team (when an email is present).
      if (email) {
        const key = email.toLowerCase();
        if (seenEmails.has(key)) {
          skipped += 1;
          continue;
        }
        seenEmails.add(key);
      }

      toInsert.push({
        teamId,
        name,
        email,
        phone,
        tags: [],
        metadata: {},
      });
    }

    if (toInsert.length > 0) {
      await db.insert(contacts).values(toInsert);
    }

    revalidatePath("/dashboard/contacts");
    return { success: true, imported: toInsert.length, skipped };
  } catch {
    return { error: "Failed to import contacts." };
  }
}

export async function updateContactAction(
  contactId: string,
  input: ContactFormInput,
): Promise<ContactActionResult> {
  const denied = await requireActionPermission("crm.manage");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  const db = getDb();

  // Load existing metadata so company is merged in without clobbering labels or
  // any other stored metadata.
  const [contactRow] = await db
    .select({ metadata: contacts.metadata })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.teamId, teamId)))
    .limit(1);

  if (!contactRow) {
    return { error: "Contact not found." };
  }

  const existingMetadata: ContactMetadata =
    contactRow.metadata && typeof contactRow.metadata === "object"
      ? (contactRow.metadata as ContactMetadata)
      : {};

  const company = clean(input.company);
  const nextMetadata: ContactMetadata = { ...existingMetadata };
  if (company) {
    nextMetadata.company = company;
  } else {
    delete nextMetadata.company;
  }

  // Label dropdown (sent only when the user changed it): an id replaces the
  // label set with that one label, null clears it, undefined leaves it alone.
  if (input.labelId !== undefined) {
    const labelId = clean(input.labelId);
    if (labelId) {
      if (!(await labelBelongsToTeam(teamId, labelId))) {
        return { error: "Label not found." };
      }
      nextMetadata.labels = [labelId];
    } else {
      nextMetadata.labels = [];
    }
  }

  await db
    .update(contacts)
    .set({
      name: clean(input.name),
      email: clean(input.email),
      phone: clean(input.phone),
      countryCode: clean(input.countryCode),
      country: clean(input.country),
      channel: clean(input.channel),
      notes: clean(input.notes),
      ...(Array.isArray(input.tags) ? { tags: input.tags } : {}),
      metadata: nextMetadata,
      updatedAt: new Date(),
    })
    .where(and(eq(contacts.id, contactId), eq(contacts.teamId, teamId)));

  revalidatePath("/dashboard/contacts");
  return { success: true };
}

export type ContactDetailResult =
  | { detail: ContactDetail }
  | { error: string };

export async function getContactDetailAction(
  contactId: string,
): Promise<ContactDetailResult> {
  const denied = await requireActionPermission("crm.view");
  if (denied) return denied;

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  const detail = await getContactDetail(teamId, contactId);
  return { detail };
}

export async function deleteContactAction(
  contactId: string,
): Promise<ContactActionResult> {
  const denied = await requireActionPermission("crm.manage");
  if (denied) return denied;

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  const db = getDb();
  await db
    .update(contacts)
    .set({ isDeleted: true, deletedAt: new Date() })
    .where(and(eq(contacts.id, contactId), eq(contacts.teamId, teamId)));

  revalidatePath("/dashboard/contacts");
  return { success: true };
}

/* ── Labels on contacts (stored on contacts.metadata.labels) ─────────────── */

type ContactMetadata = Record<string, unknown> & {
  labels?: unknown;
  company?: string;
};

/** Read applied label ids from a contact's jsonb metadata. */
function readContactLabelIds(metadata: unknown): string[] {
  if (
    metadata &&
    typeof metadata === "object" &&
    Array.isArray((metadata as ContactMetadata).labels)
  ) {
    return ((metadata as ContactMetadata).labels as unknown[]).filter(
      (id): id is string => typeof id === "string",
    );
  }
  return [];
}

export type TeamLabelsResult =
  | { labels: ConversationLabel[] }
  | { error: string };

/** Team-scoped: load this team's labels for the Contacts (CRM) page. */
export async function getTeamLabelsForContactsAction(): Promise<TeamLabelsResult> {
  const denied = await requireActionPermission("crm.view");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  const labels = await getTeamLabels(teamId);
  return { labels };
}

export type ContactLabelsResult = { labels: string[] } | { error: string };

async function setContactLabelIds(
  teamId: string,
  contactId: string,
  labelIds: string[],
): Promise<ContactLabelsResult> {
  const db = getDb();

  const [contactRow] = await db
    .select({ metadata: contacts.metadata })
    .from(contacts)
    .where(
      and(
        eq(contacts.id, contactId),
        eq(contacts.teamId, teamId),
        eq(contacts.isDeleted, false),
      ),
    )
    .limit(1);

  if (!contactRow) {
    return { error: "Contact not found." };
  }

  const existingMetadata =
    contactRow.metadata && typeof contactRow.metadata === "object"
      ? (contactRow.metadata as ContactMetadata)
      : {};

  await db
    .update(contacts)
    .set({
      metadata: { ...existingMetadata, labels: labelIds },
      updatedAt: new Date(),
    })
    .where(and(eq(contacts.id, contactId), eq(contacts.teamId, teamId)));

  revalidatePath("/dashboard/contacts");
  return { labels: labelIds };
}

export async function applyLabelToContactAction(
  contactId: string,
  labelId: string,
): Promise<ContactLabelsResult> {
  const denied = await requireActionPermission("crm.manage");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  const db = getDb();

  // Ensure the label belongs to this team and is usable.
  const [label] = await db
    .select({ id: conversationLabels.id })
    .from(conversationLabels)
    .where(
      and(
        eq(conversationLabels.id, labelId),
        eq(conversationLabels.teamId, teamId),
        eq(conversationLabels.isDeleted, false),
      ),
    )
    .limit(1);

  if (!label) {
    return { error: "Label not found." };
  }

  const [contactRow] = await db
    .select({ metadata: contacts.metadata })
    .from(contacts)
    .where(
      and(
        eq(contacts.id, contactId),
        eq(contacts.teamId, teamId),
        eq(contacts.isDeleted, false),
      ),
    )
    .limit(1);

  if (!contactRow) {
    return { error: "Contact not found." };
  }

  const current = readContactLabelIds(contactRow.metadata);
  if (current.includes(labelId)) {
    return { labels: current };
  }

  return setContactLabelIds(teamId, contactId, [...current, labelId]);
}

export async function removeLabelFromContactAction(
  contactId: string,
  labelId: string,
): Promise<ContactLabelsResult> {
  const denied = await requireActionPermission("crm.manage");
  if (denied) return denied;

  if (!isDbConfigured()) return { error: "Database is not configured." };

  const teamId = await resolveActiveTeamId();
  if (!teamId) return { error: "Not authorized." };

  const db = getDb();
  const [contactRow] = await db
    .select({ metadata: contacts.metadata })
    .from(contacts)
    .where(
      and(
        eq(contacts.id, contactId),
        eq(contacts.teamId, teamId),
        eq(contacts.isDeleted, false),
      ),
    )
    .limit(1);

  if (!contactRow) {
    return { error: "Contact not found." };
  }

  const current = readContactLabelIds(contactRow.metadata);
  const next = current.filter((id) => id !== labelId);

  return setContactLabelIds(teamId, contactId, next);
}

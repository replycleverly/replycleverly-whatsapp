"use server";

import { and, eq } from "drizzle-orm";

import { assertPermissionSlug } from "@/lib/access/route-guard";
import { getDb, isDbConfigured } from "@/lib/db";
import { contacts, conversations } from "@/lib/db/schema";
import { validateRequestedTeamId } from "@/lib/team/validation";

export type SaveConversationContactInput = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
};

export type SaveConversationContactResult =
  | {
      ok: true;
      contactId: string;
      name: string | null;
      email: string | null;
      phone: string | null;
      verified: boolean;
    }
  | { ok: false; message: string; denied?: boolean };

function clean(value?: string | null): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length ? trimmed : null;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    (error as { code?: string }).code === "23505"
  );
}

/**
 * A verified contact is off-limits from this dialog, both ways round: its
 * details cannot be edited, and its email cannot be typed into another
 * conversation to adopt it. The badge means the tenant's own server vouched
 * for the identity over HMAC (workers/rc-widget-websocket/utils/identity.ts);
 * an agent typing the address proves nothing, so allowing either would let a
 * visitor wear a verified customer's badge — and the plain UPDATE below would
 * overwrite the server-vouched name/phone with whatever is in the form.
 *
 * The UI disables the pencil for these conversations; this is the check that
 * actually enforces it (the server action is callable directly).
 */
const VERIFIED_CONTACT_LOCKED_MESSAGE =
  "This customer's identity was confirmed by your website, so their details can't be edited here. Update them in your own system instead.";

const VERIFIED_EMAIL_TAKEN_MESSAGE =
  "That email belongs to a customer whose identity was confirmed by your website. It can't be linked to this conversation by hand.";

/**
 * Persist the conversation's contact details from the chat sidebar edit
 * dialog. Updates the linked contact when one exists; otherwise reuses the
 * team's contact with the same email (so an agent typing a known address
 * doesn't fork a duplicate) or creates a fresh contact, then attaches it to
 * the conversation.
 *
 * Verified contacts are rejected outright — see the note above.
 */
export async function saveConversationContact(
  teamId: string,
  conversationId: string,
  input: SaveConversationContactInput,
): Promise<SaveConversationContactResult> {
  await assertPermissionSlug("conversations.manage");

  if (!isDbConfigured()) {
    return { ok: false, message: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return { ok: false, message: teamScope.error, denied: true };
  }

  const name = clean(input.name);
  const email = clean(input.email);
  const phone = clean(input.phone);
  if (!name && !email && !phone) {
    return { ok: false, message: "Enter a name, email, or phone." };
  }

  const db = getDb();

  const [conversationRow] = await db
    .select({ id: conversations.id, contactId: conversations.contactId })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.teamId, teamScope.teamId),
      ),
    )
    .limit(1);

  if (!conversationRow) {
    return { ok: false, message: "Conversation not found." };
  }

  try {
    let contactId = conversationRow.contactId;

    if (contactId) {
      const [current] = await db
        .select({ identityVerified: contacts.identityVerified })
        .from(contacts)
        .where(
          and(
            eq(contacts.id, contactId),
            eq(contacts.teamId, teamScope.teamId),
          ),
        )
        .limit(1);
      if (current?.identityVerified) {
        return { ok: false, message: VERIFIED_CONTACT_LOCKED_MESSAGE };
      }
    }

    if (email) {
      // The team's existing contact for this email, if any. Checked whether or
      // not the conversation already has a contact: without a contact it is the
      // one we would adopt, and with one it is the row the email would collide
      // with. Either way a verified match is refused — that badge is not
      // something an agent hands out by typing an address (the unique index
      // would reject the collision case too, but as a 23505, not an answer).
      const [existing] = await db
        .select({
          id: contacts.id,
          identityVerified: contacts.identityVerified,
        })
        .from(contacts)
        .where(
          and(
            eq(contacts.teamId, teamScope.teamId),
            eq(contacts.email, email),
            eq(contacts.isDeleted, false),
          ),
        )
        .limit(1);
      if (existing?.identityVerified) {
        return { ok: false, message: VERIFIED_EMAIL_TAKEN_MESSAGE };
      }
      // Reuse it instead of forking a duplicate.
      contactId ??= existing?.id ?? null;
    }

    if (contactId) {
      await db
        .update(contacts)
        .set({ name, email, phone, updatedAt: new Date() })
        .where(
          and(eq(contacts.id, contactId), eq(contacts.teamId, teamScope.teamId)),
        );
    } else {
      const [created] = await db
        .insert(contacts)
        .values({ teamId: teamScope.teamId, name, email, phone })
        .returning({ id: contacts.id });
      if (!created?.id) {
        return { ok: false, message: "Failed to create the contact." };
      }
      contactId = created.id;
    }

    if (contactId !== conversationRow.contactId) {
      await db
        .update(conversations)
        .set({ contactId, updatedAt: new Date() })
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.teamId, teamScope.teamId),
          ),
        );
    }

    const [saved] = await db
      .select({
        name: contacts.name,
        email: contacts.email,
        phone: contacts.phone,
        identityVerified: contacts.identityVerified,
      })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .limit(1);

    return {
      ok: true,
      contactId,
      name: saved?.name ?? name,
      email: saved?.email ?? email,
      phone: saved?.phone ?? phone,
      verified: saved?.identityVerified ?? false,
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return {
        ok: false,
        message: "Another contact in this team already uses that email.",
      };
    }
    console.error("[conversations] Failed to save contact", error);
    return { ok: false, message: "Failed to save the contact." };
  }
}

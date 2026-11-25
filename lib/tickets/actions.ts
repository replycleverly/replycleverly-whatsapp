"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import {
  tickets,
  ticketComments,
  ticketClosingReasons,
  contacts,
  teams,
} from "@/lib/db/schema";
import { resolveActiveContext } from "@/lib/dashboard/active-team";
import {
  assertPermissionSlug,
  requireActionPermission,
} from "@/lib/access/route-guard";
import {
  renderEmailTemplate,
  templateBodyToHtml,
} from "@/lib/customer-service/email-templates";
import { getCustomerServiceConfig } from "@/lib/customer-service/queries";
import { getIntegrationsStatus } from "@/lib/integrations/queries";
import { sendTeamEmail } from "@/lib/email/send";
import { sendSupportNotification } from "@/lib/support/notify";
import { uploadR2Object, publicUrlForObjectKey } from "@/lib/storage/r2";
import { getClientInfo } from "@/lib/request/client-info";
import { getTeamTicketClosingReasons } from "@/lib/ticket-closing-reasons/queries";
import { dispatchWebhookEventByTeam } from "@/lib/integrations/dispatch";
import { setTicketAuditContext } from "@/lib/tickets/audit";
import { requestTicketCsat } from "@/lib/tickets/csat";
import { sendQuestionnaireAfterTicketClosed } from "@/lib/questionnaires/invitations";
import {
  findOpenTicketForConversation,
  isOneOpenTicketConflict,
  oneOpenTicketMessage,
} from "@/lib/tickets/open-ticket";
import type { TicketClosingReason } from "@/lib/ticket-closing-reasons/types";
import {
  checkTicketCreationGate,
  getTicketCreationState,
} from "./eligibility";
import { TICKETS_PLATFORM_DISABLED_REASON } from "./eligibility-copy";
import {
  getTicketDetail,
  getTeamName,
  type TicketDetail,
} from "./queries";

export type ActionResult = { success: true; id?: string } | { error: string };

/** An image attachment persisted on a manually-created ticket's metadata. */
export type TicketAttachmentInput = {
  name: string;
  url: string;
  mime: string;
};

export type UploadTicketImageResult =
  | { ok: true; url: string; name: string; mime: string }
  | { ok: false; error: string };

/** Max image attachments allowed per manually-created ticket. */
const MAX_TICKET_ATTACHMENTS = 5;
const MAX_TICKET_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_TICKET_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

function sanitizeAttachmentName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120) || "image"
  );
}

/**
 * Team-scoped upload of a single ticket image to R2. Validates type + size,
 * stores under `tickets/<teamId>/<uuid>-<name>`, and returns its public URL.
 * Honest about failures (missing R2 config / unconfigured public base URL) so
 * the dialog can surface them inline without crashing ticket creation.
 */
export async function uploadTicketImageAction(
  formData: FormData,
): Promise<UploadTicketImageResult> {
  await assertPermissionSlug("tickets.manage");

  const ctx = await resolveActiveContext();
  if (!ctx) return { ok: false, error: "Not authorized." };

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, error: "No image was provided." };
  }
  if (file.size === 0) {
    return { ok: false, error: "The selected image is empty." };
  }
  if (file.size > MAX_TICKET_IMAGE_BYTES) {
    return { ok: false, error: "Images must be 5 MB or smaller." };
  }
  if (!ALLOWED_TICKET_IMAGE_TYPES.has(file.type)) {
    return { ok: false, error: "Images must be PNG, JPEG, WebP, or GIF." };
  }

  const objectKey = `tickets/${ctx.teamId}/${crypto.randomUUID()}-${sanitizeAttachmentName(
    file.name,
  )}`;
  const buffer = await file.arrayBuffer();
  const result = await uploadR2Object(
    objectKey,
    buffer,
    file.type || "application/octet-stream",
  );
  if (!result.ok) {
    return { ok: false, error: result.error };
  }

  const url = publicUrlForObjectKey(objectKey);
  if (!url) {
    return {
      ok: false,
      error: "Image storage is not fully configured (no public URL).",
    };
  }

  return { ok: true, url, name: file.name, mime: file.type };
}

/** An email template selectable in the close form. id maps to the CS config. */
export type CloseEmailTemplateOption = {
  id: string;
  name: string;
  subject: string;
  body: string;
};

export type CloseFormData = {
  closingReasons: TicketClosingReason[];
  emailTemplates: CloseEmailTemplateOption[];
  smtpConfigured: boolean;
};

type TicketStatus = "OPEN" | "PENDING" | "RESOLVED" | "CLOSED";
type TicketPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

function clean(v?: string | null): string | null {
  const t = (v ?? "").trim();
  return t.length ? t : null;
}

/**
 * Find an existing team contact (matched by email, case-insensitive) or create a
 * new one from the supplied customer fields. Returns null when there is nothing
 * meaningful to link (no name/email/phone) so the ticket is simply unassigned.
 */
async function linkOrCreateContact(
  teamId: string,
  customer: { name: string | null; email: string | null; phone: string | null },
): Promise<string | null> {
  const name = clean(customer.name);
  const email = clean(customer.email);
  const phone = clean(customer.phone);
  if (!name && !email && !phone) return null;

  const db = getDb();

  if (email) {
    const [existing] = await db
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.teamId, teamId),
          eq(contacts.email, email),
          eq(contacts.isDeleted, false),
        ),
      )
      .limit(1);
    if (existing) {
      // Backfill any newly provided name/phone without clobbering existing data.
      await db
        .update(contacts)
        .set({
          ...(name ? { name } : {}),
          ...(phone ? { phone } : {}),
          updatedAt: new Date(),
        })
        .where(eq(contacts.id, existing.id));
      return existing.id;
    }
  }

  const [created] = await db
    .insert(contacts)
    .values({ teamId, name, email, phone })
    .returning({ id: contacts.id });
  return created?.id ?? null;
}

/**
 * Current ticket-creation switches for the active business, for surfaces that
 * load client-side (the Customer Service wizard). Display only — the writes
 * and createTicketAction re-check on their own.
 */
export async function getTicketCreationStateAction(): Promise<
  | {
      isTicketsEnabled: boolean;
      platformEnabled: boolean;
      canManage: boolean;
    }
  | { error: string }
> {
  const denied = await requireActionPermission("tickets.view");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };

  const [state, manage] = await Promise.all([
    getTicketCreationState(ctx.teamId),
    requireActionPermission("tickets.manage"),
  ]);
  return {
    isTicketsEnabled: state.isTicketsEnabled,
    platformEnabled: state.platformEnabled,
    canManage: !manage,
  };
}

/**
 * The business's own "Create tickets" switch (`teams.is_tickets_enabled`).
 * Turning it OFF is always allowed; ON is refused while the platform switch is
 * off, since it would change nothing and read as if it had worked.
 */
export async function setTicketsEnabledAction(
  enabled: boolean,
): Promise<ActionResult> {
  const denied = await requireActionPermission("tickets.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  if (!isDbConfigured()) return { error: "Database is not configured." };

  if (enabled) {
    const { platformEnabled } = await getTicketCreationState(ctx.teamId);
    if (!platformEnabled) return { error: TICKETS_PLATFORM_DISABLED_REASON };
  }

  await getDb()
    .update(teams)
    .set({ isTicketsEnabled: enabled })
    .where(eq(teams.id, ctx.teamId));

  revalidatePath("/dashboard/tickets");
  revalidatePath("/dashboard/conversations/all");
  return { success: true };
}

export async function createTicketAction(input: {
  subject: string;
  description?: string | null;
  priority?: TicketPriority;
  contactId?: string | null;
  conversationId?: string | null;
  source?: string | null;
  channel?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  attachments?: TicketAttachmentInput[];
}): Promise<ActionResult> {
  const denied = await requireActionPermission("tickets.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  if (!isDbConfigured()) return { error: "Database is not configured." };
  if (!clean(input.subject)) return { error: "Subject is required." };

  // The business/platform ticket switches. The Help Center's request to
  // ReplyCleverly support is the business writing to US, not a customer ticket,
  // so turning customer ticketing off must not cut that line.
  if (clean(input.source) !== "help-center") {
    const gate = await checkTicketCreationGate(ctx.teamId);
    if (!gate.allowed) return { error: gate.reason };
  }

  // One open ticket per conversation, whoever raises it. The database index is
  // the guarantee; this is the same rule answered with a reason instead of an
  // error, and it runs before the contact is linked or created.
  if (input.conversationId) {
    const open = await findOpenTicketForConversation(
      ctx.teamId,
      input.conversationId,
    );
    if (open) return { error: oneOpenTicketMessage(open.reference) };
  }

  const customer = {
    name: clean(input.customerName),
    email: clean(input.customerEmail),
    phone: clean(input.customerPhone),
  };

  // Prefer an explicit contactId; otherwise link/create from the customer fields.
  const contactId =
    input.contactId ??
    (await linkOrCreateContact(ctx.teamId, customer));

  // Always keep a copy of the entered customer details in metadata so the detail
  // drawer's Customer card can show them even if the contact link is unavailable.
  const metadata: Record<string, unknown> = {};
  if (customer.name || customer.email || customer.phone) {
    metadata.customer = {
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
    };
  }

  // Persist any uploaded image attachments (already in R2) directly on the
  // ticket. Cap at MAX_TICKET_ATTACHMENTS and only keep well-formed entries.
  const attachments = (input.attachments ?? [])
    .filter(
      (a): a is TicketAttachmentInput =>
        typeof a?.url === "string" && a.url.trim().length > 0,
    )
    .slice(0, MAX_TICKET_ATTACHMENTS)
    .map((a) => ({
      name: clean(a.name) ?? "image",
      url: a.url.trim(),
      mime: clean(a.mime) ?? "image/*",
    }));
  if (attachments.length) {
    metadata.attachments = attachments;
  }

  const db = getDb();
  const clientInfo = await getClientInfo();

  // Reference numbering and the "created" timeline event are handled by DB
  // triggers (trg_tickets_set_reference / trg_tickets_log_creation); the
  // audit context attributes the trigger-written event to this agent.
  const row = await db
    .transaction(async (tx) => {
    await setTicketAuditContext(tx, {
      actorId: ctx.agentId,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    const [inserted] = await tx
      .insert(tickets)
      .values({
        teamId: ctx.teamId,
        subject: input.subject.trim(),
        description: clean(input.description),
        priority: input.priority ?? "MEDIUM",
        status: "OPEN",
        contactId,
        conversationId: input.conversationId ?? null,
        source: clean(input.source) ?? "manual",
        channel: clean(input.channel),
        ...(Object.keys(metadata).length ? { metadata } : {}),
      })
      .returning({ id: tickets.id, reference: tickets.reference });

    return inserted;
    })
    .catch(async (error: unknown) => {
      // Lost a race with another writer opening a ticket for this conversation.
      if (isOneOpenTicketConflict(error) && input.conversationId) {
        const open = await findOpenTicketForConversation(
          ctx.teamId,
          input.conversationId,
        );
        return { conflict: oneOpenTicketMessage(open?.reference ?? null) };
      }
      throw error;
    });
  if (row && "conflict" in row) return { error: row.conflict };

  // Help Center "Raise a Ticket" → also email the ReplyCleverly support inbox
  // (support@replycleverly.com) so the platform team is notified. Best-effort:
  // never blocks ticket creation. Sent after the transaction commits so we
  // never email for a ticket that ended up rolled back.
  if (clean(input.source) === "help-center") {
    void sendSupportNotification(
      {
        subject: input.subject.trim(),
        message: clean(input.description) ?? "(no description provided)",
        fromName: customer.name,
        fromEmail: customer.email,
      },
      { teamId: ctx.teamId, ticketId: row?.id ?? null },
    );
  }

  if (row?.id) {
    void dispatchWebhookEventByTeam(ctx.teamId, "ticket.created", {
      ticketId: row.id,
      reference: row.reference ?? "",
      subject: input.subject.trim(),
      status: "OPEN",
      priority: input.priority ?? "MEDIUM",
      source: clean(input.source) ?? "manual",
      contactId,
      conversationId: input.conversationId ?? null,
    });
  }

  revalidatePath("/dashboard/tickets");
  return { success: true, id: row?.id };
}

export async function updateTicketAction(
  ticketId: string,
  input: {
    status?: TicketStatus;
    priority?: TicketPriority;
    assignedAgentId?: string | null;
    subject?: string;
    description?: string | null;
  },
): Promise<ActionResult> {
  const denied = await requireActionPermission("tickets.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };

  const db = getDb();
  const clientInfo = await getClientInfo();

  // Moving a ticket to OPEN/PENDING (a reopen) must not leave its conversation
  // with two open tickets. Judged against the OTHER tickets, so switching an
  // open ticket between OPEN and PENDING is never refused.
  if (input.status === "OPEN" || input.status === "PENDING") {
    const [current] = await db
      .select({ conversationId: tickets.conversationId })
      .from(tickets)
      .where(and(eq(tickets.id, ticketId), eq(tickets.teamId, ctx.teamId)))
      .limit(1);
    if (current?.conversationId) {
      const other = await findOpenTicketForConversation(
        ctx.teamId,
        current.conversationId,
        { exceptTicketId: ticketId },
      );
      if (other) return { error: oneOpenTicketMessage(other.reference) };
    }
  }

  // Status / priority / assignment changes are logged by the DB trigger
  // (trg_tickets_log_changes) — only when the value actually changed.
  const conflicted = await db.transaction(async (tx) => {
    await setTicketAuditContext(tx, {
      actorId: ctx.agentId,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await tx
      .update(tickets)
      .set({
        ...(input.status ? { status: input.status } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
        ...(input.assignedAgentId !== undefined
          ? { assignedAgentId: input.assignedAgentId }
          : {}),
        ...(input.subject ? { subject: input.subject.trim() } : {}),
        ...(input.description !== undefined
          ? { description: clean(input.description) }
          : {}),
        ...(input.status === "RESOLVED" || input.status === "CLOSED"
          ? { resolvedAt: new Date() }
          : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(tickets.id, ticketId), eq(tickets.teamId, ctx.teamId)));
  }).then(
    () => false,
    (error: unknown) => {
      // Lost a race with another writer reopening/opening a ticket here.
      if (isOneOpenTicketConflict(error)) return true;
      throw error;
    },
  );
  if (conflicted) return { error: oneOpenTicketMessage(null) };

  void dispatchWebhookEventByTeam(ctx.teamId, "ticket.updated", {
    ticketId,
    ...(input.status ? { status: input.status } : {}),
    ...(input.priority ? { priority: input.priority } : {}),
    ...(input.assignedAgentId !== undefined
      ? { assignedAgentId: input.assignedAgentId }
      : {}),
    ...(input.subject ? { subject: input.subject.trim() } : {}),
  });

  // Ticket CSAT email — fire once when a ticket first becomes RESOLVED/CLOSED.
  // Best-effort and idempotent (requestTicketCsat only sends when csat_status is
  // NULL), so it never blocks or double-sends on repeated status writes.
  if (input.status === "RESOLVED" || input.status === "CLOSED") {
    void requestTicketCsat(ctx.teamId, ticketId);
    // Questionnaire email (Questionnaires → Automatic sending), alongside the
    // CSAT email, never instead of it. Once per ticket (a partial unique
    // index); after() so it finishes after the response without delaying it.
    const teamId = ctx.teamId;
    after(() => sendQuestionnaireAfterTicketClosed(teamId, ticketId));
  }

  revalidatePath("/dashboard/tickets");
  return { success: true };
}

export async function addTicketCommentAction(
  ticketId: string,
  body: string,
  isInternal = false,
): Promise<ActionResult> {
  const denied = await requireActionPermission("tickets.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  if (!clean(body)) return { error: "Comment cannot be empty." };

  const db = getDb();
  const clientInfo = await getClientInfo();

  // The timeline "comment added" event is logged by the DB trigger
  // (trg_ticket_comments_log).
  const owned = await db.transaction(async (tx) => {
    // Ensure the ticket belongs to the active team before commenting.
    const [owned] = await tx
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.id, ticketId), eq(tickets.teamId, ctx.teamId)))
      .limit(1);
    if (!owned) return null;

    await setTicketAuditContext(tx, {
      actorId: ctx.agentId,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await tx.insert(ticketComments).values({
      ticketId,
      authorId: ctx.agentId,
      authorType: "agent",
      body: body.trim(),
      isInternal,
    });
    await tx
      .update(tickets)
      .set({ updatedAt: new Date() })
      .where(eq(tickets.id, ticketId));

    return owned;
  });
  if (!owned) return { error: "Ticket not found." };

  revalidatePath("/dashboard/tickets");
  return { success: true };
}

export async function deleteTicketAction(
  ticketId: string,
): Promise<ActionResult> {
  const denied = await requireActionPermission("tickets.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  const db = getDb();
  const clientInfo = await getClientInfo();
  // Soft delete is logged by the DB trigger (trg_tickets_log_changes); the
  // transaction exists so the audit context reaches that trigger.
  await db.transaction(async (tx) => {
    await setTicketAuditContext(tx, {
      actorId: ctx.agentId,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });
    await tx
      .update(tickets)
      .set({ isDeleted: true, deletedAt: new Date() })
      .where(and(eq(tickets.id, ticketId), eq(tickets.teamId, ctx.teamId)));
  });
  revalidatePath("/dashboard/tickets");
  return { success: true };
}

export async function getTicketDetailAction(
  ticketId: string,
): Promise<TicketDetail | { error: string }> {
  const denied = await requireActionPermission("tickets.view");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  const detail = await getTicketDetail(ctx.teamId, ticketId);
  if (!detail) return { error: "Ticket not found." };
  return detail;
}

/**
 * Load the close-form options for the active business: closing reasons and the
 * enabled Customer Service email templates (Ticket Resolved / Could Not Reach /
 * any enabled custom templates). Also reports whether SMTP is configured so the
 * UI can be honest about whether an email will actually be sent.
 */
export async function getCloseFormDataAction(): Promise<
  CloseFormData | { error: string }
> {
  const denied = await requireActionPermission("tickets.view");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };

  const [configResult, integrations, closingReasons] = await Promise.all([
    getCustomerServiceConfig(ctx.teamId),
    getIntegrationsStatus(),
    getTeamTicketClosingReasons(ctx.teamId),
  ]);

  const templates: CloseEmailTemplateOption[] = [];
  if (!("message" in configResult)) {
    const t = configResult.config.emailTemplates;
    if (t.ticketResolved.enabled) {
      templates.push({
        id: "ticketResolved",
        name: "Ticket Resolved",
        subject: t.ticketResolved.subject,
        body: t.ticketResolved.body,
      });
    }
    if (t.couldNotReach.enabled) {
      templates.push({
        id: "couldNotReach",
        name: "Could Not Reach",
        subject: t.couldNotReach.subject,
        body: t.couldNotReach.body,
      });
    }
    t.customTemplates.forEach((tpl, idx) => {
      if (tpl.enabled && tpl.subject.trim().length > 0) {
        templates.push({
          id: `custom:${idx}`,
          name: tpl.name.trim() || "Untitled template",
          subject: tpl.subject,
          body: tpl.body,
        });
      }
    });
  }

  return {
    closingReasons,
    emailTemplates: templates,
    smtpConfigured: integrations.smtpConfigured,
  };
}

export async function closeTicketAction(
  ticketId: string,
  input: {
    closingReasonId: string;
    emailTemplateId?: string | null;
    noteToCustomer?: string | null;
    internalNote?: string | null;
  },
): Promise<ActionResult> {
  const denied = await requireActionPermission("tickets.manage");
  if (denied) return denied;

  const ctx = await resolveActiveContext();
  if (!ctx) return { error: "Not authorized." };
  if (!isDbConfigured()) return { error: "Database is not configured." };
  const closingReasonId = clean(input.closingReasonId);
  if (!closingReasonId) return { error: "A closing reason is required." };

  const db = getDb();
  const [reasonRow] = await db
    .select({
      id: ticketClosingReasons.id,
      label: ticketClosingReasons.label,
    })
    .from(ticketClosingReasons)
    .where(
      and(
        eq(ticketClosingReasons.id, closingReasonId),
        eq(ticketClosingReasons.teamId, ctx.teamId),
        eq(ticketClosingReasons.isDeleted, false),
      ),
    )
    .limit(1);
  if (!reasonRow) return { error: "Closing reason not found." };
  const reason = reasonRow.label;

  // Which email to send when closing: only an explicit agent choice. Closing
  // reasons no longer auto-send the "Ticket Resolved" email. getCloseFormDataAction
  // only surfaces ENABLED templates, so a disabled template is skipped below.
  const emailTemplateId = clean(input.emailTemplateId) ?? null;

  const detail = await getTicketDetail(ctx.teamId, ticketId);
  if (!detail) return { error: "Ticket not found." };

  const noteToCustomer = clean(input.noteToCustomer);
  const internalNote = clean(input.internalNote);

  // Resolve the chosen email template (if any) and render its content so the
  // resolution email is persisted and viewable even when SMTP is unavailable.
  let emailSubject: string | null = null;
  let emailBody: string | null = null;
  let emailSent = false;
  let emailError: string | null = null;

  if (emailTemplateId) {
    const [formData, teamName] = await Promise.all([
      getCloseFormDataAction(),
      getTeamName(ctx.teamId),
    ]);
    if (!("error" in formData)) {
      const tpl = formData.emailTemplates.find(
        (t) => t.id === emailTemplateId,
      );
      const recipient = detail.customer.email;
      if (tpl && recipient) {
        const vars = {
          ticketId: detail.ticket.reference ?? detail.ticket.id,
          customerName:
            (detail.customer.name ?? "").split(" ")[0]?.trim() || "there",
          supportTeamName: teamName ?? "Support Team",
          resolutionNote: noteToCustomer ?? "",
        };
        emailSubject = renderEmailTemplate(tpl.subject, vars);
        emailBody = renderEmailTemplate(tpl.body, vars);

        // Really send via the business's own SMTP. sendTeamEmail itself skips
        // (returns sent:false, error:"SMTP not configured") when the business
        // has no SMTP configured, so closing the ticket always succeeds.
        const sendResult = await sendTeamEmail(
          ctx.teamId,
          {
            to: recipient,
            subject: emailSubject,
            text: emailBody,
            html: templateBodyToHtml(emailBody),
          },
          { kind: "ticket_closed", ticketId },
        );
        emailSent = sendResult.sent;
        emailError = sendResult.sent ? null : sendResult.error ?? "Send failed.";
      }
    }
  }

  const existingMetadata =
    detail.ticket.metadata && typeof detail.ticket.metadata === "object"
      ? (detail.ticket.metadata as Record<string, unknown>)
      : {};

  const metadata: Record<string, unknown> = {
    ...existingMetadata,
    closingReason: reason,
    noteToCustomer: noteToCustomer,
    internalNote: internalNote,
    closingEmailSubject: emailSubject,
    closingEmailBody: emailBody,
    closingEmailSent: emailSent,
    closingEmailError: emailError,
  };

  const clientInfo = await getClientInfo();

  // The "closed" timeline event (with the closing reason) is logged by the
  // DB trigger (trg_tickets_log_changes) when status moves to CLOSED.
  await db.transaction(async (tx) => {
    await setTicketAuditContext(tx, {
      actorId: ctx.agentId,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await tx
      .update(tickets)
      .set({
        status: "CLOSED",
        resolvedAt: new Date(),
        closingReasonId: reasonRow.id,
        metadata,
        updatedAt: new Date(),
      })
      .where(and(eq(tickets.id, ticketId), eq(tickets.teamId, ctx.teamId)));

    if (internalNote) {
      await tx.insert(ticketComments).values({
        ticketId,
        authorId: ctx.agentId,
        authorType: "agent",
        body: internalNote,
        isInternal: true,
      });
    }
  });

  void dispatchWebhookEventByTeam(ctx.teamId, "ticket.updated", {
    ticketId,
    status: "CLOSED",
    closingReason: reason,
  });

  // Ticket CSAT email — same one-shot fire as updateTicketAction (guarded by
  // csat_status IS NULL inside requestTicketCsat).
  void requestTicketCsat(ctx.teamId, ticketId);
  // Questionnaire email — same one-shot rule as in updateTicketAction.
  const teamId = ctx.teamId;
  after(() => sendQuestionnaireAfterTicketClosed(teamId, ticketId));

  revalidatePath("/dashboard/tickets");
  return { success: true };
}


"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { campaigns, waTemplates } from "@/lib/db/schema";

import { resolveWhatsAppConnection } from "./connection";
import { toFormPayload } from "./form-payload";
import { requireWaAccess, type ActionResult } from "./guard";
import {
  createTemplate,
  deleteTemplate,
  editTemplate,
  listTemplates,
  MetaApiError,
  templateErrorMessage,
} from "./meta-client";
import {
  buildCreateTemplateBody,
  buildMetaComponents,
  isValidTemplateName,
  validateTemplateForm,
  type WaTemplateForm,
} from "./template-schema";
import {
  humanizeRejection,
  isEditableOnMeta,
  normalizeLanguageCode,
} from "./template-status";

const TEMPLATES_PATH = "/dashboard/marketing/whatsapp/templates";

function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "23505" || err?.cause?.code === "23505";
}

/** Form as stored: no preview blobs, trimmed text, samples kept in step with the body. */
function cleanForm(f: WaTemplateForm): WaTemplateForm {
  return {
    ...f,
    name: f.name.trim(),
    body: f.body,
    header: { ...f.header, mediaPreview: "" },
    buttons: f.buttons.map((b) => ({ ...b })),
  };
}

async function loadOwnedTemplate(teamId: string, id: string) {
  const [row] = await getDb()
    .select()
    .from(waTemplates)
    .where(
      and(eq(waTemplates.id, id), eq(waTemplates.teamId, teamId), eq(waTemplates.isDeleted, false)),
    )
    .limit(1);
  return row ?? null;
}

type SaveInput = {
  templateId?: string | null;
  connectionId: string;
  form: WaTemplateForm;
  /** false = keep as a draft in ReplyCleverly; true = send to Meta for review. */
  submit: boolean;
};

export async function saveTemplateAction(
  input: SaveInput,
): Promise<ActionResult<{ templateId: string; status: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId, agentId } = g.ctx;
  const form = cleanForm(input.form);

  // Basics are needed even for a draft (name + language identify the row).
  if (!isValidTemplateName(form.name)) {
    return { error: "Use only lowercase letters, numbers and underscores in the template name (e.g. summer_sale_2026)." };
  }
  if (!form.language) return { error: "Choose a language." };

  const existing = input.templateId ? await loadOwnedTemplate(teamId, input.templateId) : null;
  if (input.templateId && !existing) return { error: "That template wasn't found." };

  const resolved = await resolveWhatsAppConnection(teamId, existing?.connectionId ?? input.connectionId);
  if (!resolved.ok) return { error: resolved.error };
  const conn = resolved.connection;

  const db = getDb();
  const alreadyOnMeta = !!existing?.metaTemplateId;

  // Only one live template per (number, name, language) - Meta's own rule.
  const [clash] = await db
    .select({ id: waTemplates.id })
    .from(waTemplates)
    .where(
      and(
        eq(waTemplates.connectionId, conn.id),
        eq(waTemplates.name, form.name),
        eq(waTemplates.language, form.language),
        eq(waTemplates.isDeleted, false),
      ),
    )
    .limit(1);
  if (clash && clash.id !== existing?.id) {
    return { error: "You already have a template with this name and language on this WhatsApp number. Choose a different name." };
  }

  const persist = async (status: string, extra: Partial<typeof waTemplates.$inferInsert> = {}) => {
    const values = {
      name: form.name,
      language: form.language,
      category: form.category,
      status,
      form,
      components: buildMetaComponents(form),
      updatedAt: new Date(),
      ...extra,
    };
    if (existing) {
      await db
        .update(waTemplates)
        .set(values)
        .where(and(eq(waTemplates.id, existing.id), eq(waTemplates.teamId, teamId)));
      return existing.id;
    }
    const [row] = await db
      .insert(waTemplates)
      .values({ ...values, teamId, connectionId: conn.id, createdBy: agentId })
      .returning({ id: waTemplates.id });
    return row.id;
  };

  try {
    /* ── Save as draft ── */
    if (!input.submit) {
      if (alreadyOnMeta) {
        return { error: "This template is already with Meta. Use Submit to send your changes for review." };
      }
      const id = await persist("DRAFT");
      revalidatePath(TEMPLATES_PATH);
      return { success: true, templateId: id, status: "DRAFT" };
    }

    /* ── Submit: full validation again, server-side ── */
    const { errors } = validateTemplateForm(form);
    const firstError = Object.values(errors)[0];
    if (firstError) return { error: firstError };

    try {
      if (alreadyOnMeta && existing && isEditableOnMeta(existing.status)) {
        await editTemplate(conn.auth, existing.metaTemplateId!, {
          components: buildMetaComponents(form),
        });
        const id = await persist("PENDING", { rejectionReason: null, submittedAt: new Date() });
        revalidatePath(TEMPLATES_PATH);
        return { success: true, templateId: id, status: "PENDING" };
      }
      if (alreadyOnMeta) {
        return { error: "Meta only allows editing approved, rejected or paused templates. Create a new template instead." };
      }
      const created = await createTemplate(conn.auth, conn.wabaId, buildCreateTemplateBody(form));
      const status = (created.status ?? "PENDING").toUpperCase();
      const id = await persist(status, {
        metaTemplateId: created.id,
        rejectionReason: null,
        submittedAt: new Date(),
      });
      revalidatePath(TEMPLATES_PATH);
      return { success: true, templateId: id, status };
    } catch (e) {
      // Keep the work: store it as a draft so nothing the user typed is lost.
      if (!alreadyOnMeta) {
        try {
          await persist("DRAFT");
          revalidatePath(TEMPLATES_PATH);
        } catch {
          /* the Meta error below is the one to show */
        }
      }
      return { error: templateErrorMessage(e) };
    }
  } catch (e) {
    if (isUniqueViolation(e)) {
      return { error: "You already have a template with this name and language on this WhatsApp number. Choose a different name." };
    }
    return { error: "Couldn't save the template. Please try again." };
  }
}

/** Load one template's wizard form (rebuilt from components for synced templates). */
export async function getTemplateFormAction(
  templateId: string,
): Promise<ActionResult<{ form: WaTemplateForm; status: string; connectionId: string; onMeta: boolean }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const row = await loadOwnedTemplate(g.ctx.teamId, templateId);
  if (!row) return { error: "That template wasn't found." };
  return { success: true, ...toFormPayload(row) };
}

/** Pull every template (and its current status) from Meta - the webhook fallback. */
export async function syncTemplatesAction(): Promise<
  ActionResult<{ updated: number; added: number; removed: number }>
> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId } = g.ctx;

  const resolved = await resolveWhatsAppConnection(teamId);
  if (!resolved.ok) return { error: resolved.error };
  const conn = resolved.connection;

  let remote;
  try {
    remote = await listTemplates(conn.auth, conn.wabaId);
  } catch (e) {
    return { error: templateErrorMessage(e) };
  }

  const db = getDb();
  const local = await db
    .select()
    .from(waTemplates)
    .where(
      and(eq(waTemplates.teamId, teamId), eq(waTemplates.connectionId, conn.id), eq(waTemplates.isDeleted, false)),
    );

  let updated = 0;
  let added = 0;
  const seen = new Set<string>();
  const now = new Date();

  for (const t of remote) {
    const lang = normalizeLanguageCode(t.language);
    const match =
      local.find((l) => l.metaTemplateId === t.id) ??
      local.find((l) => l.name === t.name && l.language === lang && !l.metaTemplateId);
    const status = t.status.toUpperCase();
    const reason = status === "REJECTED" ? humanizeRejection(t.rejected_reason) : null;
    const category = t.category.toUpperCase() === "UTILITY" ? "UTILITY" : "MARKETING";

    if (match) {
      seen.add(match.id);
      await db
        .update(waTemplates)
        .set({
          status,
          metaTemplateId: t.id,
          rejectionReason: reason,
          qualityScore: t.quality_score?.score ?? null,
          components: t.components ?? match.components,
          category: t.category.toUpperCase() === "AUTHENTICATION" ? match.category : category,
          lastSyncedAt: now,
          updatedAt: now,
        })
        .where(and(eq(waTemplates.id, match.id), eq(waTemplates.teamId, teamId)));
      updated++;
    } else if (t.category.toUpperCase() !== "AUTHENTICATION") {
      try {
        await db.insert(waTemplates).values({
          teamId,
          connectionId: conn.id,
          name: t.name,
          language: lang,
          category,
          status,
          metaTemplateId: t.id,
          rejectionReason: reason,
          qualityScore: t.quality_score?.score ?? null,
          components: t.components ?? [],
          form: {},
          submittedAt: now,
          lastSyncedAt: now,
        });
        added++;
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
      }
    }
  }

  // Templates we sent to Meta that no longer exist there were deleted on Meta's side.
  const gone = local.filter((l) => l.metaTemplateId && !seen.has(l.id) && !remote.some((t) => t.id === l.metaTemplateId));
  if (gone.length) {
    await db
      .update(waTemplates)
      .set({ isDeleted: true, deletedAt: now, updatedAt: now })
      .where(and(inArray(waTemplates.id, gone.map((g2) => g2.id)), eq(waTemplates.teamId, teamId)));
  }

  revalidatePath(TEMPLATES_PATH);
  return { success: true, updated, added, removed: gone.length };
}

export async function deleteTemplateAction(templateId: string): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId } = g.ctx;
  const row = await loadOwnedTemplate(teamId, templateId);
  if (!row) return { error: "That template wasn't found." };

  const db = getDb();
  const [active] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(campaigns)
    .where(
      and(
        eq(campaigns.waTemplateId, row.id),
        eq(campaigns.isDeleted, false),
        inArray(campaigns.status, ["SCHEDULED", "SENDING"]),
      ),
    );
  if ((active?.n ?? 0) > 0) {
    return { error: "This template is used by a campaign that is scheduled or sending. Pause or delete that campaign first." };
  }

  if (row.metaTemplateId) {
    const resolved = await resolveWhatsAppConnection(teamId, row.connectionId);
    if (!resolved.ok) return { error: resolved.error };
    try {
      await deleteTemplate(resolved.connection.auth, resolved.connection.wabaId, row.name, row.metaTemplateId);
    } catch (e) {
      // "Template not found" means it is already gone on Meta - fine to remove locally.
      const gone = e instanceof MetaApiError && /not\s*found|does not exist/i.test(e.message);
      if (!gone) return { error: templateErrorMessage(e) };
    }
  }

  await db
    .update(waTemplates)
    .set({ isDeleted: true, deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(waTemplates.id, row.id), eq(waTemplates.teamId, teamId)));
  revalidatePath(TEMPLATES_PATH);
  return { success: true };
}

/** Copy a template into a new local draft (never touches Meta). */
export async function duplicateTemplateAction(
  templateId: string,
): Promise<ActionResult<{ templateId: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId, agentId } = g.ctx;
  const row = await loadOwnedTemplate(teamId, templateId);
  if (!row) return { error: "That template wasn't found." };

  const { form } = toFormPayload(row);
  const db = getDb();
  const taken = new Set(
    (
      await db
        .select({ name: waTemplates.name })
        .from(waTemplates)
        .where(
          and(
            eq(waTemplates.connectionId, row.connectionId),
            eq(waTemplates.language, row.language),
            eq(waTemplates.isDeleted, false),
            isNull(waTemplates.deletedAt),
          ),
        )
    ).map((r) => r.name),
  );
  let name = `${row.name}_copy`;
  for (let i = 2; taken.has(name); i++) name = `${row.name}_copy${i}`;

  const copy: WaTemplateForm = { ...form, name, header: { ...form.header, mediaHandle: "", mediaPreview: "" } };
  const [created] = await db
    .insert(waTemplates)
    .values({
      teamId,
      connectionId: row.connectionId,
      name,
      language: row.language,
      category: row.category,
      status: "DRAFT",
      form: copy,
      components: buildMetaComponents(copy),
      createdBy: agentId,
    })
    .returning({ id: waTemplates.id });
  revalidatePath(TEMPLATES_PATH);
  return { success: true, templateId: created.id };
}

/**
 * Is this template name free for this number and language? Drives the live "Available" tick beside
 * the name field. `templateId` excludes the template being edited.
 */
export async function checkTemplateNameAction(input: {
  name: string;
  language: string;
  connectionId: string;
  templateId?: string | null;
}): Promise<ActionResult<{ available: boolean }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const name = input.name.trim();
  if (!isValidTemplateName(name) || !input.language || !input.connectionId) return { success: true, available: true };
  const [row] = await getDb()
    .select({ id: waTemplates.id })
    .from(waTemplates)
    .where(
      and(
        eq(waTemplates.teamId, g.ctx.teamId),
        eq(waTemplates.connectionId, input.connectionId),
        eq(waTemplates.name, name),
        eq(waTemplates.language, input.language),
        eq(waTemplates.isDeleted, false),
      ),
    )
    .limit(1);
  return { success: true, available: !row || row.id === input.templateId };
}

/** Star / un-star a template (the Favorites tab). */
export async function toggleFavoriteTemplateAction(templateId: string, favorite: boolean): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const row = await loadOwnedTemplate(g.ctx.teamId, templateId);
  if (!row) return { error: "That template wasn't found." };
  await getDb()
    .update(waTemplates)
    .set({ isFavorite: favorite })
    .where(and(eq(waTemplates.id, row.id), eq(waTemplates.teamId, g.ctx.teamId)));
  revalidatePath(TEMPLATES_PATH);
  return { success: true };
}

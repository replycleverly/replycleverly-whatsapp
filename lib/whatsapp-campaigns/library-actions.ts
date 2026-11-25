"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waTemplates } from "@/lib/db/schema";

import { resolveWhatsAppConnection } from "./connection";
import { requireWaAccess, type ActionResult } from "./guard";
import {
  buildLibraryButtonInputs,
  buildLibraryCreateBody,
  libraryNeeds,
  type LibraryInputs,
  type LibraryTemplate,
} from "./library";
import {
  createLibraryTemplate,
  getTemplate,
  MetaApiError,
  searchTemplateLibrary,
  templateErrorMessage,
  type LibraryFilters,
} from "./meta-client";
import { isValidTemplateName } from "./template-schema";
import { humanizeRejection, normalizeLanguageCode } from "./template-status";

const TEMPLATES_PATH = "/dashboard/marketing/whatsapp/templates";

/** Browse Meta's pre-written utility templates for this business's WhatsApp account. */
export async function searchLibraryAction(
  filters: LibraryFilters,
): Promise<ActionResult<{ templates: LibraryTemplate[] }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const resolved = await resolveWhatsAppConnection(g.ctx.teamId);
  if (!resolved.ok) return { error: resolved.error };
  try {
    const all = await searchTemplateLibrary(resolved.connection.auth, filters);
    return { success: true, templates: all.slice(0, 60) };
  } catch (e) {
    if (e instanceof MetaApiError && (e.status === 404 || e.code === 100 || e.code === 3)) {
      return {
        error: `Meta's template library didn't answer for this WhatsApp account (${e.message}). You can still create your own templates.`,
      };
    }
    return { error: templateErrorMessage(e) };
  }
}

/**
 * Create a template from Meta's library. Meta's docs show these come back already APPROVED
 * (content is fixed by Meta); we read the template back so its real status and components are
 * what is stored, rather than assuming.
 */
export async function createFromLibraryAction(input: {
  library: LibraryTemplate;
  name: string;
  inputs: LibraryInputs;
}): Promise<ActionResult<{ templateId: string; status: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId, agentId } = g.ctx;

  const t = input.library;
  const name = input.name.trim();
  if (!isValidTemplateName(name)) {
    return { error: "Use only lowercase letters, numbers and underscores in the template name (e.g. order_update_1)." };
  }
  const needs = libraryNeeds(t);
  if (!needs.supported) return { error: needs.reason ?? "This library template isn't supported yet." };
  const buttons = buildLibraryButtonInputs(t, input.inputs);
  if (!buttons.ok) return { error: buttons.error };

  const resolved = await resolveWhatsAppConnection(teamId);
  if (!resolved.ok) return { error: resolved.error };
  const conn = resolved.connection;
  const language = normalizeLanguageCode(t.language);
  const db = getDb();

  const [clash] = await db
    .select({ id: waTemplates.id })
    .from(waTemplates)
    .where(
      and(
        eq(waTemplates.connectionId, conn.id),
        eq(waTemplates.name, name),
        eq(waTemplates.language, language),
        eq(waTemplates.isDeleted, false),
      ),
    )
    .limit(1);
  if (clash) return { error: "You already have a template with this name and language on this WhatsApp number. Choose a different name." };

  try {
    const created = await createLibraryTemplate(
      conn.auth,
      conn.wabaId,
      buildLibraryCreateBody({ name, language, libraryName: t.name, buttonInputs: buttons.buttonInputs }),
    );
    let status = (created.status ?? "PENDING").toUpperCase();
    let components: unknown = [];
    let reason: string | null = null;
    try {
      const fresh = await getTemplate(conn.auth, created.id);
      status = fresh.status.toUpperCase();
      components = fresh.components ?? [];
      reason = status === "REJECTED" ? humanizeRejection(fresh.rejected_reason) : null;
    } catch {
      // Created, but we couldn't read it back right now - "Refresh status" will fill it in.
    }
    const [row] = await db
      .insert(waTemplates)
      .values({
        teamId,
        connectionId: conn.id,
        name,
        language,
        category: "UTILITY",
        status,
        metaTemplateId: created.id,
        rejectionReason: reason,
        components: components as never,
        form: {},
        submittedAt: new Date(),
        lastSyncedAt: new Date(),
        createdBy: agentId,
      })
      .returning({ id: waTemplates.id });
    revalidatePath(TEMPLATES_PATH);
    return { success: true, templateId: row.id, status };
  } catch (e) {
    return { error: templateErrorMessage(e) };
  }
}

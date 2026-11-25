"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { waFlows } from "@/lib/db/schema";

import { resolveWhatsAppConnection } from "./connection";
import { buildFlowJson, validateFlowForm, type WaFlowForm } from "./flow-schema";
import { requireWaAccess, type ActionResult } from "./guard";
import {
  createFlow,
  deleteFlow,
  deprecateFlow,
  describeFlowValidationErrors,
  flowErrorMessage,
  getFlow,
  listFlows,
  MetaApiError,
  publishFlow,
  updateFlowJson,
  updateFlowMeta,
  type MetaFlow,
} from "./meta-client";

const FLOWS_PATH = "/dashboard/marketing/whatsapp/flows";

async function loadOwnedFlow(teamId: string, id: string) {
  const [row] = await getDb()
    .select()
    .from(waFlows)
    .where(and(eq(waFlows.id, id), eq(waFlows.teamId, teamId), eq(waFlows.isDeleted, false)))
    .limit(1);
  return row ?? null;
}

function previewOf(f: MetaFlow): { url: string | null; expires: Date | null } {
  const url = f.preview?.preview_url ?? null;
  const at = f.preview?.expires_at ? new Date(f.preview.expires_at) : null;
  return { url, expires: at && !Number.isNaN(at.getTime()) ? at : null };
}

type SaveFlowInput = { flowId?: string | null; connectionId?: string | null; form: WaFlowForm };

/**
 * Save a form: build the Flow JSON, send it to Meta as a DRAFT (Meta checks it and answers with any
 * problems), and keep our own copy. A published form can't be changed - make a copy instead.
 */
export async function saveFlowAction(
  input: SaveFlowInput,
): Promise<ActionResult<{ flowId: string; status: string; problems: string[]; previewUrl: string | null }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const { teamId, agentId } = g.ctx;

  const form: WaFlowForm = { ...input.form, name: input.form.name.trim() };
  const { errors } = validateFlowForm(form);
  if (Object.keys(errors).length) return { error: Object.values(errors)[0] };

  const existing = input.flowId ? await loadOwnedFlow(teamId, input.flowId) : null;
  if (input.flowId && !existing) return { error: "That form wasn't found." };
  if (existing && existing.status !== "DRAFT") {
    return { error: "A published form can't be changed. Make a copy and edit the copy." };
  }

  const resolved = await resolveWhatsAppConnection(teamId, existing?.connectionId ?? input.connectionId);
  if (!resolved.ok) return { error: resolved.error };
  const conn = resolved.connection;

  const flowJson = buildFlowJson(form);
  let metaId = existing?.metaFlowId ?? null;
  let problems: string[] = [];
  let preview: { url: string | null; expires: Date | null } = { url: null, expires: null };

  try {
    if (metaId) {
      if (existing && (existing.name !== form.name || existing.category !== form.category)) {
        await updateFlowMeta(conn.auth, metaId, { name: form.name, categories: [form.category] });
      }
      const res = await updateFlowJson(conn.auth, metaId, flowJson);
      problems = describeFlowValidationErrors(res.validation_errors);
    } else {
      const res = await createFlow(conn.auth, conn.wabaId, { name: form.name, categories: [form.category], flowJson });
      metaId = res.id;
      problems = describeFlowValidationErrors(res.validation_errors);
    }
    // A preview link lets the person try the form before anyone else sees it. Not fatal if it fails.
    try {
      preview = previewOf(await getFlow(conn.auth, metaId!));
    } catch {
      /* the form is saved either way */
    }
  } catch (e) {
    return { error: flowErrorMessage(e) };
  }

  const db = getDb();
  const values = {
    name: form.name,
    category: form.category,
    status: "DRAFT",
    metaFlowId: metaId,
    form,
    flowJson,
    validationErrors: problems,
    previewUrl: preview.url,
    previewExpiresAt: preview.expires,
    updatedAt: new Date(),
  };
  let id = existing?.id ?? null;
  if (existing) {
    await db.update(waFlows).set(values).where(eq(waFlows.id, existing.id));
  } else {
    const [row] = await db
      .insert(waFlows)
      .values({ ...values, teamId, connectionId: conn.id, createdBy: agentId ?? null })
      .returning({ id: waFlows.id });
    id = row.id;
  }
  revalidatePath(FLOWS_PATH);
  return { success: true, flowId: id!, status: "DRAFT", problems, previewUrl: preview.url };
}

/** Publish a draft: it can then be used in templates and sent to customers (and can no longer be changed). */
export async function publishFlowAction(flowId: string): Promise<ActionResult<{ status: string }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const flow = await loadOwnedFlow(g.ctx.teamId, flowId);
  if (!flow || !flow.metaFlowId) return { error: "That form wasn't found." };
  if (flow.status === "PUBLISHED") return { success: true, status: "PUBLISHED" };
  const resolved = await resolveWhatsAppConnection(g.ctx.teamId, flow.connectionId);
  if (!resolved.ok) return { error: resolved.error };
  const { auth } = resolved.connection;

  try {
    const current = await getFlow(auth, flow.metaFlowId);
    const problems = describeFlowValidationErrors(current.validation_errors);
    if (problems.length) {
      await getDb().update(waFlows).set({ validationErrors: problems, updatedAt: new Date() }).where(eq(waFlows.id, flow.id));
      return { error: `Meta found a problem with this form: ${problems[0]}` };
    }
    await publishFlow(auth, flow.metaFlowId);
    const after = await getFlow(auth, flow.metaFlowId).catch(() => null);
    const status = (after?.status ?? "PUBLISHED").toUpperCase();
    await getDb()
      .update(waFlows)
      .set({ status, validationErrors: [], updatedAt: new Date() })
      .where(eq(waFlows.id, flow.id));
    revalidatePath(FLOWS_PATH);
    return { success: true, status };
  } catch (e) {
    return { error: flowErrorMessage(e) };
  }
}

/** A fresh link to try the form (Meta's links expire after 30 days). */
export async function getFlowPreviewAction(flowId: string): Promise<ActionResult<{ url: string }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const flow = await loadOwnedFlow(g.ctx.teamId, flowId);
  if (!flow || !flow.metaFlowId) return { error: "That form wasn't found." };
  if (flow.previewUrl && flow.previewExpiresAt && flow.previewExpiresAt.getTime() > Date.now() + 60_000) {
    return { success: true, url: flow.previewUrl };
  }
  const resolved = await resolveWhatsAppConnection(g.ctx.teamId, flow.connectionId);
  if (!resolved.ok) return { error: resolved.error };
  try {
    const p = previewOf(await getFlow(resolved.connection.auth, flow.metaFlowId, true));
    if (!p.url) return { error: "Meta didn't return a preview link for this form." };
    await getDb().update(waFlows).set({ previewUrl: p.url, previewExpiresAt: p.expires }).where(eq(waFlows.id, flow.id));
    return { success: true, url: p.url };
  } catch (e) {
    return { error: flowErrorMessage(e) };
  }
}

/**
 * Remove a form. A draft is deleted at Meta and here. A published form can't be deleted at Meta, so it is
 * retired (deprecated): templates that point at it can no longer open it.
 */
export async function removeFlowAction(flowId: string): Promise<ActionResult<{ retired: boolean }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const flow = await loadOwnedFlow(g.ctx.teamId, flowId);
  if (!flow) return { error: "That form wasn't found." };

  if (flow.metaFlowId) {
    const resolved = await resolveWhatsAppConnection(g.ctx.teamId, flow.connectionId);
    if (!resolved.ok) return { error: resolved.error };
    try {
      if (flow.status === "PUBLISHED") await deprecateFlow(resolved.connection.auth, flow.metaFlowId);
      else await deleteFlow(resolved.connection.auth, flow.metaFlowId);
    } catch (e) {
      // Already gone at Meta: carry on removing our copy.
      const gone = e instanceof MetaApiError && (e.status === 404 || e.code === 100);
      if (!gone) return { error: flowErrorMessage(e) };
    }
  }
  const retired = flow.status === "PUBLISHED";
  const db = getDb();
  if (retired) {
    await db.update(waFlows).set({ status: "DEPRECATED", updatedAt: new Date() }).where(eq(waFlows.id, flow.id));
  } else {
    await db.update(waFlows).set({ isDeleted: true, deletedAt: new Date(), updatedAt: new Date() }).where(eq(waFlows.id, flow.id));
  }
  revalidatePath(FLOWS_PATH);
  return { success: true, retired };
}

export type AvailableFlow = { metaId: string; name: string; status: string; mine: boolean };

/**
 * The published forms a template can point at: the ones built here plus any made in WhatsApp Manager.
 * Meta being unreachable is not fatal - the forms built here are still listed.
 */
export async function listAvailableFlowsAction(connectionId?: string | null): Promise<ActionResult<{ flows: AvailableFlow[]; note: string | null }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const { teamId } = g.ctx;

  const mine = await getDb()
    .select({ metaFlowId: waFlows.metaFlowId, name: waFlows.name, status: waFlows.status })
    .from(waFlows)
    .where(and(eq(waFlows.teamId, teamId), eq(waFlows.isDeleted, false)));
  const out = new Map<string, AvailableFlow>();
  for (const f of mine) {
    if (f.metaFlowId && f.status === "PUBLISHED") out.set(f.metaFlowId, { metaId: f.metaFlowId, name: f.name, status: "PUBLISHED", mine: true });
  }

  let note: string | null = null;
  const resolved = await resolveWhatsAppConnection(teamId, connectionId);
  if (resolved.ok) {
    try {
      for (const f of await listFlows(resolved.connection.auth, resolved.connection.wabaId)) {
        if ((f.status ?? "").toUpperCase() === "PUBLISHED" && !out.has(f.id)) {
          out.set(f.id, { metaId: f.id, name: f.name ?? f.id, status: "PUBLISHED", mine: false });
        }
      }
    } catch (e) {
      note = `Couldn't read your other forms from Meta (${flowErrorMessage(e)})`;
    }
  } else {
    note = resolved.error;
  }
  return { success: true, flows: [...out.values()].sort((a, b) => a.name.localeCompare(b.name)), note };
}

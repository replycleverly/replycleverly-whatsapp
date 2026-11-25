"use server";

import { resolveWhatsAppConnection } from "./connection";
import { requireWaAccess, type ActionResult } from "./guard";
import {
  flowErrorMessage,
  getCommerceSettings,
  listCatalogProducts,
  listWabaCatalogs,
  type MetaCatalog,
  type MetaProduct,
} from "./meta-client";

/**
 * What the product pickers need from Meta: is a catalog connected to this WhatsApp number, and which
 * products does it hold. Both are best effort: when Meta can't be asked (no permission on the token, no
 * catalog yet) the person is told plainly and can still enter products by their retailer id.
 */

export type CatalogStatus = {
  catalogs: MetaCatalog[];
  /** null = couldn't read the settings. */
  cartEnabled: boolean | null;
  catalogVisible: boolean | null;
  /** Plain-English line to show when something is missing or couldn't be read. */
  note: string | null;
};

export async function getCatalogStatusAction(connectionId?: string | null): Promise<ActionResult<CatalogStatus>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const resolved = await resolveWhatsAppConnection(g.ctx.teamId, connectionId);
  if (!resolved.ok) return { error: resolved.error };
  const { auth, phoneNumberId, wabaId } = resolved.connection;

  let catalogs: MetaCatalog[] = [];
  let cartEnabled: boolean | null = null;
  let catalogVisible: boolean | null = null;
  const notes: string[] = [];

  try {
    catalogs = await listWabaCatalogs(auth, wabaId);
    if (catalogs.length === 0) notes.push("No product catalog is connected to this WhatsApp account. Upload your products in Meta Commerce Manager and connect the catalog to your WhatsApp number.");
  } catch (e) {
    notes.push(`Couldn't read your catalogs from Meta (${flowErrorMessage(e).replace(/^Meta said: /, "")}). You can still enter products by their ID.`);
  }
  try {
    const s = await getCommerceSettings(auth, phoneNumberId);
    if (s) {
      cartEnabled = s.cartEnabled;
      catalogVisible = s.catalogVisible;
      if (!s.catalogVisible) notes.push("Your catalog isn't visible to customers yet. Turn on “Show catalog” for this number in WhatsApp Manager (Commerce settings).");
    }
  } catch {
    /* settings are a nicety; the catalog list above is what matters */
  }
  return { success: true, catalogs, cartEnabled, catalogVisible, note: notes.length ? notes.join(" ") : null };
}

export async function listCatalogProductsAction(input: {
  connectionId?: string | null;
  catalogId?: string | null;
}): Promise<ActionResult<{ catalogId: string; products: MetaProduct[] }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const resolved = await resolveWhatsAppConnection(g.ctx.teamId, input.connectionId);
  if (!resolved.ok) return { error: resolved.error };
  const { auth, wabaId } = resolved.connection;
  try {
    let catalogId = (input.catalogId ?? "").replace(/\D/g, "");
    if (!catalogId) {
      const catalogs = await listWabaCatalogs(auth, wabaId);
      if (catalogs.length === 0) return { error: "No product catalog is connected to this WhatsApp account." };
      catalogId = catalogs[0].id;
    }
    const products = await listCatalogProducts(auth, catalogId);
    if (products.length === 0) return { error: "This catalog has no products yet." };
    return { success: true, catalogId, products };
  } catch (e) {
    return { error: `Couldn't read the products from Meta: ${flowErrorMessage(e).replace(/^Meta said: /, "")} You can enter product IDs by hand instead.` };
  }
}

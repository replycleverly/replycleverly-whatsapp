"use server";

import { resolveWhatsAppConnection } from "./connection";
import { requireWaAccess, type ActionResult } from "./guard";
import {
  getBusinessProfile,
  getCallingState,
  getCommerceSettings,
  getMmLiteStatus,
  setCallingState,
  setCommerceSettings,
  settingsErrorMessage,
  updateBusinessProfile,
  uploadTemplateSample,
} from "./meta-client";
import { checkLogoFile, checkLogoSize, checkProfileInput, emptyProfile, type BusinessProfile } from "./profile-config";

/**
 * The WhatsApp > Settings page: the business profile customers see, the catalogue and cart switches, voice calling
 * and the Marketing Messages (MM Lite) status. Each section is read on its own, so one that Meta refuses (for
 * instance a token without the permission) shows its own plain message and the others still work.
 */

export type SectionError = string | null;

export type WaSettings = {
  profile: BusinessProfile | null;
  profileError: SectionError;
  commerce: { cartEnabled: boolean; catalogVisible: boolean } | null;
  commerceError: SectionError;
  calling: "ENABLED" | "DISABLED" | null;
  callingError: SectionError;
  mmLite: string | null;
  mmLiteError: SectionError;
};

export async function getWaSettingsAction(connectionId?: string | null): Promise<ActionResult<{ settings: WaSettings }>> {
  const g = await requireWaAccess("view");
  if ("error" in g) return g;
  const resolved = await resolveWhatsAppConnection(g.ctx.teamId, connectionId);
  if (!resolved.ok) return { error: resolved.error };
  const { auth, phoneNumberId, wabaId } = resolved.connection;

  const [p, c, k, m] = await Promise.allSettled([
    getBusinessProfile(auth, phoneNumberId),
    getCommerceSettings(auth, phoneNumberId),
    getCallingState(auth, phoneNumberId),
    getMmLiteStatus(auth, wabaId),
  ]);

  const settings: WaSettings = {
    profile: null, profileError: null,
    commerce: null, commerceError: null,
    calling: null, callingError: null,
    mmLite: null, mmLiteError: null,
  };
  if (p.status === "fulfilled") {
    const r = p.value;
    settings.profile = {
      ...emptyProfile(),
      about: r.about ?? "",
      description: r.description ?? "",
      address: r.address ?? "",
      email: r.email ?? "",
      websites: r.websites ?? [],
      vertical: r.vertical ?? "UNDEFINED",
      pictureUrl: r.profile_picture_url ?? null,
    };
  } else settings.profileError = settingsErrorMessage(p.reason);
  if (c.status === "fulfilled") {
    if (c.value) settings.commerce = c.value;
    else settings.commerceError = "Meta returned no catalogue settings for this number. Connect a catalogue to it in Meta Commerce Manager first.";
  } else settings.commerceError = settingsErrorMessage(c.reason);
  if (k.status === "fulfilled") settings.calling = k.value;
  else settings.callingError = settingsErrorMessage(k.reason);
  if (m.status === "fulfilled") settings.mmLite = m.value;
  else settings.mmLiteError = settingsErrorMessage(m.reason);

  return { success: true, settings };
}

/** Save the business profile. Takes a FormData so a new logo can come with the text fields. */
export async function saveWaProfileAction(form: FormData): Promise<ActionResult<{ pictureChanged: boolean }>> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;

  const str = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : "");
  const checked = checkProfileInput({
    about: str("about"),
    description: str("description"),
    address: str("address"),
    email: str("email"),
    vertical: str("vertical") || "UNDEFINED",
    websites: [str("website1"), str("website2")],
  });
  if (!checked.ok) return { error: checked.errors[0] };

  const resolved = await resolveWhatsAppConnection(g.ctx.teamId, str("connectionId") || null);
  if (!resolved.ok) return { error: resolved.error };
  const { auth, phoneNumberId } = resolved.connection;

  let handle: string | undefined;
  const logo = form.get("logo");
  if (logo instanceof File && logo.size > 0) {
    const bad = checkLogoFile({ type: logo.type, size: logo.size });
    if (bad) return { error: bad };
    const bytes = new Uint8Array(await logo.arrayBuffer());
    const small = checkLogoSize(bytes);
    if (small) return { error: small };
    const appId = process.env.META_APP_ID?.trim();
    if (!appId) return { error: "Changing the logo needs META_APP_ID to be set for this app. Your text changes were not saved either; set it, or remove the new logo and save again." };
    try {
      handle = await uploadTemplateSample(auth, appId, { name: logo.name || "logo", type: logo.type, bytes });
    } catch (e) {
      return { error: `The logo couldn't be uploaded. ${settingsErrorMessage(e)}` };
    }
  }

  try {
    await updateBusinessProfile(auth, phoneNumberId, { ...checked.value, profile_picture_handle: handle });
  } catch (e) {
    return { error: settingsErrorMessage(e) };
  }
  return { success: true, pictureChanged: !!handle };
}

export async function saveWaCommerceAction(input: {
  connectionId?: string | null;
  cartEnabled: boolean;
  catalogVisible: boolean;
}): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const resolved = await resolveWhatsAppConnection(g.ctx.teamId, input.connectionId);
  if (!resolved.ok) return { error: resolved.error };
  try {
    await setCommerceSettings(resolved.connection.auth, resolved.connection.phoneNumberId, {
      cartEnabled: input.cartEnabled,
      catalogVisible: input.catalogVisible,
    });
  } catch (e) {
    return { error: settingsErrorMessage(e) };
  }
  return { success: true };
}

export async function setWaCallingAction(input: { connectionId?: string | null; enabled: boolean }): Promise<ActionResult> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return g;
  const resolved = await resolveWhatsAppConnection(g.ctx.teamId, input.connectionId);
  if (!resolved.ok) return { error: resolved.error };
  try {
    await setCallingState(resolved.connection.auth, resolved.connection.phoneNumberId, input.enabled ? "ENABLED" : "DISABLED");
  } catch (e) {
    return { error: settingsErrorMessage(e) };
  }
  return { success: true };
}

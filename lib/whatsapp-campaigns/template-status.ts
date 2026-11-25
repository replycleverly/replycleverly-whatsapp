/**
 * Template status labels, rejection wording, and rebuilding a wizard form from a
 * Meta `components` array (templates synced from Meta, or duplicated). PURE
 * (type-only imports), tested under plain node.
 */
import type { MetaComponent, WaButtonType, WaFormButton, WaTemplateForm } from "./template-schema";

export type DisplayStatus = "Draft" | "Pending" | "Approved" | "Rejected" | "Paused" | "Disabled" | "Other";

/** Collapse Meta's status enum to the four the UI talks about (plus Draft/Disabled). */
export function displayStatus(status: string): DisplayStatus {
  switch (status.toUpperCase()) {
    case "DRAFT":
      return "Draft";
    case "APPROVED":
      return "Approved";
    case "REJECTED":
      return "Rejected";
    case "PAUSED":
      return "Paused";
    case "DISABLED":
    case "LIMIT_EXCEEDED":
      return "Disabled";
    case "PENDING":
    case "IN_APPEAL":
    case "FLAGGED":
    case "REINSTATED":
    case "LOCKED":
      return "Pending";
    default:
      return "Other";
  }
}

/** Statuses Meta lets you edit (the docs disagree on PAUSED; Meta's reply decides). */
export function isEditableOnMeta(status: string): boolean {
  return ["APPROVED", "REJECTED", "PAUSED"].includes(status.toUpperCase());
}

const REJECTION_TEXT: Record<string, string> = {
  ABUSIVE_CONTENT: "Meta found content it considers abusive or harassing.",
  CATEGORY_NOT_AVAILABLE: "This template category isn't available for your account.",
  INCORRECT_CATEGORY: "Meta believes the category is wrong - for example promotional text submitted as Utility. Change the category to Marketing and resubmit.",
  INVALID_FORMAT: "The template format isn't valid - for example a variable at the very start or end of the text, or too many variables for the amount of text.",
  PROMOTIONAL: "Meta classified the content as promotional, which isn't allowed in this category.",
  SCAM: "Meta flagged the content as a possible scam or deceptive message.",
  TAG_CONTENT_MISMATCH: "The content doesn't match the category you chose.",
};

/**
 * Sentence for a rejected template, from the `reason` Meta sends (webhook or
 * list API). Meta's own recommendation, when it gave one, is appended verbatim.
 */
export function humanizeRejection(
  reason: string | null | undefined,
  recommendation?: string | null,
): string | null {
  const r = (reason ?? "").toUpperCase();
  if (!r || r === "NONE") return recommendation ? `Template rejected by Meta: ${recommendation}` : null;
  const base = REJECTION_TEXT[r] ?? `Meta gave this reason: ${reason}.`;
  return `Template rejected by Meta: ${base}${recommendation ? ` Meta suggests: ${recommendation}` : ""}`;
}

/** Normalise a Meta language tag ("en-US") to the form used in the API ("en_US"). */
export function normalizeLanguageCode(code: string): string {
  return code.replace("-", "_");
}

/**
 * Rebuild the builder form from Meta components. Media headers cannot carry the
 * sample handle back (Meta does not return it), so they come back without one and
 * the builder asks for the sample again. The template TYPE is read from the
 * components (offer, carousel, flow button, OTP button, ...).
 */
export function formFromComponents(args: {
  name: string;
  language: string;
  category: string;
  components: unknown;
}): WaTemplateForm {
  const list = Array.isArray(args.components) ? (args.components as MetaComponent[]) : [];
  const find = (t: string) => list.find((c) => String(c.type ?? "").toUpperCase() === t);
  const header = find("HEADER");
  const body = find("BODY");
  const footer = find("FOOTER");
  const buttons = find("BUTTONS");
  const offer = find("LIMITED_TIME_OFFER");
  const carousel = find("CAROUSEL");

  const fmt = String(header?.format ?? "").toUpperCase();
  const htype =
    fmt === "TEXT" ? "text" : fmt === "IMAGE" ? "image" : fmt === "VIDEO" ? "video" : fmt === "DOCUMENT" ? "document" : fmt === "LOCATION" ? "location" : "none";
  const headerExample = (header?.example as { header_text?: string[] } | undefined)?.header_text?.[0] ?? "";
  const bodyExample = (body?.example as { body_text?: string[][] } | undefined)?.body_text?.[0] ?? [];

  const typeMap: Record<string, WaButtonType> = {
    URL: "url", PHONE_NUMBER: "phone", QUICK_REPLY: "quick_reply", COPY_CODE: "copy_code",
  };
  const mapButtons = (raw: unknown): WaFormButton[] =>
    (Array.isArray(raw) ? (raw as MetaComponent[]) : []).flatMap((b): WaFormButton[] => {
      const t = String(b.type ?? "").toUpperCase();
      const text = String(b.text ?? "");
      const type = typeMap[t];
      if (!type) return [];
      return [{
        type,
        text,
        url: type === "url" ? String(b.url ?? "") : undefined,
        urlSample: type === "url" && Array.isArray(b.example) ? String(b.example[0] ?? "") : undefined,
        phone: type === "phone" ? `+${String(b.phone_number ?? "")}` : undefined,
        code: type === "copy_code" ? String(b.example ?? "") : undefined,
      }];
    });

  const rawButtons = Array.isArray(buttons?.buttons) ? (buttons!.buttons as MetaComponent[]) : [];
  const special = (t: string) => rawButtons.find((b) => String(b.type ?? "").toUpperCase() === t);
  const flowBtn = special("FLOW");
  const otpBtn = special("OTP");
  const orderBtn = special("ORDER_DETAILS");
  const payBtn = special("PAYMENT_REQUEST");
  const isCallPermission = list.some((c) => String(c.type ?? "").toUpperCase() === "CALL_PERMISSION_REQUEST");

  const type: WaTemplateForm["type"] = carousel
    ? "carousel"
    : offer
      ? "lto"
      : flowBtn
        ? "flows"
        : otpBtn
          ? "auth"
          : special("CATALOG")
            ? "catalog"
            : special("MPM")
              ? "mpm"
              : isCallPermission
                ? "call_permission"
                : payBtn
                  ? "payment_request"
                  : orderBtn
                    ? String(orderBtn.text ?? "").toLowerCase().includes("buy") ? "checkout" : "order_details"
                    : "custom";

  const upper = args.category.toUpperCase();
  const category: WaTemplateForm["category"] =
    upper === "UTILITY" ? "UTILITY" : upper === "AUTHENTICATION" ? "AUTHENTICATION" : "MARKETING";

  const ltoRaw = (offer?.limited_time_offer ?? {}) as { text?: string; has_expiration?: boolean };
  const footerObj = footer as { code_expiration_minutes?: number } | undefined;
  const cards: WaTemplateForm["carousel"]["cards"] = Array.isArray(carousel?.cards)
    ? (carousel!.cards as { components?: MetaComponent[] }[]).map((card) => {
        const comps = Array.isArray(card.components) ? card.components : [];
        const ch = comps.find((c) => String(c.type ?? "").toUpperCase() === "HEADER");
        const cb = comps.find((c) => String(c.type ?? "").toUpperCase() === "BODY");
        const cbtn = comps.find((c) => String(c.type ?? "").toUpperCase() === "BUTTONS");
        return {
          headerType: String(ch?.format ?? "").toUpperCase() === "VIDEO" ? ("video" as const) : ("image" as const),
          mediaHandle: "",
          mediaFileName: "",
          mediaPreview: "",
          body: String(cb?.text ?? ""),
          bodySamples: ((cb?.example as { body_text?: string[][] } | undefined)?.body_text?.[0] ?? []).map(String),
          buttons: mapButtons(cbtn?.buttons),
        };
      })
    : [];

  return {
    type,
    name: args.name,
    category,
    language: normalizeLanguageCode(args.language),
    lto: { text: String(ltoRaw.text ?? ""), hasExpiration: ltoRaw.has_expiration !== false },
    auth: {
      buttonText: String(otpBtn?.text ?? "Copy code"),
      expiryMinutes: Number(footerObj?.code_expiration_minutes ?? 10),
      securityNote: (body as { add_security_recommendation?: boolean } | undefined)?.add_security_recommendation !== false,
    },
    flow: {
      flowId: String(flowBtn?.flow_id ?? ""),
      buttonText: String(flowBtn?.text ?? "Open form"),
      screen: String(flowBtn?.navigate_screen ?? ""),
    },
    carousel: { cards },
    payment: payBtn
      ? (() => {
          const ps = (payBtn.payment_setting ?? {}) as { type?: string; boleto?: { digitable_line?: string }; pix_dynamic_code?: { code?: string }; payment_link?: { uri?: string } };
          const method = ps.type === "boleto" ? "boleto" : ps.type === "payment_link" ? "payment_link" : "pix_dynamic_code";
          return { method: method as "boleto" | "payment_link" | "pix_dynamic_code", sample: String(ps.boleto?.digitable_line ?? ps.pix_dynamic_code?.code ?? ps.payment_link?.uri ?? "") };
        })()
      : { method: "pix_dynamic_code" as const, sample: "" },
    header: {
      type: htype,
      text: htype === "text" ? String(header?.text ?? "") : "",
      textSample: htype === "text" ? headerExample : "",
      mediaHandle: "",
      mediaFileName: "",
      mediaPreview: "",
    },
    body: String(body?.text ?? ""),
    bodySamples: bodyExample.map(String),
    footer: type === "auth" ? "" : String(footer?.text ?? ""),
    buttons: type === "custom" || type === "lto" ? mapButtons(rawButtons) : [],
  };
}

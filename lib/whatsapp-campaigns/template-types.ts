/**
 * The kinds of WhatsApp template the builder offers, and what each one is for.
 * PURE (no imports): used by the picker, the builder, the list page and the tests.
 *
 * Where Meta's own documentation was read (limited-time offer, carousel, location header,
 * call-permission request, copy-code button, header / body / footer / button limits) the payload is
 * built exactly as documented. The other types (authentication, catalog, multi-product, flows) are
 * built from Meta's published component names but could not be re-read from the docs pages, so they
 * carry `beta: true` and the screen says so: Meta's review is the final judge of those.
 */

export type WaCategory = "MARKETING" | "UTILITY" | "AUTHENTICATION";

export type WaTemplateType =
  | "custom"
  | "flows"
  | "auth"
  | "lto"
  | "carousel"
  | "catalog"
  | "mpm"
  | "call_permission"
  | "order_status"
  | "order_details"
  | "checkout"
  | "payment_request";

export type TemplateTypeInfo = {
  id: WaTemplateType;
  label: string;
  /** One line on the picker card. */
  summary: string;
  /** What it is and when to use it, shown beside the animated preview. */
  explain: string;
  /** Plain bullet points under the preview: what the customer sees / what you need. */
  points: string[];
  categories: WaCategory[];
  /** Icon key (resolved to a lucide icon in the UI layer). */
  icon: string;
  /** Accent colour family used by the card and the preview chip. */
  accent: "blue" | "indigo" | "green" | "amber" | "purple" | "orange" | "teal" | "rose" | "slate";
  /** Can a campaign send this type to an audience today. */
  campaign: boolean;
};

export const TEMPLATE_TYPES: TemplateTypeInfo[] = [
  {
    id: "custom",
    label: "Custom message",
    summary: "Standard template with header, body, footer & buttons",
    explain:
      "The everyday template. Write your own message, add a picture, video or document on top, and up to ten buttons underneath.",
    points: [
      "Works for offers, announcements and updates",
      "Use {{1}} for a name or any detail that changes per customer",
      "Bold, italic and strikethrough are supported",
    ],
    categories: ["MARKETING", "UTILITY"],
    icon: "message",
    accent: "blue",
    campaign: true,
  },
  {
    id: "flows",
    label: "Flows",
    summary: "A button that opens a WhatsApp form",
    explain:
      "A message with a button that opens a form inside WhatsApp, for example sign-up, booking or survey. Build the form in ReplyCleverly under Forms, publish it, then pick it here. The answers show up in the campaign report.",
    points: ["Needs a published form (build it under Forms)", "The customer fills the form without leaving the chat", "Their answers appear in the campaign report"],
    categories: ["MARKETING", "UTILITY"],
    icon: "grid",
    accent: "indigo",
    campaign: true,
  },
  {
    id: "auth",
    label: "Authentication / OTP",
    summary: "One-time password message",
    explain:
      "Sends a verification code with a Copy code button. Meta writes the wording for you and charges the lower authentication rate.",
    points: ["Meta fixes the text: \"{code} is your verification code…\"", "You choose the button label and how long the code lasts"],
    categories: ["AUTHENTICATION"],
    icon: "shield",
    accent: "green",
    campaign: false,
  },
  {
    id: "lto",
    label: "Limited time offer",
    summary: "Offer with an expiry countdown",
    explain:
      "A promotion with a headline like \"Expiring offer!\" and a live countdown. You set the end date and time when you send each campaign.",
    points: ["Marketing only, no footer", "Copy code and Visit website buttons", "Shown as a normal message on WhatsApp Web / Desktop"],
    categories: ["MARKETING"],
    icon: "clock",
    accent: "amber",
    campaign: true,
  },
  {
    id: "carousel",
    label: "Carousel",
    summary: "Multiple cards with images & buttons",
    explain:
      "A message with 2 to 10 swipeable cards. Each card has a picture or video, an optional line of text and up to two buttons.",
    points: ["Every card must have the same pieces", "The number of cards is fixed when you create it", "Great for product ranges"],
    categories: ["MARKETING"],
    icon: "carousel",
    accent: "purple",
    campaign: true,
  },
  {
    id: "catalog",
    label: "Catalog",
    summary: "Product catalog template",
    explain: "A message with a View catalog button that opens your product catalog. Needs a catalog connected to your WhatsApp account in Meta.",
    points: ["Needs a Meta product catalog", "The button text is fixed by WhatsApp"],
    categories: ["MARKETING"],
    icon: "bag",
    accent: "orange",
    campaign: true,
  },
  {
    id: "mpm",
    label: "Multi-product",
    summary: "Multiple product message",
    explain: "A message with a View items button that shows up to 30 products from your catalog, grouped in sections.",
    points: ["Needs a Meta product catalog", "Products are chosen each time you send"],
    categories: ["MARKETING"],
    icon: "box",
    accent: "teal",
    campaign: true,
  },
  {
    id: "call_permission",
    label: "Call permission",
    summary: "Ask customers to allow calls",
    explain: "Asks the customer whether your business may call them on WhatsApp. They can say always, just now, or not now.",
    points: ["WhatsApp draws the permission sheet", "You write the question above it"],
    categories: ["MARKETING", "UTILITY"],
    icon: "phone",
    accent: "rose",
    campaign: true,
  },
  {
    id: "order_status",
    label: "Order status",
    summary: "Utility template to update order status (shipped, delivered, cancelled)",
    explain: "Tell the customer where their order is: processing, shipped, delivered or cancelled. You write the wording once; the status is filled in for each order when you send.",
    points: ["Utility category only", "Needs payments set up on your WhatsApp account", "Sent per order from your system, not as a campaign"],
    categories: ["UTILITY"],
    icon: "truck",
    accent: "teal",
    campaign: false,
  },
  {
    id: "order_details",
    label: "Order details",
    summary: "Review-and-pay button with invoice",
    explain: "A message with a Review and Pay button that opens the invoice (items, totals and payment options) inside WhatsApp.",
    points: ["The invoice is supplied for each order when you send", "Needs payments set up on your WhatsApp account", "Sent per order from your system, not as a campaign"],
    categories: ["UTILITY", "MARKETING"],
    icon: "receipt",
    accent: "blue",
    campaign: false,
  },
  {
    id: "checkout",
    label: "Checkout button",
    summary: "Marketing template with a Buy now checkout button (single product)",
    explain: "A promotion with a Buy now button that opens checkout for one product, paid inside WhatsApp.",
    points: ["Marketing category only", "Product, price and payment details are supplied when you send", "Needs payments set up on your WhatsApp account"],
    categories: ["MARKETING"],
    icon: "cart",
    accent: "rose",
    campaign: false,
  },
  {
    id: "payment_request",
    label: "Payment request",
    summary: "Pix / Boleto / Payment Link button template",
    explain: "A message with a button that copies a Pix or Boleto code or opens a payment link, so the customer can pay right from the chat.",
    points: ["Choose the payment method; the real code or link is supplied for each message", "Needs payments set up on your WhatsApp account"],
    categories: ["UTILITY", "MARKETING"],
    icon: "wallet",
    accent: "green",
    campaign: false,
  },
];

export function templateTypeInfo(id: WaTemplateType | string | undefined | null): TemplateTypeInfo {
  return TEMPLATE_TYPES.find((t) => t.id === id) ?? TEMPLATE_TYPES[0];
}

/**
 * Types Meta documents only for India (order status, order details, checkout) or Brazil (payment
 * request). They do not work for Qatar, the Gulf or Europe, so the picker no longer offers them. The
 * entries stay in TEMPLATE_TYPES so a template of that kind already on the account keeps its label and
 * can still be opened.
 */
export const HIDDEN_TYPES: WaTemplateType[] = ["order_status", "order_details", "checkout", "payment_request"];

/** The types a business can start a new template from. */
export const OFFERED_TYPES: TemplateTypeInfo[] = TEMPLATE_TYPES.filter((t) => !HIDDEN_TYPES.includes(t.id));

/** Is this a template type the picker offers for a new template. */
export function isBuildableType(id: string): boolean {
  return OFFERED_TYPES.some((x) => x.id === id);
}

export const CATEGORY_GUIDE: { value: WaCategory; label: string; tagline: string; cost: string; examples: string[] }[] = [
  {
    value: "MARKETING",
    label: "Marketing",
    tagline: "Promotion and engagement",
    cost: "Higher cost",
    examples: ["Promotions, offers, product launches", "Abandoned-cart and re-engagement messages", "Event invitations and announcements"],
  },
  {
    value: "UTILITY",
    label: "Utility",
    tagline: "Transactional and informational",
    cost: "Lower cost",
    examples: ["Order confirmations and shipping updates", "Appointment reminders", "Payment receipts and account alerts"],
  },
  {
    value: "AUTHENTICATION",
    label: "Authentication",
    tagline: "One-time passwords and verification",
    cost: "Lower cost",
    examples: ["Verification codes (OTP)", "Login confirmations", "Two-factor authentication"],
  },
];

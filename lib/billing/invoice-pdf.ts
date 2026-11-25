import "server-only";

import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

import type { Invoice, InvoiceLineItem } from "@/lib/db/schema";

/**
 * Renders an invoice as a one-page A4 PDF for the receipt email. Mirrors the
 * in-app invoice page (`settings/billing/invoices/[id]`) — keep the two in step
 * when fields are added. Uses the built-in Helvetica faces so there is no font
 * file to bundle; characters outside WinAnsi (e.g. Arabic names) are replaced
 * with "?" rather than failing the render.
 */

const ISSUER = {
  name: "ReplyCleverly",
  email: "info@replycleverly.com",
  site: "www.replycleverly.com",
} as const;

const PAGE = { width: 595.28, height: 841.89, margin: 50 } as const;
const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.4, 0.45, 0.53);
const RULE = rgb(0.9, 0.91, 0.93);

function formatMoney(amount: string | null, currency: string): string {
  const n = Number(amount ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(safe);
  } catch {
    return `${safe.toFixed(2)} ${currency}`;
  }
}

function formatDate(value: Date | string | null): string {
  if (!value) return "-";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export async function renderInvoicePdf(invoice: Invoice): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Invoice ${invoice.publicInvoiceNumber}`);
  doc.setAuthor(ISSUER.name);
  const page = doc.addPage([PAGE.width, PAGE.height]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const left = PAGE.margin;
  const right = PAGE.width - PAGE.margin;
  const currency = invoice.currency ?? "USD";
  let y = PAGE.height - PAGE.margin;

  const safeCache = new Map<string, string>();
  const safe = (text: string, font: PDFFont): string => {
    let out = "";
    for (const ch of text.replace(/[\r\n]+/g, " ")) {
      const key = `${font.name}:${ch}`;
      let ok = safeCache.get(key);
      if (ok === undefined) {
        try {
          font.widthOfTextAtSize(ch, 10);
          ok = ch;
        } catch {
          ok = "?";
        }
        safeCache.set(key, ok);
      }
      out += ok;
    }
    return out;
  };

  const text = (
    value: string,
    x: number,
    size: number,
    opts: { bold?: boolean; color?: ReturnType<typeof rgb>; alignRight?: boolean } = {},
  ) => {
    const font = opts.bold ? bold : regular;
    const s = safe(value, font);
    const drawX = opts.alignRight ? x - font.widthOfTextAtSize(s, size) : x;
    page.drawText(s, { x: drawX, y, size, font, color: opts.color ?? INK });
  };
  const rule = (at = y) =>
    page.drawLine({ start: { x: left, y: at }, end: { x: right, y: at }, thickness: 0.75, color: RULE });

  // Header: issuer left, invoice number + status right.
  y -= 18;
  text(ISSUER.name, left, 18, { bold: true });
  text("INVOICE", right, 22, { bold: true, alignRight: true });
  y -= 18;
  text(ISSUER.email, left, 10, { color: MUTED });
  text(invoice.publicInvoiceNumber, right, 10, { color: MUTED, alignRight: true });
  y -= 14;
  text(ISSUER.site, left, 10, { color: MUTED });
  text(invoice.status, right, 10, { bold: true, alignRight: true });
  y -= 22;
  rule();

  // Bill-to (left) and dates (right).
  y -= 24;
  const billTopY = y;
  text("BILLED TO", left, 8, { bold: true, color: MUTED });
  const bt = invoice.billTo;
  const billLines = [
    bt?.organization,
    bt?.name,
    bt?.address1,
    bt?.address2,
    [bt?.city, bt?.state, bt?.postalCode].filter(Boolean).join(", "),
    bt?.country,
    bt?.email,
  ].filter((l): l is string => Boolean(l && l.trim()));
  for (const [i, line] of (billLines.length ? billLines : ["-"]).entries()) {
    y -= 14;
    text(line, left, 10, { bold: i === 0 && Boolean(bt?.organization), color: i === 0 ? INK : INK });
  }
  const billBottomY = y;

  y = billTopY;
  text("Issued", right - 130, 10, { color: MUTED, alignRight: true });
  text(formatDate(invoice.issuedAt), right, 10, { alignRight: true });
  if (invoice.periodStart || invoice.periodEnd) {
    y -= 16;
    text("Service period", right - 130, 10, { color: MUTED, alignRight: true });
    text(
      `${formatDate(invoice.periodStart)} - ${formatDate(invoice.periodEnd)}`,
      right,
      10,
      { alignRight: true },
    );
  }

  y = Math.min(billBottomY, y) - 30;

  // Line items.
  const colQty = right - 190;
  const colUnit = right - 100;
  text("DESCRIPTION", left, 8, { bold: true, color: MUTED });
  text("QTY", colQty, 8, { bold: true, color: MUTED, alignRight: true });
  text("UNIT", colUnit, 8, { bold: true, color: MUTED, alignRight: true });
  text("AMOUNT", right, 8, { bold: true, color: MUTED, alignRight: true });
  y -= 8;
  rule();

  const items = (invoice.lineItems ?? []) as InvoiceLineItem[];
  const descWidth = colQty - left - 50;
  for (const item of items) {
    // Wrap long descriptions onto several lines.
    const words = safe(item.description ?? "", regular).split(" ");
    const wrapped: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (regular.widthOfTextAtSize(next, 10) > descWidth && cur) {
        wrapped.push(cur);
        cur = w;
      } else {
        cur = next;
      }
    }
    if (cur) wrapped.push(cur);

    y -= 18;
    const firstY = y;
    for (const [i, line] of wrapped.entries()) {
      if (i > 0) y -= 13;
      text(line, left, 10);
    }
    const lastY = y;
    y = firstY;
    text(String(item.quantity), colQty, 10, { alignRight: true });
    text(formatMoney(item.unitAmount, currency), colUnit, 10, { alignRight: true });
    text(formatMoney(item.amount, currency), right, 10, { alignRight: true });
    y = lastY - 8;
    rule();
  }

  // Totals.
  const labelX = right - 150;
  y -= 20;
  text("Subtotal", labelX, 10, { color: MUTED });
  text(formatMoney(invoice.subtotal, currency), right, 10, { alignRight: true });
  if (Number(invoice.discount ?? 0) > 0) {
    y -= 16;
    text(invoice.couponCode ? `Discount (${invoice.couponCode})` : "Discount", labelX, 10, {
      color: MUTED,
    });
    text(`-${formatMoney(invoice.discount, currency)}`, right, 10, { alignRight: true });
  }
  y -= 10;
  page.drawLine({
    start: { x: labelX, y },
    end: { x: right, y },
    thickness: 0.75,
    color: RULE,
  });
  y -= 18;
  text("Total paid", labelX, 12, { bold: true });
  text(formatMoney(invoice.total, currency), right, 12, { bold: true, alignRight: true });

  // Payment details.
  const details: Array<[string, string]> = [];
  if (invoice.cardBrand || invoice.cardLast4) {
    details.push([
      "PAYMENT METHOD",
      `${invoice.cardBrand ?? "Card"}${invoice.cardLast4 ? ` ending ${invoice.cardLast4}` : ""}`,
    ]);
  }
  if (invoice.transactionId) details.push(["REFERENCE", invoice.transactionId]);
  if (invoice.skipcashPaymentId) details.push(["PAYMENT ID", invoice.skipcashPaymentId]);
  if (details.length) {
    y -= 34;
    rule();
    for (const [label, value] of details) {
      y -= 20;
      text(label, left, 8, { bold: true, color: MUTED });
      text(value, left + 110, 9);
    }
  }

  y = PAGE.margin + 6;
  text("Thank you for your business.", PAGE.width / 2 - 62, 9, { color: MUTED });

  return doc.save();
}

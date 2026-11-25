"use client";

import { Printer } from "lucide-react";

/**
 * Prints / saves-as-PDF the current invoice via the browser's print dialog.
 * Hidden from the printed output itself (`print:hidden`).
 */
export function InvoicePrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition hover:bg-surface-hover print:hidden"
    >
      <Printer className="size-4" aria-hidden />
      Print / Download PDF
    </button>
  );
}

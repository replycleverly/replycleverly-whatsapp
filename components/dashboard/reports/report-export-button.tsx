"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

/**
 * Downloads the page's report as .xlsx. The workbook is built by
 * /api/reports/export/<report> from the page's current URL params (date
 * range, booking period), so the file covers exactly what is on screen.
 */
export function ReportExportButton({ report }: { report: string }) {
  const searchParams = useSearchParams();
  const [pending, setPending] = useState(false);

  async function download() {
    setPending(true);
    try {
      const qs = searchParams.toString();
      const res = await fetch(
        `/api/reports/export/${report}${qs ? `?${qs}` : ""}`,
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        toast.error(body?.error ?? "The report could not be exported.");
        return;
      }
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const filename =
        /filename="([^"]+)"/.exec(disposition)?.[1] ?? `${report}-report.xlsx`;
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("The report could not be exported.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      className="h-[38px] rounded-[10px]"
      onClick={download}
      disabled={pending}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <FileSpreadsheet className="size-4" aria-hidden />
      )}
      Export Excel
    </Button>
  );
}

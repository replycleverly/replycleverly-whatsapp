"use client";

import { ClipboardList, Copy, ExternalLink, FileText, MessageSquareText, Pencil, Plus, Rocket, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getFlowPreviewAction, publishFlowAction, removeFlowAction } from "@/lib/whatsapp-campaigns/flow-actions";
import { FLOW_CATEGORIES } from "@/lib/whatsapp-campaigns/flow-schema";
import { cn } from "@/lib/utils";

import { WaPageHeader } from "./page-header";

export type FlowListItem = {
  id: string;
  name: string;
  category: string;
  status: string;
  questions: number;
  metaFlowId: string | null;
  problems: string[];
  updatedAt: string;
};

const STATUS_STYLE: Record<string, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  PUBLISHED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  DEPRECATED: "bg-red-500/15 text-red-700 dark:text-red-400",
};
const STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", PUBLISHED: "Published", DEPRECATED: "Retired" };

const BASE = "/dashboard/marketing/whatsapp";

export function FlowsList({ items }: { items: FlowListItem[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [toRemove, setToRemove] = useState<FlowListItem | null>(null);
  const [toPublish, setToPublish] = useState<FlowListItem | null>(null);

  const run = (fn: () => Promise<{ error: string } | { success: true }>, ok: string) =>
    startTransition(async () => {
      const r = await fn();
      if ("error" in r) toast.error(r.error);
      else toast.success(ok);
      router.refresh();
    });

  function tryIt(id: string) {
    startTransition(async () => {
      const r = await getFlowPreviewAction(id);
      if ("error" in r) toast.error(r.error);
      else window.open(r.url, "_blank", "noopener,noreferrer");
    });
  }

  return (
    <>
      <WaPageHeader
        title="Forms"
        description="Build a short form that opens inside WhatsApp (sign-up, booking, survey). Send it in a template and see the answers in the campaign report."
        actions={
          <>
            <Link href={`${BASE}/templates`} className="btn-secondary">
              <MessageSquareText className="size-3.5" aria-hidden /> Templates
            </Link>
            <Link href={`${BASE}/flows/builder`} className="btn-accent">
              <Plus className="size-3.5" aria-hidden /> New form
            </Link>
          </>
        }
      />

      {items.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <ClipboardList className="mb-3 size-9 text-muted-foreground" aria-hidden />
          <h2 className="font-display text-lg font-bold">No forms yet</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Add your questions, publish the form, then pick it when you create a Flows template. Customers fill it in
            without leaving WhatsApp.
          </p>
          <Link href={`${BASE}/flows/builder`} className="btn-accent mt-5">
            <Plus className="size-3.5" aria-hidden /> Create your first form
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Form</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Questions</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((f) => {
                const cat = FLOW_CATEGORIES.find((c) => c.value === f.category)?.label ?? f.category;
                return (
                  <TableRow key={f.id}>
                    <TableCell className="max-w-[320px]">
                      <p className="truncate font-medium">{f.name}</p>
                      <p className="truncate text-[12.5px] text-muted-foreground">
                        {cat} · updated {new Date(f.updatedAt).toLocaleDateString()}
                      </p>
                      {f.problems.length > 0 ? (
                        <p className="mt-1 text-[12.5px] font-medium text-amber-700 dark:text-amber-400">Meta found a problem: {f.problems[0]}</p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn("border-0", STATUS_STYLE[f.status])}>{STATUS_LABEL[f.status] ?? f.status}</Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{f.questions}</TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {f.status === "DRAFT" ? (
                          <Link href={`${BASE}/flows/builder?id=${f.id}`} className="btn-secondary !px-3 !py-1.5 text-[13px]">
                            <Pencil className="size-3.5" aria-hidden /> Edit
                          </Link>
                        ) : null}
                        {f.metaFlowId && f.status !== "DEPRECATED" ? (
                          <button type="button" className="btn-secondary !px-3 !py-1.5 text-[13px]" disabled={pending} onClick={() => tryIt(f.id)}>
                            <ExternalLink className="size-3.5" aria-hidden /> Try it
                          </button>
                        ) : null}
                        {f.status === "DRAFT" && f.metaFlowId && f.problems.length === 0 ? (
                          <button type="button" className="btn-accent !px-3 !py-1.5 text-[13px]" disabled={pending} onClick={() => setToPublish(f)}>
                            <Rocket className="size-3.5" aria-hidden /> Publish
                          </button>
                        ) : null}
                        {f.status === "PUBLISHED" && f.metaFlowId ? (
                          <Link href={`${BASE}/template-wizard?type=flows&flow=${encodeURIComponent(f.metaFlowId)}`} className="btn-accent !px-3 !py-1.5 text-[13px]">
                            <FileText className="size-3.5" aria-hidden /> Use in a template
                          </Link>
                        ) : null}
                        <Link href={`${BASE}/flows/builder?copy=${f.id}`} className="btn-secondary !px-3 !py-1.5 text-[13px]">
                          <Copy className="size-3.5" aria-hidden /> Make a copy
                        </Link>
                        {f.status !== "DEPRECATED" ? (
                          <button type="button" className="btn-secondary !px-3 !py-1.5 text-[13px]" disabled={pending} onClick={() => setToRemove(f)}>
                            <Trash2 className="size-3.5" aria-hidden /> {f.status === "PUBLISHED" ? "Retire" : "Delete"}
                          </button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <AlertDialog open={!!toPublish} onOpenChange={(o) => !o && setToPublish(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publish “{toPublish?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Once published, customers can open it from a template. A published form can&apos;t be changed: to change it later you make a
              copy and publish that instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const t = toPublish; setToPublish(null); if (t) run(() => publishFlowAction(t.id), "Form published."); }}>Publish</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!toRemove} onOpenChange={(o) => !o && setToRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{toRemove?.status === "PUBLISHED" ? "Retire" : "Delete"} “{toRemove?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {toRemove?.status === "PUBLISHED"
                ? "A published form can't be deleted at Meta, so it is retired. Templates that open it will stop being able to. Answers already collected stay in your campaign reports."
                : "The draft is deleted from ReplyCleverly and from Meta."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const t = toRemove; setToRemove(null); if (t) run(() => removeFlowAction(t.id), t.status === "PUBLISHED" ? "Form retired." : "Form deleted."); }}>
              {toRemove?.status === "PUBLISHED" ? "Retire" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

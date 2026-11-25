"use client";

import { Copy, Eye, MessageSquareText, Pencil, Plus, RefreshCw, Search, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  deleteTemplateAction,
  duplicateTemplateAction,
  syncTemplatesAction,
  toggleFavoriteTemplateAction,
} from "@/lib/whatsapp-campaigns/template-actions";
import { displayStatus, formFromComponents, type DisplayStatus } from "@/lib/whatsapp-campaigns/template-status";
import { OFFERED_TYPES, templateTypeInfo, type WaTemplateType } from "@/lib/whatsapp-campaigns/template-types";
import { summarizeComponents } from "@/lib/whatsapp-campaigns/template-schema";
import { cn } from "@/lib/utils";

import { WaPageHeader } from "./page-header";
import { ACCENT, TypeIcon } from "./template-picker";
import { TemplatePreview } from "./template-preview";

export type TemplateListItem = {
  id: string;
  name: string;
  category: string;
  language: string;
  status: string;
  rejectionReason: string | null;
  components: unknown;
  updatedAt: string | null;
  /** How many campaigns have used this template. */
  usedIn: number;
  isFavorite: boolean;
};

const STATUS_STYLE: Record<DisplayStatus, string> = {
  Draft: "bg-muted text-muted-foreground",
  Pending: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  Approved: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  Rejected: "bg-red-500/15 text-red-700 dark:text-red-400",
  Paused: "bg-orange-500/15 text-orange-700 dark:text-orange-400",
  Disabled: "bg-red-500/15 text-red-700 dark:text-red-400",
  Other: "bg-muted text-muted-foreground",
};

const FILTERS = ["All", "Favorites", "Approved", "Rejected", "Pending", "Paused", "Draft", "Disabled"] as const;
type Filter = (typeof FILTERS)[number];

function typeOf(t: TemplateListItem): WaTemplateType {
  return formFromComponents({ name: t.name, language: t.language, category: t.category, components: t.components }).type;
}

export function TemplatesList({ items: allItems }: { items: TemplateListItem[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [categoryFilter, setCategoryFilter] = useState<"all" | "MARKETING" | "UTILITY" | "AUTHENTICATION">("all");
  const [typeFilter, setTypeFilter] = useState<"all" | WaTemplateType>("all");
  const [favs, setFavs] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<TemplateListItem | null>(null);
  const isFav = (t: TemplateListItem) => favs[t.id] ?? t.isFavorite;
  const q = query.trim().toLowerCase();
  const rows = useMemo(() => allItems.map((t) => ({ t, type: typeOf(t), summary: summarizeComponents(t.components) })), [allItems]);
  const matchesFilter = (t: TemplateListItem, f: Filter) =>
    f === "All" ? true : f === "Favorites" ? isFav(t) : displayStatus(t.status) === f;
  const visible = rows.filter(
    ({ t, type, summary }) =>
      matchesFilter(t, filter) &&
      (categoryFilter === "all" || t.category === categoryFilter) &&
      (typeFilter === "all" || type === typeFilter) &&
      (!q || t.name.toLowerCase().includes(q) || summary.bodyText.toLowerCase().includes(q)),
  );
  const countFor = (f: Filter) => allItems.filter((t) => matchesFilter(t, f)).length;
  const [pending, startTransition] = useTransition();
  const [toDelete, setToDelete] = useState<TemplateListItem | null>(null);

  const refresh = () =>
    startTransition(async () => {
      const r = await syncTemplatesAction();
      if ("error" in r) toast.error(r.error);
      else toast.success(`Statuses refreshed from Meta (${r.updated} updated, ${r.added} new).`);
      router.refresh();
    });

  const duplicate = (id: string) =>
    startTransition(async () => {
      const r = await duplicateTemplateAction(id);
      if ("error" in r) return void toast.error(r.error);
      router.push(`/dashboard/marketing/whatsapp/template-wizard?id=${r.templateId}`);
    });

  const toggleFav = (t: TemplateListItem) => {
    const next = !isFav(t);
    setFavs((f) => ({ ...f, [t.id]: next }));
    void toggleFavoriteTemplateAction(t.id, next).then((r) => {
      if ("error" in r) {
        setFavs((f) => ({ ...f, [t.id]: !next }));
        toast.error(r.error);
      }
    });
  };

  const confirmDelete = () => {
    const t = toDelete;
    if (!t) return;
    startTransition(async () => {
      const r = await deleteTemplateAction(t.id);
      setToDelete(null);
      if ("error" in r) toast.error(r.error);
      else toast.success("Template deleted.");
      router.refresh();
    });
  };

  const previewForm = preview
    ? formFromComponents({ name: preview.name, language: preview.language, category: preview.category, components: preview.components })
    : null;

  return (
    <>
      <WaPageHeader
        title="Message templates"
        description="WhatsApp only lets you start a conversation with an approved template. Create one, send it to Meta for review, and use it in a campaign once it shows Approved."
        actions={
          <>
            <button type="button" className="btn-secondary" onClick={refresh} disabled={pending}>
              <RefreshCw className={cn("size-3.5", pending && "animate-spin")} aria-hidden />
              Refresh status
            </button>
            <Link href="/dashboard/marketing/whatsapp/library" className="btn-secondary">
              Template library
            </Link>
            <Link href="/dashboard/marketing/whatsapp/flows" className="btn-secondary">
              Forms (Flows)
            </Link>
            <Link href="/dashboard/marketing/whatsapp/template-wizard" className="btn-accent">
              <Plus className="size-3.5" aria-hidden />
              New template
            </Link>
          </>
        }
      />

      {allItems.length > 0 ? (
        <div className="mb-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] transition-colors",
                  filter === f ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "border-[var(--border)] hover:bg-[var(--bg-hover)]",
                  f !== "All" && countFor(f) === 0 && filter !== f && "opacity-50",
                )}
              >
                {f === "Favorites" ? <Star className="size-3.5" aria-hidden /> : null}
                {f} <span className="text-muted-foreground">{countFor(f)}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input className="dashboard-input w-[260px] pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search templates…" />
            </div>
            <Select value={categoryFilter} onValueChange={(v) => setCategoryFilter(v as typeof categoryFilter)}>
              <SelectTrigger className="dashboard-input h-10 w-[190px]" aria-label="Category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                <SelectItem value="MARKETING">Marketing</SelectItem>
                <SelectItem value="UTILITY">Utility</SelectItem>
                <SelectItem value="AUTHENTICATION">Authentication</SelectItem>
              </SelectContent>
            </Select>
            <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as typeof typeFilter)}>
              <SelectTrigger className="dashboard-input h-10 w-[200px]" aria-label="Type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {OFFERED_TYPES.map((x) => (
                  <SelectItem key={x.id} value={x.id}>
                    {x.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}

      {allItems.length > 0 && visible.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">No templates match your filters.</p>
      ) : allItems.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <MessageSquareText className="mb-3 size-9 text-muted-foreground" aria-hidden />
          <h2 className="font-display text-lg font-bold">No templates yet</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Pick a template type, write your message and send it to Meta for review. Already have templates on your WhatsApp account? Press Refresh status to bring them in.
          </p>
          <Link href="/dashboard/marketing/whatsapp/template-wizard" className="btn-accent mt-5">
            <Plus className="size-3.5" aria-hidden />
            Create your first template
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10" />
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="hidden 2xl:table-cell">Category</TableHead>
                <TableHead className="hidden xl:table-cell">Language</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden 2xl:table-cell">Used in</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map(({ t, type, summary: s }) => {
                const ds = displayStatus(t.status);
                const ti = templateTypeInfo(type);
                const a = ACCENT[ti.accent];
                return (
                  <TableRow key={t.id}>
                    <TableCell className="pr-0">
                      <button type="button" onClick={() => toggleFav(t)} aria-label={isFav(t) ? "Remove from favorites" : "Add to favorites"} className="rounded-md p-1 text-muted-foreground hover:text-amber-500">
                        <Star className={cn("size-4", isFav(t) && "fill-amber-400 text-amber-500")} aria-hidden />
                      </button>
                    </TableCell>
                    <TableCell className="max-w-[320px]">
                      <div className="truncate font-medium">{t.name}</div>
                      <div className="truncate text-[12.5px] text-muted-foreground">{s.bodyText || (type === "auth" ? "One-time verification code" : "No content yet")}</div>
                      {ds === "Rejected" && t.rejectionReason ? <p className="mt-1 text-[12.5px] text-red-600 dark:text-red-400">{t.rejectionReason}</p> : null}
                    </TableCell>
                    <TableCell>
                      <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold", a.chip)}>
                        <TypeIcon icon={ti.icon} className="size-3" /> {ti.label}
                      </span>
                    </TableCell>
                    <TableCell className="hidden 2xl:table-cell">{t.category === "MARKETING" ? "Marketing" : t.category === "UTILITY" ? "Utility" : "Authentication"}</TableCell>
                    <TableCell className="hidden xl:table-cell">{t.language}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn("border-0", STATUS_STYLE[ds])}>
                        {ds}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden text-[13.5px] text-muted-foreground 2xl:table-cell">{t.usedIn > 0 ? `${t.usedIn} campaign${t.usedIn === 1 ? "" : "s"}` : "—"}</TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex gap-1">
                        <button type="button" className="btn-secondary !px-2.5 !py-1.5" onClick={() => setPreview(t)} aria-label={`Preview ${t.name}`} title="Preview">
                          <Eye className="size-3.5" aria-hidden />
                        </button>
                        <Link
                          href={`/dashboard/marketing/whatsapp/template-wizard?id=${t.id}`}
                          className="btn-secondary !px-2.5 !py-1.5"
                          aria-label={`Edit ${t.name}`}
                          title={ds === "Pending" ? "Meta is reviewing this template. You can view it, but changes need to wait." : "Edit"}
                        >
                          <Pencil className="size-3.5" aria-hidden />
                        </Link>
                        <button type="button" className="btn-secondary !px-2.5 !py-1.5" onClick={() => duplicate(t.id)} disabled={pending} aria-label={`Duplicate ${t.name}`} title="Duplicate as a new draft">
                          <Copy className="size-3.5" aria-hidden />
                        </button>
                        <button type="button" className="btn-secondary !px-2.5 !py-1.5" onClick={() => setToDelete(t)} disabled={pending} aria-label={`Delete ${t.name}`} title="Delete">
                          <Trash2 className="size-3.5" aria-hidden />
                        </button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader>
            <DialogTitle>{preview?.name}</DialogTitle>
            <DialogDescription>How customers see this template.</DialogDescription>
          </DialogHeader>
          <div className="flex justify-center">{previewForm ? <TemplatePreview form={previewForm} /> : null}</div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{toDelete?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {toDelete && toDelete.status !== "DRAFT"
                ? "This also deletes the template from your WhatsApp account at Meta. Meta won't let you reuse the same name for up to 30 days."
                : "This draft will be removed."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

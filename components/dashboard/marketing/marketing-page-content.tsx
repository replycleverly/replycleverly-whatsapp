"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Megaphone, Mail, MessageCircle, Smartphone } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { CampaignRow } from "@/lib/db/schema";
import type { CampaignStatusFilter } from "@/lib/marketing/queries";
import {
  createCampaignAction,
  deleteCampaignAction,
} from "@/lib/marketing/actions";

type Channel = "SMS" | "WHATSAPP" | "EMAIL";

type Props = { campaigns: CampaignRow[]; status: CampaignStatusFilter };

/** Clearly-visible field styling for the dialog inputs (overrides the faint
 *  default ui borders regardless of Tailwind layer order). */
const FIELD_CLASS =
  "dashboard-input !border !border-[var(--border)] !bg-[var(--bg-input)] !text-[var(--text-primary)]";

const TABS: { key: CampaignStatusFilter; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "DRAFT", label: "Draft" },
  { key: "SCHEDULED", label: "Scheduled" },
  { key: "SENT", label: "Sent" },
  { key: "PAUSED", label: "Paused" },
];

function channelIcon(c: string) {
  if (c === "EMAIL") return Mail;
  if (c === "WHATSAPP") return MessageCircle;
  return Smartphone;
}
function statusVariant(s: string): "default" | "secondary" | "destructive" | "outline" {
  if (s === "SENT") return "default";
  if (s === "SCHEDULED" || s === "SENDING") return "secondary";
  if (s === "FAILED") return "destructive";
  return "outline";
}

export function MarketingPageContent({ campaigns, status }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [channel, setChannel] = useState<Channel>("EMAIL");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [error, setError] = useState<string | null>(null);

  function go(s: CampaignStatusFilter) {
    router.push(s === "ALL" ? "/dashboard/marketing" : `/dashboard/marketing?status=${s}`);
  }

  function create() {
    setError(null);
    startTransition(async () => {
      const res = await createCampaignAction({
        name,
        channel,
        subject: channel === "EMAIL" ? subject : null,
        body,
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
      });
      if ("error" in res) return setError(res.error);
      setOpen(false);
      setName("");
      setSubject("");
      setBody("");
      setScheduledAt("");
      setChannel("EMAIL");
      router.refresh();
    });
  }

  function remove(id: string) {
    if (!window.confirm("Delete this campaign?")) return;
    startTransition(async () => {
      await deleteCampaignAction(id);
      router.refresh();
    });
  }

  return (
    <div className="relative">
      {/* Coming soon — frosted overlay over the in-progress Marketing page.
          Uses theme tokens so it dims correctly in both light and dark mode. */}
      <div className="pointer-events-auto absolute inset-0 z-20 flex items-center justify-center rounded-[16px] bg-surface-app/60 backdrop-blur-[6px]">
        <div className="flex flex-col items-center gap-2 rounded-[16px] border border-border bg-card/90 px-8 py-6 text-center shadow-sm">
          <i
            className="ti ti-speakerphone text-[28px] text-[var(--accent)]"
            aria-hidden
          />
          <div className="font-display text-xl font-bold text-foreground">
            Coming soon
          </div>
          <p className="max-w-xs text-sm text-muted-foreground">
            Marketing campaigns (SMS, WhatsApp & email) are on the way — this
            section will be enabled shortly.
          </p>
        </div>
      </div>

      <div
        aria-hidden
        className="pointer-events-none select-none flex flex-col gap-6"
      >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Marketing</h1>
          <p className="text-sm text-muted-foreground">
            Create SMS, WhatsApp and email campaigns to your contacts.
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="size-4" /> New campaign
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Button
            key={t.key}
            size="sm"
            variant={status === t.key ? "default" : "outline"}
            onClick={() => go(t.key)}
          >
            {t.label}
          </Button>
        ))}
      </div>

      <div className="overflow-hidden rounded-[16px] border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Channel</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Scheduled</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {campaigns.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                  <Megaphone className="mx-auto mb-2 size-6 opacity-50" />
                  No campaigns yet.
                </TableCell>
              </TableRow>
            ) : (
              campaigns.map((c) => {
                const Icon = channelIcon(c.channel);
                return (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5">
                        <Icon className="size-4" />
                        {c.channel.charAt(0) + c.channel.slice(1).toLowerCase()}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(c.status)}>{c.status}</Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {c.scheduledAt
                        ? new Date(c.scheduledAt).toLocaleString()
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="icon" variant="ghost" onClick={() => remove(c.id)} aria-label="Delete">
                        <Trash2 className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New campaign</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="m-name">Campaign name</Label>
              <Input id="m-name" className={FIELD_CLASS} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label>Channel</Label>
              <Select value={channel} onValueChange={(v) => setChannel(v as Channel)}>
                <SelectTrigger className={`${FIELD_CLASS} w-full`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="EMAIL">Email</SelectItem>
                  <SelectItem value="SMS">SMS</SelectItem>
                  <SelectItem value="WHATSAPP">WhatsApp</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {channel === "EMAIL" ? (
              <div className="grid gap-2">
                <Label htmlFor="m-subject">Subject</Label>
                <Input id="m-subject" className={FIELD_CLASS} value={subject} onChange={(e) => setSubject(e.target.value)} />
              </div>
            ) : null}
            <div className="grid gap-2">
              <Label htmlFor="m-body">Message</Label>
              <Textarea id="m-body" className={FIELD_CLASS} rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="m-sched">Schedule (optional)</Label>
              <Input
                id="m-sched"
                type="datetime-local"
                className={FIELD_CLASS}
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Leave empty to save as draft. Actual sending is enabled when the
                SMS/WhatsApp/email provider is connected.
              </p>
            </div>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={isPending}>
              {isPending ? "Saving…" : "Create campaign"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  createTicketAction,
  uploadTicketImageAction,
  type TicketAttachmentInput,
} from "@/lib/tickets/actions";

type PriorityKey = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

/**
 * Field styling for the form. The base ui/Input + ui/Textarea ship with
 * `border-input bg-transparent` Tailwind utilities which sit in the `utilities`
 * layer and therefore override the `.dashboard-input` component-layer rules,
 * leaving the boxes effectively borderless. We re-assert a clearly visible
 * border + input background here with `!` (important) utilities so every field
 * is outlined regardless of layer ordering. Kept in JS (no CSS edits).
 */
const FIELD_CLASS =
  "dashboard-input !border !border-[var(--border)] !bg-[var(--bg-input)] !text-[var(--text-primary)]";

/** Client-side limits for ticket image attachments (mirrors the server). */
const MAX_TICKET_IMAGES = 5;
const MAX_TICKET_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const TICKET_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
const ALLOWED_TICKET_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

/** A locally-selected image awaiting upload on submit. */
type SelectedImage = {
  id: string;
  file: File;
  preview: string;
};

const CHANNEL_OPTIONS: { value: string; label: string }[] = [
  { value: "web", label: "Website Chat" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "voice", label: "Voice" },
  { value: "messenger", label: "Messenger" },
  { value: "threads", label: "Threads" },
  { value: "youtube", label: "YouTube" },
  { value: "telegram", label: "Telegram" },
];

/** What the form starts with; the chat panel fills these from the conversation. */
export type CreateTicketInitial = {
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  /** A conversation channel key (web, whatsapp, …). Defaults to "web". */
  channel?: string;
  subject?: string;
  description?: string;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: CreateTicketInitial;
  /** Links the ticket to this chat; the server allows one open ticket per chat. */
  conversationId?: string | null;
  onCreated?: () => void;
};

/**
 * The "New ticket" form, shared by the Tickets page and the chat's contact
 * panel, in a side panel so the chat stays in view beside it. The form mounts only while the panel is open, so every open starts
 * from `initial` rather than from whatever was typed last time.
 */
export function CreateTicketSheet({
  open,
  onOpenChange,
  initial,
  conversationId,
  onCreated,
}: Props) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-lg">
        <SheetHeader className="border-b pr-12">
          <SheetTitle className="text-lg">New ticket</SheetTitle>
          <SheetDescription>
            {conversationId
              ? "Raised from this conversation and linked to it."
              : "Log a customer's issue for follow-up."}
          </SheetDescription>
        </SheetHeader>
        <CreateTicketForm
          initial={initial}
          conversationId={conversationId}
          onClose={() => onOpenChange(false)}
          onCreated={onCreated}
        />
      </SheetContent>
    </Sheet>
  );
}

function CreateTicketForm({
  initial,
  conversationId,
  onClose,
  onCreated,
}: {
  initial?: CreateTicketInitial;
  conversationId?: string | null;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [customerName, setCustomerName] = useState(initial?.customerName ?? "");
  const [customerEmail, setCustomerEmail] = useState(
    initial?.customerEmail ?? "",
  );
  const [customerPhone, setCustomerPhone] = useState(
    initial?.customerPhone ?? "",
  );
  const [createChannel, setCreateChannel] = useState(initial?.channel ?? "web");
  const [subject, setSubject] = useState(initial?.subject ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [priority, setPriority] = useState<PriorityKey>("MEDIUM");
  const [createError, setCreateError] = useState<string | null>(null);
  const [images, setImages] = useState<SelectedImage[]>([]);
  const [imageNotice, setImageNotice] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Free the preview blobs when the form goes away (closed or created).
  const imagesRef = useRef(images);
  imagesRef.current = images;
  useEffect(
    () => () =>
      imagesRef.current.forEach((img) => URL.revokeObjectURL(img.preview)),
    [],
  );

  function onSelectImages(fileList: FileList | null) {
    setImageNotice(null);
    if (!fileList || fileList.length === 0) return;

    const incoming = Array.from(fileList);
    const accepted: SelectedImage[] = [];
    let notice: string | null = null;

    for (const file of incoming) {
      if (images.length + accepted.length >= MAX_TICKET_IMAGES) {
        notice = `You can attach up to ${MAX_TICKET_IMAGES} images.`;
        break;
      }
      if (!ALLOWED_TICKET_IMAGE_TYPES.has(file.type)) {
        notice = "Images must be PNG, JPEG, WebP, or GIF.";
        continue;
      }
      if (file.size > MAX_TICKET_IMAGE_BYTES) {
        notice = "Each image must be 5 MB or smaller.";
        continue;
      }
      accepted.push({
        id: `${file.name}-${file.size}-${file.lastModified}-${Math.random()
          .toString(36)
          .slice(2, 8)}`,
        file,
        preview: URL.createObjectURL(file),
      });
    }

    if (accepted.length) setImages((prev) => [...prev, ...accepted]);
    if (notice) setImageNotice(notice);
  }

  function removeImage(id: string) {
    setImageNotice(null);
    setImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((img) => img.id !== id);
    });
  }

  function create() {
    setCreateError(null);
    setImageNotice(null);
    startTransition(async () => {
      // Upload selected images to R2 first (cap MAX_TICKET_IMAGES). Any failure
      // is surfaced inline and aborts creation so we never persist broken links.
      const uploaded: TicketAttachmentInput[] = [];
      for (const img of images.slice(0, MAX_TICKET_IMAGES)) {
        const fd = new FormData();
        fd.append("file", img.file);
        const up = await uploadTicketImageAction(fd);
        if (!up.ok) {
          setCreateError(`Image upload failed: ${up.error}`);
          return;
        }
        uploaded.push({ name: up.name, url: up.url, mime: up.mime });
      }

      const res = await createTicketAction({
        subject,
        description,
        priority,
        channel: createChannel,
        conversationId: conversationId ?? null,
        customerName,
        customerEmail,
        customerPhone,
        attachments: uploaded,
      });
      if ("error" in res) {
        setCreateError(res.error);
        return;
      }
      onClose();
      onCreated?.();
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        <div className="grid gap-2">
          <Label htmlFor="t-cust-name">Customer Name</Label>
          <Input
            id="t-cust-name"
            className={FIELD_CLASS}
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="e.g. Jane Doe"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="t-cust-email">Email</Label>
            <Input
              id="t-cust-email"
              type="email"
              className={FIELD_CLASS}
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
              placeholder="jane@example.com"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="t-cust-phone">Phone</Label>
            <Input
              id="t-cust-phone"
              type="tel"
              className={FIELD_CLASS}
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="+1 555 000 0000"
            />
          </div>
        </div>
        <div className="grid gap-2">
          <Label>Channel</Label>
          <Select
            value={createChannel}
            onValueChange={(v) => setCreateChannel(v)}
          >
            <SelectTrigger className={`${FIELD_CLASS} w-full`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHANNEL_OPTIONS.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="t-subject">Subject</Label>
          <Input
            id="t-subject"
            className={FIELD_CLASS}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="t-desc">Customer Complaint</Label>
          <Textarea
            id="t-desc"
            rows={4}
            className={FIELD_CLASS}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the customer's issue or complaint…"
          />
        </div>
        <div className="grid gap-2">
          <Label>Priority</Label>
          <Select
            value={priority}
            onValueChange={(v) => setPriority(v as PriorityKey)}
          >
            <SelectTrigger className={`${FIELD_CLASS} w-full`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="LOW">Low</SelectItem>
              <SelectItem value="MEDIUM">Medium</SelectItem>
              <SelectItem value="HIGH">High</SelectItem>
              <SelectItem value="URGENT">Urgent</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="t-images">
            Attach images{" "}
            <span style={{ fontWeight: 400, color: "var(--text-dim)" }}>
              (optional, up to {MAX_TICKET_IMAGES})
            </span>
          </Label>
          <div
            style={{
              border: "1px dashed var(--border)",
              borderRadius: 10,
              background: "var(--bg-input)",
              padding: 12,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <input
              ref={imageInputRef}
              id="t-images"
              type="file"
              accept={TICKET_IMAGE_ACCEPT}
              multiple
              className="sr-only"
              disabled={images.length >= MAX_TICKET_IMAGES}
              onChange={(e) => {
                onSelectImages(e.target.files);
                e.target.value = "";
              }}
            />
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={images.length >= MAX_TICKET_IMAGES}
                onClick={() => imageInputRef.current?.click()}
              >
                <i className="ti ti-photo-plus" />
                Choose images
              </Button>
              <span style={{ fontSize: 13, color: "var(--text-dim)" }}>
                {images.length > 0
                  ? `${images.length} file${images.length === 1 ? "" : "s"} selected`
                  : "No file chosen"}
              </span>
            </div>
            {images.length > 0 ? (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                }}
              >
                {images.map((img) => (
                  <div
                    key={img.id}
                    style={{
                      position: "relative",
                      width: 72,
                      height: 72,
                      borderRadius: 8,
                      overflow: "hidden",
                      border: "1px solid var(--border)",
                      background: "var(--bg-input)",
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.preview}
                      alt={img.file.name}
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: "cover",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => removeImage(img.id)}
                      title="Remove image"
                      style={{
                        position: "absolute",
                        top: 2,
                        right: 2,
                        width: 20,
                        height: 20,
                        borderRadius: 999,
                        border: "none",
                        background: "rgba(0,0,0,0.6)",
                        color: "#fff",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 12,
                        lineHeight: 1,
                      }}
                    >
                      <i className="ti ti-x" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <div
              style={{
                fontSize: 11.5,
                color: "var(--text-dim)",
              }}
            >
              PNG, JPEG, WebP, or GIF · up to 5 MB each · {images.length}/
              {MAX_TICKET_IMAGES} selected
            </div>
            {imageNotice ? (
              <div style={{ fontSize: 12, color: "var(--danger)" }}>
                {imageNotice}
              </div>
            ) : null}
          </div>
        </div>
        {createError ? (
          <p className="text-sm text-destructive">{createError}</p>
        ) : null}
      </div>

      <div className="flex justify-end gap-2 border-t p-4">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={create} disabled={isPending}>
          {isPending ? "Creating…" : "Create ticket"}
        </Button>
      </div>
    </div>
  );
}

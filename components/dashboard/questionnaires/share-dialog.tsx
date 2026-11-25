"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { QRCodeCanvas } from "qrcode.react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { QuestionnaireStatus } from "@/lib/questionnaires/definitions";

import { copyPublicLink, publicQuestionnaireUrl } from "./copy-link";

/**
 * How customers reach a questionnaire: a link, or a QR code that opens the
 * same link. Shown from the builder, from the list's menu, and right after
 * publishing.
 */
export function ShareDialog({
  open,
  onOpenChange,
  token,
  title,
  status,
  justPublished = false,
  fromBuilder = false,
  onNewLink,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  token: string;
  title: string;
  status: QuestionnaireStatus;
  justPublished?: boolean;
  /** In the builder the footer offers "Keep editing" and "All questionnaires". */
  fromBuilder?: boolean;
  /** When given, offers to replace the link (the old one stops working). */
  onNewLink?: () => void;
}) {
  const [tab, setTab] = useState<"link" | "qr">("link");
  const canvasRef = useRef<HTMLDivElement>(null);
  const url = open ? publicQuestionnaireUrl(token) : "";
  const close = () => onOpenChange(false);

  const downloadQr = () => {
    const canvas = canvasRef.current?.querySelector("canvas");
    if (!canvas) return;
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = `${(title || "questionnaire").replace(/[^\w-]+/g, "-").toLowerCase()}-qr.png`;
    link.click();
    toast.success("QR code downloaded.");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{justPublished ? "Your questionnaire is live" : "Share your questionnaire"}</DialogTitle>
          <DialogDescription>Customers can answer it from a link or by scanning a QR code.</DialogDescription>
        </DialogHeader>

        {status !== "published" && (
          <Alert>
            <AlertDescription>
              {status === "closed"
                ? "This questionnaire is closed. Reopen it so customers can answer."
                : "This questionnaire is still a draft. Publish it so customers can answer."}
            </AlertDescription>
          </Alert>
        )}

        <Tabs value={tab} onValueChange={(value) => setTab(value as "link" | "qr")}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="link">Link</TabsTrigger>
            <TabsTrigger value="qr">QR code</TabsTrigger>
          </TabsList>

          <TabsContent value="link" className="grid gap-2 pt-2">
            <Label htmlFor="shurl">Questionnaire link</Label>
            <div className="flex gap-2">
              <Input
                id="shurl"
                readOnly
                value={url}
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button type="button" onClick={() => void copyPublicLink(token)}>
                Copy link
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              Anyone with this link can answer. It stops working when the questionnaire closes.
            </p>
          </TabsContent>

          <TabsContent value="qr" className="grid justify-items-center gap-3 pt-2">
            <div ref={canvasRef} className="rounded-2xl border bg-white p-3.5 leading-[0]">
              {url && <QRCodeCanvas value={url} size={176} level="M" marginSize={0} fgColor="#111827" />}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button type="button" onClick={downloadQr}>
                Download QR code
              </Button>
              <Button type="button" variant="outline" onClick={() => void copyPublicLink(token)}>
                Copy link
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">Scanning opens the same link.</p>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          {onNewLink && (
            <Button type="button" variant="outline" className="sm:mr-auto" onClick={onNewLink}>
              New link
            </Button>
          )}
          {fromBuilder ? (
            <>
              <Button type="button" variant="outline" onClick={close}>
                Keep editing
              </Button>
              <Button asChild>
                <Link href="/dashboard/questionnaires">All questionnaires</Link>
              </Button>
            </>
          ) : (
            <Button type="button" onClick={close}>
              Done
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

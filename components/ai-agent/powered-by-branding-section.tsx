"use client";

import Image from "next/image";
import { ImagePlus, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, useTransition, type ChangeEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { uploadAiAgentWizardBrandingLogo } from "@/lib/ai-agent/actions";

type PoweredByBrandingSectionProps = {
  teamId: string;
  brandingEnabled: boolean;
  poweredByText: string;
  logoUrl: string | null;
  onBrandingEnabledChange: (value: boolean) => void;
  onPoweredByTextChange: (value: string) => void;
  onLogoUrlChange: (value: string | null) => void;
};

export function PoweredByBrandingSection({
  teamId,
  brandingEnabled,
  poweredByText,
  logoUrl,
  onBrandingEnabledChange,
  onPoweredByTextChange,
  onLogoUrlChange,
}: PoweredByBrandingSectionProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(logoUrl);
  const [isUploadingLogo, startLogoUpload] = useTransition();

  useEffect(() => {
    setPreviewUrl(logoUrl);
  }, [logoUrl]);

  useEffect(() => {
    return () => {
      if (previewUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  function handleLogoSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    if (previewUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }

    const localPreview = URL.createObjectURL(file);
    setPreviewUrl(localPreview);

    const payload = new FormData();
    payload.set("logo", file);

    startLogoUpload(async () => {
      const result = await uploadAiAgentWizardBrandingLogo(teamId, payload);
      if ("error" in result && result.error) {
        toast.error(result.error);
        return;
      }

      const nextLogoUrl = result.logoUrl ?? null;
      onLogoUrlChange(nextLogoUrl);
      if (nextLogoUrl) {
        if (previewUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(previewUrl);
        }
        setPreviewUrl(nextLogoUrl);
      }

      toast.success(result.success ?? "Logo uploaded.");
    });
  }

  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-display text-sm font-bold text-foreground">
          Powered By White Label
        </h3>
        <p className="text-sm text-muted-foreground">
          Customize the powered-by branding shown to customers. These settings
          are saved in ReplyCleverly.
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-[12px] border border-border bg-surface-hover/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-medium text-foreground">Custom branding</p>
          <p className="text-sm text-muted-foreground">
            Enable branded experiences for this business.
          </p>
        </div>
        <Switch
          checked={brandingEnabled}
          onCheckedChange={onBrandingEnabledChange}
          aria-label="Custom branding toggle"
        />
      </div>

      <div className="space-y-2">
        <Label className="text-foreground">Logo</Label>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="sr-only"
          disabled={!brandingEnabled || isUploadingLogo}
          aria-label="Upload branding logo"
          onChange={handleLogoSelect}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!brandingEnabled || isUploadingLogo}
          onClick={() => fileInputRef.current?.click()}
          className="h-11 w-full rounded-[10px] border-dashed border-border text-foreground"
        >
          {isUploadingLogo ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Uploading logo…
            </>
          ) : (
            <>
              <ImagePlus className="size-4" aria-hidden />
              Upload logo
            </>
          )}
        </Button>
      </div>

      <div className="rounded-[16px] border border-dashed border-border bg-surface-hover/40 px-4 py-10">
        {previewUrl ? (
          <div className="flex flex-col items-center gap-3">
            <div className="relative h-24 w-48">
              <Image
                src={previewUrl}
                alt="Branding logo preview"
                fill
                unoptimized
                className="object-contain"
              />
            </div>
            <p className="text-xs text-muted-foreground">Live preview</p>
          </div>
        ) : (
          <p className="text-center text-sm text-muted-foreground">
            Upload a logo to see a preview.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="powered-by-text" className="text-foreground">
          Powered By Text
        </Label>
        <Input
          id="powered-by-text"
          value={poweredByText}
          onChange={(event) => onPoweredByTextChange(event.target.value)}
          disabled={!brandingEnabled}
          placeholder="Powered by ReplyCleverly"
          className="dashboard-input"
        />
      </div>
    </section>
  );
}

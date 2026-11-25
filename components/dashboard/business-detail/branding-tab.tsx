"use client";

import Image from "next/image";
import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type ComponentProps,
} from "react";
import { ImagePlus, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  updateTeamBranding,
  uploadTeamBrandingLogo,
} from "@/lib/business/team-detail/actions";
import type { TeamBrandingData } from "@/lib/business/team-detail/types";

const UPGRADE_MESSAGE =
  "Custom branding is not included on your current plan. Upgrade to enable your logo, powered-by text, and website on customer-facing experiences.";

type BrandingTabProps = {
  teamId: string;
  branding: TeamBrandingData;
  planBrandingAllowed: boolean;
  canEditFields: boolean;
  canToggleBranding: boolean;
};

export function BrandingTab({
  teamId,
  branding,
  planBrandingAllowed,
  canEditFields,
  canToggleBranding,
}: BrandingTabProps) {
  const checkoutHref = `/dashboard/settings/checkout?category=branding&team_id=${teamId}`;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    brandingEnabled: branding.brandingEnabled,
    poweredByText: branding.poweredByText ?? "",
    website: branding.website ?? "",
    logoUrl: branding.logoUrl,
  });
  const [previewUrl, setPreviewUrl] = useState<string | null>(branding.logoUrl);
  const [error, setError] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [isSaving, startSaveTransition] = useTransition();
  const [isUploadingLogo, startLogoTransition] = useTransition();

  const canMutateFields =
    planBrandingAllowed && canEditFields && !isSaving && !isUploadingLogo;
  const canMutateToggle =
    planBrandingAllowed && canToggleBranding && !isSaving && !isUploadingLogo;
  const fieldsDisabled = !canMutateFields || !form.brandingEnabled;

  useEffect(() => {
    return () => {
      if (previewUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  function handleLogoSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setLogoError(null);

    if (previewUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }

    const localPreview = URL.createObjectURL(file);
    setPreviewUrl(localPreview);

    const payload = new FormData();
    payload.set("logo", file);

    startLogoTransition(async () => {
      const result = await uploadTeamBrandingLogo(teamId, payload);
      if (result.error) {
        setLogoError(result.error);
        toast.error(result.error);
        return;
      }

      const nextLogoUrl = result.logoUrl ?? null;
      setForm((current) => ({ ...current, logoUrl: nextLogoUrl }));
      if (nextLogoUrl) {
        if (previewUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(previewUrl);
        }
        setPreviewUrl(nextLogoUrl);
      }

      toast.success(result.success ?? "Logo uploaded.");
    });
  }

  const handleSubmit: NonNullable<ComponentProps<"form">["onSubmit"]> = (
    event,
  ) => {
    event.preventDefault();
    setError(null);

    startSaveTransition(async () => {
      const result = await updateTeamBranding(teamId, form);
      if (result.error) {
        setError(result.error);
        toast.error(result.error);
        return;
      }

      toast.success(result.success ?? "Branding saved.");
    });
  };

  return (
    <Card className="dashboard-card">
      <CardHeader>
        <CardTitle className="font-display text-lg font-bold text-foreground">
          Branding
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Customize how this business appears to customers.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!planBrandingAllowed ? (
          <Alert className="rounded-[12px] border-border bg-surface-hover/60">
            <Sparkles className="size-4 text-foreground" aria-hidden />
            <AlertTitle className="text-foreground">Upgrade required</AlertTitle>
            <AlertDescription className="text-muted-foreground">
              {UPGRADE_MESSAGE}
            </AlertDescription>
            <div className="mt-3">
              <Button
                asChild
                className="h-10 rounded-[10px] dashboard-btn-primary"
              >
                <Link href={checkoutHref}>Upgrade plan to enable branding</Link>
              </Button>
            </div>
          </Alert>
        ) : null}

        {error ? (
          <Alert
            variant="destructive"
            className="rounded-[10px] border-destructive/30 bg-destructive/5"
          >
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {logoError ? (
          <Alert
            variant="destructive"
            className="rounded-[10px] border-destructive/30 bg-destructive/5"
          >
            <AlertTitle>Logo upload failed</AlertTitle>
            <AlertDescription>{logoError}</AlertDescription>
          </Alert>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-6">
          {canToggleBranding ? (
            <div className="flex flex-col gap-3 rounded-[12px] border border-border bg-surface-hover/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium text-foreground">Custom branding</p>
                <p className="text-sm text-muted-foreground">
                  Enable branded experiences for this business.
                </p>
              </div>
              <Switch
                checked={form.brandingEnabled}
                onCheckedChange={(checked) =>
                  setForm((current) => ({
                    ...current,
                    brandingEnabled: checked,
                  }))
                }
                disabled={!canMutateToggle}
                aria-label="Custom branding toggle"
              />
            </div>
          ) : null}

          <div className="space-y-2">
            <Label className="text-foreground">Logo upload</Label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="sr-only"
              disabled={fieldsDisabled}
              aria-label="Upload branding logo"
              onChange={handleLogoSelect}
            />
            <Button
              type="button"
              variant="outline"
              disabled={fieldsDisabled}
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
            <Label htmlFor="powered-by" className="text-foreground">
              Powered by text
            </Label>
            <Input
              id="powered-by"
              value={form.poweredByText}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  poweredByText: event.target.value,
                }))
              }
              disabled={fieldsDisabled}
              readOnly={!canEditFields}
              placeholder="Powered by ReplyCleverly"
              className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="branding-website" className="text-foreground">
              Website
            </Label>
            <Input
              id="branding-website"
              type="url"
              value={form.website}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  website: event.target.value,
                }))
              }
              disabled={fieldsDisabled}
              readOnly={!canEditFields}
              placeholder="https://"
              className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
            />
          </div>

          {canEditFields && planBrandingAllowed ? (
            <Button
              type="submit"
              disabled={isSaving || (!canMutateFields && !canMutateToggle)}
              className="h-11 rounded-[10px] dashboard-btn-primary"
            >
              {isSaving ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Saving…
                </>
              ) : (
                "Save branding"
              )}
            </Button>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}

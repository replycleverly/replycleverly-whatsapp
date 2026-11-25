"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteTeamSsoProvider,
  saveTeamSsoProvider,
  setTeamSsoEnabled,
} from "@/lib/business/team-detail/actions";
import type { TeamSsoData } from "@/lib/business/team-detail/types";

const UPGRADE_MESSAGE =
  "Single Sign-On is not included on your current plan. Upgrade to enable SSO for this business.";

const NO_ROLE = "none";

// TEMPORARY: we are moving off Supabase services entirely. NEXT_PUBLIC_S_URL (preferred)
// and NEXT_PUBLIC_SUPABASE_URL_1 are the non-proxied service; fall back to the old var
// for the time being.
const SUPABASE_URL = (
  process.env.NEXT_PUBLIC_S_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL_1 ||
  process.env.NEXT_PUBLIC_SUPABASE_URL
)?.replace(/\/+$/, "");
const ACS_URL = SUPABASE_URL ? `${SUPABASE_URL}/auth/v1/sso/saml/acs` : null;
const SP_METADATA_URL = SUPABASE_URL
  ? `${SUPABASE_URL}/auth/v1/sso/saml/metadata`
  : null;

type SsoTabProps = {
  teamId: string;
  sso: TeamSsoData;
  planSsoAllowed: boolean;
  canEnableSso: boolean;
  canMutateSso: boolean;
  roleOptions: Array<{ id: string; name: string }>;
};

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

export function SsoTab({
  teamId,
  sso,
  planSsoAllowed,
  canEnableSso,
  canMutateSso,
  roleOptions,
}: SsoTabProps) {
  const checkoutHref = `/dashboard/settings/checkout?category=sso&team_id=${teamId}`;
  const [ssoEnabled, setSsoEnabled] = useState(sso.ssoEnabled);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Config form state — seeded from the mirrored config in teams.sso_config.
  const [source, setSource] = useState<"metadata_url" | "metadata_xml">(
    sso.config?.source ?? "metadata_url",
  );
  const [metadataUrl, setMetadataUrl] = useState(sso.config?.metadataUrl ?? "");
  const [metadataXml, setMetadataXml] = useState("");
  const [domains, setDomains] = useState(
    (sso.config?.domains ?? sso.provider?.domains ?? []).join(", "),
  );
  const [autoProvision, setAutoProvision] = useState(sso.ssoAutoProvision);
  const [defaultRoleId, setDefaultRoleId] = useState<string>(
    sso.config?.defaultRoleId ?? NO_ROLE,
  );

  const showEnableControl = canEnableSso && planSsoAllowed;
  const canToggle = planSsoAllowed && (canEnableSso || canMutateSso);
  const canConfigure = canEnableSso && planSsoAllowed;
  const hasProvider = Boolean(sso.ssoProviderId);

  function handleToggle(checked: boolean) {
    setError(null);
    setSsoEnabled(checked);

    startTransition(async () => {
      const result = await setTeamSsoEnabled(teamId, checked);
      if (result.error) {
        setSsoEnabled(!checked);
        setError(result.error);
        toast.error(result.error);
        return;
      }

      toast.success(result.success ?? "SSO updated.");
    });
  }

  function handleSaveProvider() {
    setError(null);

    const parsedDomains = domains
      .split(/[\s,]+/)
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);

    startTransition(async () => {
      const result = await saveTeamSsoProvider(teamId, {
        source,
        metadataUrl: source === "metadata_url" ? metadataUrl : "",
        metadataXml: source === "metadata_xml" ? metadataXml : "",
        domains: parsedDomains,
        autoProvision,
        defaultRoleId: defaultRoleId === NO_ROLE ? null : defaultRoleId,
      });

      if (result.error) {
        setError(result.error);
        toast.error(result.error);
        return;
      }

      setSsoEnabled(true);
      setMetadataXml("");
      toast.success(result.success ?? "SSO provider saved.");
    });
  }

  function handleRemoveProvider() {
    if (
      !window.confirm(
        "Remove this SSO provider? Members will no longer be able to sign in with your identity provider.",
      )
    ) {
      return;
    }
    setError(null);

    startTransition(async () => {
      const result = await deleteTeamSsoProvider(teamId);
      if (result.error) {
        setError(result.error);
        toast.error(result.error);
        return;
      }
      setSsoEnabled(false);
      toast.success(result.success ?? "SSO provider removed.");
    });
  }

  return (
    <Card className="dashboard-card">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="font-display text-lg font-bold text-foreground">
              Single Sign-On
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              Configure SAML Single Sign-On for this business unit.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge
              variant="outline"
              className={
                ssoEnabled
                  ? "border-success/30 bg-success/10 text-success"
                  : "border-border bg-surface-hover text-muted-foreground"
              }
            >
              {ssoEnabled ? "SSO enabled" : "SSO disabled"}
            </Badge>
            <Badge
              variant="outline"
              className={
                planSsoAllowed
                  ? "border-[var(--accent-border)] bg-surface-hover text-foreground"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              }
            >
              {planSsoAllowed ? "Plan: SSO included" : "Plan: SSO not included"}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {!planSsoAllowed ? (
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
                <Link href={checkoutHref}>Upgrade plan to enable SSO</Link>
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

        {showEnableControl ? (
          <div className="flex flex-col gap-3 rounded-[12px] border border-border bg-surface-hover/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium text-foreground">Enable SSO</p>
              <p className="text-sm text-muted-foreground">
                Allow members to sign in with your identity provider. Disabling
                stops app-side SSO and auto-provisioning, but only removing the
                provider fully stops IdP logins.
              </p>
            </div>
            <Switch
              checked={ssoEnabled}
              onCheckedChange={handleToggle}
              disabled={!canToggle || isPending}
              aria-label="Enable SSO toggle"
            />
          </div>
        ) : null}

        {canConfigure ? (
          <div className="space-y-5 rounded-[12px] border border-border bg-surface-hover/20 p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-foreground" aria-hidden />
              <h3 className="font-medium text-foreground">
                Identity provider configuration
              </h3>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="sso-source">Metadata source</Label>
              <Select
                value={source}
                onValueChange={(value) =>
                  setSource(value as "metadata_url" | "metadata_xml")
                }
                disabled={isPending}
              >
                <SelectTrigger id="sso-source" className="max-w-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="metadata_url">Metadata URL</SelectItem>
                  <SelectItem value="metadata_xml">
                    Raw metadata XML
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {source === "metadata_url" ? (
              <div className="grid gap-2">
                <Label htmlFor="sso-metadata-url">Metadata URL</Label>
                <Input
                  id="sso-metadata-url"
                  type="url"
                  inputMode="url"
                  placeholder="https://idp.example.com/app/metadata"
                  value={metadataUrl}
                  onChange={(e) => setMetadataUrl(e.target.value)}
                  disabled={isPending}
                />
              </div>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="sso-metadata-xml">Metadata XML</Label>
                <Textarea
                  id="sso-metadata-xml"
                  rows={6}
                  placeholder="<EntityDescriptor …>…</EntityDescriptor>"
                  value={metadataXml}
                  onChange={(e) => setMetadataXml(e.target.value)}
                  disabled={isPending}
                  className="font-mono text-xs"
                />
                {hasProvider ? (
                  <p className="text-xs text-muted-foreground">
                    For security the stored XML is not shown. Paste the metadata
                    again to update it.
                  </p>
                ) : null}
              </div>
            )}

            <div className="grid gap-2">
              <Label htmlFor="sso-domains">Email domains</Label>
              <Input
                id="sso-domains"
                placeholder="acme.com, acme.co.uk"
                value={domains}
                onChange={(e) => setDomains(e.target.value)}
                disabled={isPending}
              />
              <p className="text-xs text-muted-foreground">
                Comma-separated. Users signing in from these domains are routed
                to this provider.
              </p>
            </div>

            <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-surface-hover/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium text-foreground">
                  Auto-provision members
                </p>
                <p className="text-sm text-muted-foreground">
                  Automatically add first-time SSO users from these domains to
                  this business.
                </p>
              </div>
              <Switch
                checked={autoProvision}
                onCheckedChange={setAutoProvision}
                disabled={isPending}
                aria-label="Auto-provision members toggle"
              />
            </div>

            {autoProvision ? (
              <div className="grid gap-2">
                <Label htmlFor="sso-default-role">
                  Default role for new members
                </Label>
                <Select
                  value={defaultRoleId}
                  onValueChange={setDefaultRoleId}
                  disabled={isPending}
                >
                  <SelectTrigger id="sso-default-role" className="max-w-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_ROLE}>
                      No default role (plain member)
                    </SelectItem>
                    {roleOptions.map((role) => (
                      <SelectItem key={role.id} value={role.id}>
                        {role.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button
                onClick={handleSaveProvider}
                disabled={isPending}
                className="h-10 rounded-[10px] dashboard-btn-primary"
              >
                {isPending ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    Saving…
                  </>
                ) : hasProvider ? (
                  "Update provider"
                ) : (
                  "Save provider"
                )}
              </Button>
              {hasProvider ? (
                <Button
                  variant="outline"
                  onClick={handleRemoveProvider}
                  disabled={isPending}
                  className="h-10 rounded-[10px] border-destructive/30 text-destructive hover:bg-destructive/5"
                >
                  Remove provider
                </Button>
              ) : null}
            </div>

            {ACS_URL && SP_METADATA_URL ? (
              <div className="space-y-2 rounded-[10px] border border-dashed border-border bg-surface-hover/40 p-4">
                <p className="text-sm font-medium text-foreground">
                  Service provider details (paste these into your IdP)
                </p>
                <dl className="space-y-1 text-xs text-muted-foreground">
                  <div className="flex flex-col gap-0.5">
                    <dt className="font-medium">ACS (Reply / Redirect) URL</dt>
                    <dd className="font-mono break-all">{ACS_URL}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className="font-medium">
                      SP Entity ID / Metadata URL
                    </dt>
                    <dd className="font-mono break-all">{SP_METADATA_URL}</dd>
                  </div>
                </dl>
              </div>
            ) : null}
          </div>
        ) : null}

        {canMutateSso && planSsoAllowed && !canEnableSso && ssoEnabled ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={isPending}
              onClick={() => handleToggle(false)}
              className="rounded-[10px] border-border"
            >
              {isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Updating…
                </>
              ) : (
                "Disable SSO"
              )}
            </Button>
          </div>
        ) : null}

        {sso.provider ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-foreground" aria-hidden />
              <h3 className="font-medium text-foreground">
                Registered provider
              </h3>
            </div>
            <div className="overflow-hidden rounded-[12px] border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-muted-foreground">Field</TableHead>
                    <TableHead className="text-muted-foreground">Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow className="border-border">
                    <TableCell className="font-medium text-foreground">
                      Provider ID
                    </TableCell>
                    <TableCell className="font-mono text-sm text-muted-foreground">
                      {sso.provider.id}
                    </TableCell>
                  </TableRow>
                  <TableRow className="border-border">
                    <TableCell className="font-medium text-foreground">
                      Provider type
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {sso.provider.providerType.toUpperCase()}
                    </TableCell>
                  </TableRow>
                  <TableRow className="border-border">
                    <TableCell className="font-medium text-foreground">
                      Domains
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {sso.provider.domains.length > 0
                        ? sso.provider.domains.join(", ")
                        : "None configured"}
                    </TableCell>
                  </TableRow>
                  <TableRow className="border-border">
                    <TableCell className="font-medium text-foreground">
                      Created
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(sso.provider.createdAt)}
                    </TableCell>
                  </TableRow>
                  <TableRow className="border-border">
                    <TableCell className="font-medium text-foreground">
                      Updated
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {sso.provider.updatedAt
                        ? formatDate(sso.provider.updatedAt)
                        : "—"}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </div>
        ) : sso.ssoProviderId ? (
          <Alert className="rounded-[12px] border-border bg-surface-hover/60">
            <AlertTitle className="text-foreground">
              Provider configured
            </AlertTitle>
            <AlertDescription className="text-muted-foreground">
              Provider ID{" "}
              <span className="font-mono text-sm">{sso.ssoProviderId}</span> is
              linked, but provider details could not be loaded.
            </AlertDescription>
          </Alert>
        ) : !canConfigure ? (
          <div className="rounded-[16px] border border-dashed border-border bg-surface-hover/40 px-4 py-10 text-center text-sm text-muted-foreground">
            No SSO provider configured for this business yet.
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

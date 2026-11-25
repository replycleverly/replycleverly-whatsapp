"use client";

import { Check, Copy, Globe, Link2, Phone, Plus, Share2, Trash2 } from "lucide-react";
import { toast } from "sonner";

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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DEPLOY_SNIPPET,
  SOCIAL_INTEGRATIONS,
  TELEPHONY_INTEGRATIONS,
} from "@/lib/ai-agent/constants";
import type { DeploymentTab } from "@/lib/ai-agent/types";
import { cn } from "@/lib/utils";

type DeploymentTabsProps = {
  deploymentTab: DeploymentTab;
  onDeploymentTabChange: (tab: DeploymentTab) => void;
  domainList: string[];
  onAddDomain: () => void;
  onRemoveDomain: (index: number) => void;
  onDomainChange: (index: number, value: string) => void;
  teamId: string | null;
  widgetReady: boolean;
  knowledgeReady: boolean;
  channelsReady: boolean;
  dataCollectionReady: boolean;
};

function StatusItem({
  label,
  ready,
}: {
  label: string;
  ready: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[12px] border border-border bg-muted/30 px-4 py-3">
      <span className="text-sm text-foreground">{label}</span>
      <Badge
        variant={ready ? "default" : "secondary"}
        className={cn("gap-1", ready && "bg-primary text-primary-foreground")}
      >
        {ready ? (
          <>
            <Check className="size-3" />
            Ready
          </>
        ) : (
          "Pending"
        )}
      </Badge>
    </div>
  );
}

function IntegrationCard({
  name,
  description,
  status,
  disabled,
}: {
  name: string;
  description: string;
  status: "connected" | "not_connected" | "coming_soon";
  disabled?: boolean;
}) {
  const statusLabel =
    status === "connected"
      ? "Connected"
      : status === "coming_soon"
        ? "Coming Soon"
        : "Not Connected";

  return (
    <Card className={cn("dashboard-card", disabled && "opacity-60")}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-sm font-semibold">{name}</CardTitle>
          <Badge
            variant={
              status === "connected"
                ? "default"
                : status === "coming_soon"
                  ? "outline"
                  : "secondary"
            }
            className="shrink-0 text-[10px]"
          >
            {statusLabel}
          </Badge>
        </div>
        <CardDescription className="text-xs">{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || status === "coming_soon"}
          className="w-full"
        >
          {status === "connected" ? "Manage" : "Connect"}
        </Button>
      </CardContent>
    </Card>
  );
}

export function DeploymentTabs({
  deploymentTab,
  onDeploymentTabChange,
  domainList,
  onAddDomain,
  onRemoveDomain,
  onDomainChange,
  teamId,
  widgetReady,
  knowledgeReady,
  channelsReady,
  dataCollectionReady,
}: DeploymentTabsProps) {
  const snippet = DEPLOY_SNIPPET.replace(
    "YOUR_TEAM_ID",
    teamId ?? "YOUR_TEAM_ID",
  );

  function copyDeploySnippet() {
    void navigator.clipboard.writeText(snippet).then(() => {
      toast.success("Embed snippet copied to clipboard.");
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-display text-sm font-bold text-foreground">
          Deployment Status
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Overview of what is ready to go live.
        </p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <StatusItem label="Widget" ready={widgetReady} />
          <StatusItem label="Knowledge Base" ready={knowledgeReady} />
          <StatusItem label="Channels" ready={channelsReady} />
          <StatusItem label="Data Collection" ready={dataCollectionReady} />
        </div>
      </div>

      <Tabs
        value={deploymentTab}
        onValueChange={(value) => onDeploymentTabChange(value as DeploymentTab)}
      >
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 bg-muted p-1">
          <TabsTrigger value="website" className="gap-1.5">
            <Globe className="size-3.5" />
            Website
          </TabsTrigger>
          <TabsTrigger value="domains" className="gap-1.5">
            <Link2 className="size-3.5" />
            Domains
          </TabsTrigger>
          <TabsTrigger value="social" className="gap-1.5">
            <Share2 className="size-3.5" />
            Social
          </TabsTrigger>
          <TabsTrigger value="telephony" className="gap-1.5">
            <Phone className="size-3.5" />
            Telephony
          </TabsTrigger>
        </TabsList>

        <TabsContent value="website" className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>Embed snippet</Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 gap-1.5"
              onClick={copyDeploySnippet}
            >
              <Copy className="size-3.5" />
              Copy
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Paste this script before the closing{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-[11px]">&lt;/body&gt;</code>{" "}
            tag on your website.
          </p>
          <pre className="w-full max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-[12px] border border-border bg-muted/40 p-4 text-xs text-foreground">
            <code className="break-all">{snippet}</code>
          </pre>
        </TabsContent>

        <TabsContent value="domains" className="mt-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              Whitelist domains where your widget can be embedded.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={onAddDomain}>
              <Plus className="size-4" />
              Add Domain
            </Button>
          </div>

          {domainList.length === 0 ? (
            <div className="rounded-[16px] border border-dashed border-border bg-muted/30 px-6 py-10 text-center">
              <p className="text-sm text-muted-foreground">No domains added yet.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {domainList.map((domain, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    value={domain}
                    onChange={(event) => onDomainChange(index, event.target.value)}
                    placeholder="example.com"
                    className="dashboard-input flex-1"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => onRemoveDomain(index)}
                    aria-label="Remove domain"
                  >
                    <Trash2 className="size-4 text-muted-foreground" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="social" className="mt-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {SOCIAL_INTEGRATIONS.map((integration) => (
              <IntegrationCard key={integration.id} {...integration} />
            ))}
          </div>
        </TabsContent>

        <TabsContent value="telephony" className="mt-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {TELEPHONY_INTEGRATIONS.map((integration) => (
              <IntegrationCard key={integration.id} {...integration} />
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

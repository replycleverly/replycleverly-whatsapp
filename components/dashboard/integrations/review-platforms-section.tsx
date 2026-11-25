"use client";

import { Star } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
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
import type {
  ChannelSource,
  GatedReviewChannel,
} from "@/components/customer-reviews/constants";
import {
  UpgradeBadge,
  UpgradeNote,
} from "@/components/dashboard/integrations/plan-lock";
import { GoogleReviewsConnect } from "@/components/dashboard/reviews/google-reviews-connect";
import {
  fetchReviewsConfig,
  saveReviewChannelAction,
} from "@/lib/reviews/reviews-config-actions";
import { useSelectedTeam } from "@/hooks/use-selected-team";

type EmailForwardingState = {
  /** Last mailbox-forwarding confirmation code captured by the email worker. */
  otp: string;
  from: string | null;
  link: string | null;
  receivedAt: string | null;
};

type ChannelState = {
  isConnected: boolean;
  externalAccountRef: string | null;
  autoReply: boolean;
  /** Masked display map ({ apiKey: "…abcd" }) — real tokens are in Vault. */
  credentialsMasked: Record<string, string>;
  emailForwarding: EmailForwardingState | null;
};

function emptyChannels(
  catalog: GatedReviewChannel[],
): Record<ChannelSource, ChannelState> {
  const out = {} as Record<ChannelSource, ChannelState>;
  for (const channel of catalog) {
    out[channel.source] = {
      isConnected: false,
      externalAccountRef: null,
      autoReply: false,
      credentialsMasked: {},
      emailForwarding: null,
    };
  }
  return out;
}

function asEmailForwarding(value: unknown): EmailForwardingState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.otp !== "string" || !v.otp) return null;
  return {
    otp: v.otp,
    from: typeof v.from === "string" ? v.from : null,
    link: typeof v.link === "string" ? v.link : null,
    receivedAt: typeof v.receivedAt === "string" ? v.receivedAt : null,
  };
}

function asMaskedMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === "string" && raw) out[key] = raw;
  }
  return out;
}

function ConnectedBadge() {
  return (
    <Badge className="rounded-[8px] border-transparent bg-[var(--accent-soft)] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]">
      Connected
    </Badge>
  );
}

function NotConnectedBadge() {
  return (
    <Badge
      variant="outline"
      className="rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground"
    >
      Not connected
    </Badge>
  );
}

function ComingSoonBadge() {
  return (
    <Badge
      variant="outline"
      className="shrink-0 whitespace-nowrap rounded-[8px] border-[var(--warning-border)] bg-[var(--warning-soft)] font-medium text-[var(--warning)]"
    >
      Coming soon
    </Badge>
  );
}

function ComingSoonNote() {
  return (
    <p className="rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-2.5 py-2 text-xs text-[var(--warning)]">
      Coming soon — this integration isn&apos;t available to connect yet.
    </p>
  );
}

function StaticBadge({ label }: { label: string }) {
  return (
    <Badge
      variant="outline"
      className="rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground"
    >
      {label}
    </Badge>
  );
}

export function ReviewPlatformsSection({
  catalog,
  emailIngestDomain = null,
}: {
  /** Review platforms (category 'review'), plan gates already resolved. */
  catalog: GatedReviewChannel[];
  /** Domain for reviews+<teamId>@… ingest addresses; null hides the feature. */
  emailIngestDomain?: string | null;
}) {
  const { selectedTeamId, isOrgLevel } = useSelectedTeam();
  const teamId = selectedTeamId;

  const [channels, setChannels] = useState<Record<ChannelSource, ChannelState>>(
    () => emptyChannels(catalog),
  );
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingSource, setPendingSource] = useState<ChannelSource | null>(null);

  const [dialogSource, setDialogSource] = useState<ChannelSource | null>(null);
  const [refDraft, setRefDraft] = useState("");
  const [credDraft, setCredDraft] = useState<Record<string, string>>({});

  const load = useCallback(
    async (activeTeamId: string) => {
      setIsLoading(true);
      setLoadError(null);
      const result = await fetchReviewsConfig(activeTeamId);
      if (!result.ok) {
        setLoadError(result.error);
        setIsLoading(false);
        return;
      }
      const next = emptyChannels(catalog);
      for (const row of result.sources) {
        if (row.source in next) {
          const rowConfig =
            row.config &&
            typeof row.config === "object" &&
            !Array.isArray(row.config)
              ? (row.config as Record<string, unknown>)
              : {};
          next[row.source as ChannelSource] = {
            isConnected: row.isConnected,
            externalAccountRef: row.externalAccountRef ?? null,
            autoReply: rowConfig.autoReply === true,
            credentialsMasked: asMaskedMap(row.credentials),
            emailForwarding: asEmailForwarding(rowConfig.emailForwarding),
          };
        }
      }
      setChannels(next);
      setIsLoading(false);
    },
    [catalog],
  );

  useEffect(() => {
    if (!teamId) {
      setLoadError(null);
      setIsLoading(false);
      return;
    }
    void load(teamId);
  }, [teamId, load]);

  const persistChannel = useCallback(
    async (
      source: ChannelSource,
      isConnected: boolean,
      externalAccountRef: string | null,
      credentials?: Record<string, string>,
    ) => {
      if (!teamId) return;
      setPendingSource(source);
      const autoReply = channels[source]?.autoReply ?? false;
      const result = await saveReviewChannelAction(teamId, {
        source,
        isConnected,
        externalAccountRef: externalAccountRef ?? null,
        config: { autoReply },
        // Tokens are vaulted server-side; empty values keep the saved ones.
        credentials,
      });
      setPendingSource(null);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      // Reload so masked credential placeholders reflect the vaulted values.
      await load(teamId);
      toast.success(result.success);
    },
    [teamId, channels, load],
  );

  function openDialog(source: ChannelSource) {
    setDialogSource(source);
    setRefDraft(channels[source]?.externalAccountRef ?? "");
    setCredDraft({});
  }

  function saveDialog() {
    if (!dialogSource) return;
    void persistChannel(dialogSource, true, refDraft.trim() || null, credDraft);
    setDialogSource(null);
  }

  function handleDisconnect(source: ChannelSource) {
    void persistChannel(
      source,
      false,
      channels[source]?.externalAccountRef ?? null,
    );
  }

  const activeMeta = dialogSource
    ? catalog.find((c) => c.source === dialogSource) ?? null
    : null;

  const ingestAddress =
    emailIngestDomain && teamId
      ? `reviews+${teamId}@${emailIngestDomain}`
      : null;

  function copyIngestAddress() {
    if (!ingestAddress) return;
    void navigator.clipboard
      .writeText(ingestAddress)
      .then(() => toast.success("Forwarding address copied."))
      .catch(() => toast.error("Could not copy — select and copy manually."));
  }

  function renderActions(channel: GatedReviewChannel) {
    const state = channels[channel.source];
    const isConnected = state?.isConnected ?? false;
    const isPending = pendingSource === channel.source;
    const lock = { locked: channel.locked, minPlanLabel: channel.minPlanLabel };
    const comingSoon = channel.availability === "coming_soon";
    const disabled = isPending || !teamId || lock.locked || comingSoon;

    if (comingSoon) {
      return (
        <div className="flex flex-col gap-2">
          <ComingSoonNote />
          <Button
            variant="outline"
            size="sm"
            disabled
            className="w-full rounded-[10px] border-border"
          >
            {channel.actionLabel}
          </Button>
        </div>
      );
    }

    if (lock.locked) {
      return (
        <div className="flex flex-col gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled
            className="w-full rounded-[10px] border-border"
          >
            {channel.actionLabel}
          </Button>
          <UpgradeNote minPlanLabel={lock.minPlanLabel} />
        </div>
      );
    }

    // Google connects via the Nango-brokered Business Profile OAuth flow.
    if (channel.source === "GOOGLE") {
      return (
        <div className="flex gap-2">
          {disabled ? (
            <Button
              variant="outline"
              size="sm"
              disabled
              className="flex-1 rounded-[10px] border-border"
            >
              {isConnected ? "Reconnect" : channel.actionLabel}
            </Button>
          ) : (
            <div className="flex-1">
              <GoogleReviewsConnect
                isConnected={isConnected}
                onConnected={() => {
                  if (teamId) void load(teamId);
                }}
              />
            </div>
          )}
          {isConnected ? (
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => handleDisconnect(channel.source)}
              className="rounded-[10px] border-border text-[var(--danger)]"
            >
              Disconnect
            </Button>
          ) : null}
        </div>
      );
    }

    // Access-gated tiers: single labelled action that opens the settings dialog.
    if (channel.access !== "connect") {
      return (
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => openDialog(channel.source)}
          className="w-full rounded-[10px] border-border"
        >
          {channel.actionLabel}
        </Button>
      );
    }

    if (isConnected) {
      return (
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => openDialog(channel.source)}
            className="flex-1 rounded-[10px] border-border"
          >
            Settings
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => handleDisconnect(channel.source)}
            className="rounded-[10px] border-border text-[var(--danger)]"
          >
            Disconnect
          </Button>
        </div>
      );
    }

    return (
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => openDialog(channel.source)}
        className="w-full rounded-[10px] border-border"
      >
        {channel.actionLabel}
      </Button>
    );
  }

  const standardChannels = catalog.filter((c) => c.source !== "CUSTOM");
  const customChannel = catalog.find((c) => c.source === "CUSTOM");

  return (
    <Card className="dashboard-card">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
          <Star className="size-5 text-[var(--accent)]" aria-hidden />
          Review Platforms
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          {catalog.length} providers
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!teamId ? (
          <p className="text-sm text-muted-foreground">
            {isOrgLevel
              ? "Select a business from the header to manage review platforms."
              : "Your team context could not be resolved."}
          </p>
        ) : loadError ? (
          <p className="text-sm text-[var(--danger)]">{loadError}</p>
        ) : (
          <>
            {isLoading ? (
              <p className="text-sm text-muted-foreground">
                Loading review platforms…
              </p>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {standardChannels.map((channel) => {
                const state = channels[channel.source];
                const isConnected = state?.isConnected ?? false;
                const locked = channel.locked;
                return (
                  <div
                    key={channel.source}
                    className="relative flex flex-col gap-3 rounded-[14px] border border-border bg-card p-4"
                  >
                    <span
                      title={isConnected ? "Connected" : "Not connected"}
                      aria-label={isConnected ? "Connected" : "Not connected"}
                      className="absolute right-3 top-3 inline-block size-2.5 rounded-full"
                      style={{
                        background: isConnected ? "#22c55e" : "#cbd5e1",
                        boxShadow: isConnected
                          ? "0 0 0 3px rgba(34,197,94,0.18)"
                          : undefined,
                      }}
                    />
                    <div className="flex items-start justify-between gap-3 pr-4">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-foreground">
                          {channel.name}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {channel.description}
                        </p>
                      </div>
                      {channel.availability === "coming_soon" ? (
                        <ComingSoonBadge />
                      ) : locked ? (
                        <UpgradeBadge />
                      ) : channel.staticBadge ? (
                        <StaticBadge label={channel.staticBadge.label} />
                      ) : isConnected ? (
                        <ConnectedBadge />
                      ) : (
                        <NotConnectedBadge />
                      )}
                    </div>
                    <div className="mt-auto">{renderActions(channel)}</div>
                  </div>
                );
              })}
            </div>

            {customChannel
              ? (() => {
                  const customLock = customChannel;
                  return (
                    <div className="mt-4 flex flex-col gap-3 rounded-[14px] border border-dashed border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-foreground">
                            {customChannel.name}
                          </p>
                          {customLock.availability === "coming_soon" ? (
                            <ComingSoonBadge />
                          ) : customLock.locked ? (
                            <UpgradeBadge />
                          ) : null}
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {customChannel.description}
                        </p>
                        {customLock.availability === "coming_soon" ? (
                          <div className="mt-2">
                            <ComingSoonNote />
                          </div>
                        ) : customLock.locked ? (
                          <div className="mt-2">
                            <UpgradeNote minPlanLabel={customLock.minPlanLabel} />
                          </div>
                        ) : null}
                      </div>
                      <Button
                        size="sm"
                        disabled={
                          pendingSource === "CUSTOM" ||
                          !teamId ||
                          customLock.locked ||
                          customLock.availability === "coming_soon"
                        }
                        onClick={() => openDialog("CUSTOM")}
                        className="shrink-0 rounded-[10px]"
                      >
                        {customChannel.actionLabel}
                      </Button>
                    </div>
                  );
                })()
              : null}
          </>
        )}
      </CardContent>

      <Dialog
        open={dialogSource !== null}
        onOpenChange={(open) => !open && setDialogSource(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{activeMeta?.name ?? "Channel"}</DialogTitle>
            <DialogDescription>
              Store the account reference used to pull reviews. Live syncing is
              enabled once provider API keys are configured.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="integration-channel-ref">
                {activeMeta?.refLabel}
              </Label>
              <Input
                id="integration-channel-ref"
                value={refDraft}
                onChange={(event) => setRefDraft(event.target.value)}
                placeholder={activeMeta?.refPlaceholder}
              />
            </div>
            {(activeMeta?.credentialFields ?? []).map((field) => {
              const savedMask = dialogSource
                ? channels[dialogSource]?.credentialsMasked[field.key]
                : undefined;
              return (
                <div key={field.key} className="grid gap-2">
                  <Label htmlFor={`integration-channel-cred-${field.key}`}>
                    {field.label}
                  </Label>
                  <Input
                    id={`integration-channel-cred-${field.key}`}
                    type={field.secret ? "password" : "text"}
                    value={credDraft[field.key] ?? ""}
                    onChange={(event) =>
                      setCredDraft((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                    placeholder={
                      savedMask
                        ? `${savedMask} (saved — leave blank to keep)`
                        : field.placeholder
                    }
                    autoComplete={field.secret ? "new-password" : "off"}
                  />
                </div>
              );
            })}
            {(activeMeta?.credentialFields?.length ?? 0) > 0 ? (
              <p className="text-xs text-muted-foreground">
                Credentials are stored securely and never shown again after
                saving.
              </p>
            ) : null}
            {activeMeta?.source === "AIRBNB" && ingestAddress ? (
              <div className="grid gap-2 rounded-[10px] border border-border bg-surface-hover p-3">
                <p className="text-sm font-semibold text-foreground">
                  Review email forwarding
                </p>
                <p className="text-xs text-muted-foreground">
                  Airbnb has no API — instead, auto-forward Airbnb review
                  notification emails (from automated@airbnb.com) to the
                  address below. Reviews land in your Review Inbox with an AI
                  reply draft to paste back into Airbnb.
                </p>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={ingestAddress}
                    className="font-mono text-xs"
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={copyIngestAddress}
                    className="shrink-0 rounded-[10px] border-border"
                  >
                    Copy
                  </Button>
                </div>
                {(() => {
                  const forwarding = channels.AIRBNB?.emailForwarding;
                  if (!forwarding) {
                    return (
                      <p className="text-xs text-muted-foreground">
                        Gmail/Outlook will ask you to verify the forwarding
                        address — the confirmation code appears here once it
                        arrives (use Refresh).
                      </p>
                    );
                  }
                  return (
                    <div className="grid gap-1">
                      <p className="text-xs text-foreground">
                        Forwarding confirmation code:{" "}
                        <span className="font-mono font-semibold">
                          {forwarding.otp}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {forwarding.from ? `From ${forwarding.from}` : null}
                        {forwarding.from && forwarding.receivedAt ? " · " : null}
                        {forwarding.receivedAt
                          ? `received ${new Date(forwarding.receivedAt).toLocaleString()}`
                          : null}
                      </p>
                      {forwarding.link ? (
                        <a
                          href={forwarding.link}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-[var(--accent)] underline"
                        >
                          Open verification link
                        </a>
                      ) : null}
                    </div>
                  );
                })()}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!teamId || isLoading}
                  onClick={() => teamId && void load(teamId)}
                  className="w-fit rounded-[10px] border-border"
                >
                  Refresh
                </Button>
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDialogSource(null)}
              className="rounded-[10px] border-border"
            >
              Cancel
            </Button>
            <Button
              onClick={saveDialog}
              disabled={pendingSource === dialogSource}
              className="rounded-[10px]"
            >
              {dialogSource && channels[dialogSource]?.isConnected
                ? "Save settings"
                : "Connect"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

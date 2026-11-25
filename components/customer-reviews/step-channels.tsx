"use client";

import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  ChannelSource,
  GatedReviewChannel,
} from "@/components/customer-reviews/constants";
import { UpgradeNote } from "@/components/dashboard/integrations/plan-lock";

export type ChannelState = {
  source: ChannelSource;
  isConnected: boolean;
  externalAccountRef: string | null;
  /** Per-channel auto-reply preference (persisted in review_sources.config). */
  autoReply: boolean;
};

type StepChannelsProps = {
  /** Review platforms (category 'review'), plan gates already resolved. */
  catalog: GatedReviewChannel[];
  channels: Record<ChannelSource, ChannelState>;
  pendingSource: ChannelSource | null;
  onToggleAutoReply: (source: ChannelSource, next: boolean) => void;
  onDisconnect: (source: ChannelSource) => void;
  onSaveSettings: (
    source: ChannelSource,
    externalAccountRef: string,
    connect: boolean,
  ) => void;
};

type ChannelVisual = {
  logoStyle: React.CSSProperties;
  logo: React.ReactNode;
};

const CHANNEL_VISUALS: Record<ChannelSource, ChannelVisual> = {
  GOOGLE: {
    logoStyle: { background: "#fff", border: "1px solid var(--border)" },
    logo: (
      <img
        src="https://www.gstatic.com/images/branding/product/1x/googleg_48dp.png"
        alt=""
        style={{ width: 26, height: 26, objectFit: "contain" }}
      />
    ),
  },
  TRUSTPILOT: {
    logoStyle: { background: "#00B67A" },
    logo: <i className="ti ti-shield-check" style={{ fontSize: 20, color: "#fff" }} />,
  },
  TRIPADVISOR: {
    logoStyle: { background: "#00AA6C" },
    logo: (
      <i className="ti ti-brand-tripadvisor" style={{ fontSize: 20, color: "#fff" }} />
    ),
  },
  BOOKING: {
    logoStyle: { background: "#003580" },
    logo: <i className="ti ti-building-hotel" style={{ fontSize: 20, color: "#fff" }} />,
  },
  YELP: {
    logoStyle: { background: "#C41200" },
    logo: <i className="ti ti-star" style={{ fontSize: 20, color: "#fff" }} />,
  },
  AIRBNB: {
    logoStyle: { background: "#FF5A5F" },
    logo: <i className="ti ti-home" style={{ fontSize: 20, color: "#fff" }} />,
  },
  CUSTOM: {
    logoStyle: { background: "var(--bg-input)", width: 48, height: 48 },
    logo: <i className="ti ti-api" style={{ fontSize: 22, color: "var(--text-muted)" }} />,
  },
};

export function StepChannels({
  catalog,
  channels,
  pendingSource,
  onToggleAutoReply,
  onDisconnect,
  onSaveSettings,
}: StepChannelsProps) {
  const [dialogSource, setDialogSource] = useState<ChannelSource | null>(null);
  const [refDraft, setRefDraft] = useState("");

  const activeMeta = dialogSource
    ? catalog.find((c) => c.source === dialogSource)
    : null;

  function openSettings(source: ChannelSource) {
    // Google connects through the Nango-brokered Business Profile OAuth flow,
    // which lives on the Reviews page.
    if (source === "GOOGLE") {
      window.location.assign("/dashboard/reviews");
      return;
    }
    setDialogSource(source);
    setRefDraft(channels[source]?.externalAccountRef ?? "");
  }

  function saveDialog() {
    if (!dialogSource) return;
    onSaveSettings(dialogSource, refDraft, true);
    setDialogSource(null);
  }

  const standardChannels = catalog.filter((c) => c.source !== "CUSTOM");
  const customChannel = catalog.find((c) => c.source === "CUSTOM");

  function renderActionButton(channel: GatedReviewChannel) {
    const isPending = pendingSource === channel.source;
    const locked = channel.locked || channel.availability === "coming_soon";
    const cls = channel.actionSecondary ? "btn-secondary" : "btn-accent";
    return (
      <button
        type="button"
        className={cls}
        style={{ flex: 1, fontSize: 13 }}
        onClick={() => openSettings(channel.source)}
        disabled={isPending || locked}
      >
        <i className={`ti ${channel.actionIcon}`} style={{ fontSize: 13 }} />{" "}
        {channel.actionLabel}
      </button>
    );
  }

  return (
    <div className="biz-step-page active">
      <div className="biz-step-title">Deployment</div>
      <p className="biz-step-desc">
        Connect your review platforms. Once connected, reviews will appear in the{" "}
        <strong>Review Inbox</strong> and replies can be sent automatically or
        manually based on your <strong>Introduction</strong> settings.
      </p>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {standardChannels.map((channel) => {
          const visual = CHANNEL_VISUALS[channel.source] ?? CHANNEL_VISUALS.CUSTOM;
          const state = channels[channel.source];
          const isConnected = state?.isConnected ?? false;
          const autoReply = state?.autoReply ?? false;
          const isPending = pendingSource === channel.source;
          const lock = { locked: channel.locked, minPlanLabel: channel.minPlanLabel };
          const comingSoon = channel.availability === "coming_soon";

          return (
            <div
              key={channel.source}
              className={`relative flex flex-col gap-3 rounded-[14px] border bg-white p-5 transition-colors dark:bg-surface-elevated ${isConnected ? "border-[var(--accent)]" : "border-border hover:border-[var(--accent-border)]"}`}
            >
              <div className="absolute right-3.5 top-3.5 z-[2] flex items-center gap-1.5">
                <span className="hidden">Auto-reply</span>
                <label className="rc-toggle">
                  <input
                    type="checkbox"
                    checked={autoReply}
                    disabled={isPending || lock.locked || comingSoon}
                    onChange={(e) =>
                      onToggleAutoReply(channel.source, e.target.checked)
                    }
                  />
                  <span className="rc-toggle-slider" />
                </label>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex size-[42px] shrink-0 items-center justify-center rounded-[10px] text-xl" style={visual.logoStyle}>
                  {visual.logo}
                </div>
                <div>
                  <div className="font-display text-[14.5px] font-bold text-content-primary">{channel.name}</div>
                  {comingSoon ? (
                    <span className="inline-flex items-center gap-[5px] rounded-full border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.12)] px-2.5 py-[3px] text-[11px] font-semibold text-[#F59E0B]">
                      Coming soon
                    </span>
                  ) : channel.staticBadge ? (
                    <span className="inline-flex items-center gap-[5px] rounded-full border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.12)] px-2.5 py-[3px] text-[11px] font-semibold text-[#F59E0B]">
                      <i
                        className={`ti ${channel.staticBadge.icon}`}
                        style={{ fontSize: 9 }}
                      />{" "}
                      {channel.staticBadge.label}
                    </span>
                  ) : isConnected ? (
                    <span className="inline-flex items-center gap-[5px] rounded-full bg-[rgba(34,197,94,0.12)] px-2.5 py-[3px] text-[11px] font-semibold text-[#15803D] dark:bg-[#14532D] dark:text-[#4ADE80]">
                      <i className="ti ti-circle-filled" style={{ fontSize: 7 }} />{" "}
                      Connected
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-[5px] rounded-full border border-border bg-surface-input px-2.5 py-[3px] text-[11px] font-semibold text-content-dim">
                      <i className="ti ti-circle" style={{ fontSize: 7 }} /> Not
                      connected
                    </span>
                  )}
                </div>
              </div>
              <div className="text-[12.5px] leading-normal text-content-muted">{channel.description}</div>
              {comingSoon ? (
                <div className="rounded-[10px] border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.12)] px-2.5 py-2 text-xs text-[#F59E0B]">
                  Coming soon — this integration isn&apos;t available to connect yet.
                </div>
              ) : lock.locked ? (
                <UpgradeNote minPlanLabel={lock.minPlanLabel} />
              ) : null}
              <div className="mt-auto flex gap-2">
                {isConnected && channel.access === "connect" ? (
                  <>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ flex: 1, fontSize: 13 }}
                      onClick={() => openSettings(channel.source)}
                      disabled={isPending || lock.locked}
                    >
                      Settings
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 13, color: "var(--danger)" }}
                      onClick={() => onDisconnect(channel.source)}
                      disabled={isPending}
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  renderActionButton(channel)
                )}
              </div>
            </div>
          );
        })}

        {/* Custom API */}
        {customChannel
          ? (() => {
              const visual = CHANNEL_VISUALS.CUSTOM;
              const isPending = pendingSource === "CUSTOM";
              const customLock = customChannel;
              return (
                <div
                  className="relative flex flex-col gap-3 rounded-[14px] border bg-white p-5 transition-colors dark:bg-surface-elevated border-border hover:border-[var(--accent-border)]"
                  style={{
                    borderStyle: "dashed",
                    gridColumn: "1/-1",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 16,
                    padding: "18px 20px",
                  }}
                >
                  <div className="flex size-[42px] shrink-0 items-center justify-center rounded-[10px] text-xl" style={visual.logoStyle}>
                    {visual.logo}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div className="font-display text-[14.5px] font-bold text-content-primary">{customChannel.name}</div>
                    <div className="text-[12.5px] leading-normal text-content-muted" style={{ marginTop: 2 }}>
                      {customChannel.description}
                    </div>
                    {customLock.availability === "coming_soon" ? (
                      <div className="mt-2 rounded-[10px] border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.12)] px-2.5 py-2 text-xs text-[#F59E0B]">
                        Coming soon — this integration isn&apos;t available to connect yet.
                      </div>
                    ) : customLock.locked ? (
                      <UpgradeNote minPlanLabel={customLock.minPlanLabel} />
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ whiteSpace: "nowrap" }}
                    onClick={() => openSettings("CUSTOM")}
                    disabled={isPending || customLock.locked || customLock.availability === "coming_soon"}
                  >
                    <i className={`ti ${customChannel.actionIcon}`} style={{ fontSize: 13 }} />{" "}
                    {customChannel.actionLabel}
                  </button>
                </div>
              );
            })()
          : null}
      </div>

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
          <div className="grid gap-2 py-2">
            <label className="form-label" htmlFor="channel-ref">
              {activeMeta?.refLabel}
            </label>
            <input
              id="channel-ref"
              className="form-input"
              value={refDraft}
              onChange={(event) => setRefDraft(event.target.value)}
              placeholder={activeMeta?.refPlaceholder}
            />
          </div>
          <DialogFooter>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setDialogSource(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-accent"
              onClick={saveDialog}
              disabled={pendingSource === dialogSource}
            >
              {dialogSource && channels[dialogSource]?.isConnected
                ? "Save settings"
                : "Connect"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

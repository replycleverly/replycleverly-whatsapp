"use client";

import { toast } from "sonner";

import { MAX_ALLOWED_DOMAINS } from "@/lib/ai-agent/allowed-domains";
import {
  DEFAULT_DEPLOYMENT_CHANNEL_VISUAL,
  DEPLOYMENT_CHANNEL_VISUALS,
  DEPLOYMENT_SKELETON_CARD_COUNT,
  COMMENT_AI_PAUSED_REASON,
  commentAiBlockReason,
  deploymentChannelBlockReason,
  type DeploymentChannel,
} from "@/lib/ai-agent/constants";
import { WIDGET_CDN_URL } from "@/lib/ai-agent/widget-cdn";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type StepDeploymentProps = {
  /** While the saved config (widget token + id) is still loading, show a skeleton. */
  isLoading?: boolean;
  /** chatbot_scripts.widget_token — identifies this business to the widget. */
  widgetToken: string | null;
  /** teams.id — the business the widget belongs to (for the test-page URL). */
  teamId: string | null;
  /** chatbot_scripts.id — the widget embed row (for the test-page URL). */
  widgetId: string | null;
  /**
   * Data-driven channel list: the Website card followed by the chat catalog
   * (integration_providers, category 'chat'), with live connected state.
   */
  channels: DeploymentChannel[];
  deploymentChannels: Record<string, boolean>;
  toggleDeploymentChannel: (id: string, enabled: boolean) => void;
  /** Per-channel "AI replies to comments" toggles (agent_runtime_config.commentAiChannels). */
  commentAiChannels: Record<string, boolean>;
  toggleCommentAi: (id: string, enabled: boolean) => void;
  /** chatbot_scripts.is_active — whether the web widget is enabled by the tenant. */
  widgetActive: boolean;
  /** chatbot_scripts.admin_blocked — platform-admin block (tenant can't toggle). */
  widgetAdminBlocked: boolean;
  /** True while the enable/disable switch is persisting. */
  isTogglingWidget: boolean;
  onToggleWidgetActive: (active: boolean) => void;
  /** True while the widget row is being created. */
  isCreatingWidget: boolean;
  /** Creates the widget row + token for a team that has none yet. */
  onCreateWidget: () => void;
  /** chatbot_scripts.allowed_domains — sites allowed to load this widget.
   *  Empty = no restriction. Persisted with the wizard's Save. */
  allowedDomains: string[];
  /** Widget disabled or admin-blocked → its config (incl. domains) is read-only. */
  allowedDomainsLocked: boolean;
  onAddAllowedDomain: () => void;
  onChangeAllowedDomain: (index: number, value: string) => void;
  onRemoveAllowedDomain: (index: number) => void;
};

/** Wizard step 5 — deployment: embed snippet + per-channel AI toggles. */
export function StepDeployment({
  isLoading = false,
  widgetToken,
  teamId,
  widgetId,
  channels,
  deploymentChannels,
  toggleDeploymentChannel,
  commentAiChannels,
  toggleCommentAi,
  widgetActive,
  widgetAdminBlocked,
  isTogglingWidget,
  onToggleWidgetActive,
  isCreatingWidget,
  onCreateWidget,
  allowedDomains,
  allowedDomainsLocked,
  onAddAllowedDomain,
  onChangeAllowedDomain,
  onRemoveAllowedDomain,
}: StepDeploymentProps) {
  // The live embed: the widget reads its token from window.ReplyCleverly and
  // fetches this business's config from the worker by that token.
  const embedSnippet = `<script>\n  window.ReplyCleverly = { token: "${
    widgetToken ?? "YOUR_WIDGET_TOKEN"
  }" };\n</script>\n<script src="${WIDGET_CDN_URL}" async></script>`;

  // The in-dashboard test harness loads this exact embed on a scratch page so
  // the widget can be exercised without deploying it to a live site. Available
  // once the widget row exists (i.e. after the first save).
  const testPageUrl =
    teamId && widgetId ? `/dashboard/chat-widget/${teamId}/${widgetId}` : null;

  // The cap is enforced again server-side (lib/ai-agent/schemas.ts) — this only
  // stops the owner adding a row they can't save.
  const domainLimitReached = allowedDomains.length >= MAX_ALLOWED_DOMAINS;

  if (isLoading) {
    return (
      <>
        <div className="biz-step-title">Deployment</div>
        <p className="biz-step-desc">
          Connect and distribute your agent across website, social channels, and
          phone lines.
        </p>

        {/* Embed snippet card skeleton */}
        <div className="biz-card">
          <div className="biz-card-heading">
            <Skeleton className="size-7 shrink-0 rounded-full" />
            <div className="flex-1">
              <Skeleton className="h-4 w-[240px] rounded-md" />
              <Skeleton className="mt-2 h-3 w-full max-w-[460px] rounded-md" />
            </div>
          </div>
          <div className="mt-4 max-w-[700px] overflow-hidden rounded-[12px] border border-border bg-muted/40">
            <div
              className="flex items-center justify-between gap-2 border-b border-border px-3 py-2"
              style={{ background: "var(--bg-input)" }}
            >
              <Skeleton className="h-3 w-[110px] rounded-md" />
              <div style={{ display: "flex", gap: 8 }}>
                <Skeleton className="h-[26px] w-[92px] rounded-md" />
                <Skeleton className="h-[26px] w-[64px] rounded-md" />
              </div>
            </div>
            <div className="space-y-2 p-4">
              <Skeleton className="h-3 w-[70%] rounded-md" />
              <Skeleton className="h-3 w-[85%] rounded-md" />
              <Skeleton className="h-3 w-[55%] rounded-md" />
            </div>
          </div>
        </div>

        {/* Allowed domains card skeleton */}
        <div className="biz-card">
          <div className="biz-card-heading">
            <Skeleton className="size-7 shrink-0 rounded-full" />
            <div className="flex-1">
              <Skeleton className="h-4 w-[160px] rounded-md" />
              <Skeleton className="mt-2 h-3 w-full max-w-[420px] rounded-md" />
            </div>
          </div>
          <div className="mt-4 max-w-[600px] space-y-2">
            <Skeleton className="h-9 w-full rounded-[10px]" />
            <Skeleton className="h-8 w-[130px] rounded-[10px]" />
          </div>
        </div>

        {/* Per-channel card skeletons — same responsive grid as the real cards */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
            gap: 12,
            marginTop: 14,
          }}
        >
          {Array.from({ length: DEPLOYMENT_SKELETON_CARD_COUNT }).map(
            (_, index) => (
            <div
              className="biz-card"
              key={index}
              style={{
                margin: 0,
                padding: 16,
                height: "100%",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Skeleton className="size-[38px] shrink-0 rounded-[10px]" />
                <div className="space-y-2">
                  <Skeleton className="h-4 w-[110px] rounded-md" />
                  <Skeleton className="h-3 w-[80px] rounded-md" />
                </div>
              </div>
              <div className="space-y-2">
                <Skeleton className="h-3 w-full rounded-md" />
                <Skeleton className="h-3 w-[70%] rounded-md" />
              </div>
              <div
                style={{
                  marginTop: "auto",
                  paddingTop: 10,
                  borderTop: "1px solid var(--border-soft)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Skeleton className="h-3 w-[80px] rounded-md" />
                <Skeleton className="h-[21px] w-[38px] rounded-full" />
              </div>
            </div>
            ),
          )}
        </div>
      </>
    );
  }

  return (
          <>
            <div className="biz-step-title">Deployment</div>
            <p className="biz-step-desc">
              Connect and distribute your agent across website, social channels,
              and phone lines.
            </p>

            {/* Web widget enable/disable */}
            <div className="biz-card">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                }}
              >
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 11,
                    background: "var(--bg-input)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <i
                    className="ti ti-world"
                    style={{ fontSize: 20, color: "var(--text-primary)" }}
                    aria-hidden
                  />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="biz-card-title">Web widget</div>
                  <div className="biz-card-sub">
                    {widgetAdminBlocked
                      ? "This widget has been blocked by an administrator. Please contact support to restore access."
                      : widgetActive
                        ? "Your web widget is live. Disabling it stops the widget on your site and locks its Appearance settings."
                        : "Your web widget is disabled. It won’t load on your site, and Appearance is read-only until you re-enable it."}
                  </div>
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    gap: 4,
                  }}
                >
                  <label
                    className="rc-toggle"
                    title={
                      widgetAdminBlocked
                        ? "Blocked by an administrator"
                        : widgetActive
                          ? "Disable the web widget"
                          : "Enable the web widget"
                    }
                  >
                    <input
                      type="checkbox"
                      checked={widgetActive && !widgetAdminBlocked}
                      disabled={widgetAdminBlocked || isTogglingWidget}
                      onChange={(event) =>
                        onToggleWidgetActive(event.target.checked)
                      }
                    />
                    <span className="rc-toggle-slider" />
                  </label>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    {widgetAdminBlocked
                      ? "Blocked"
                      : widgetActive
                        ? "Enabled"
                        : "Disabled"}
                  </span>
                </div>
              </div>
              {widgetAdminBlocked ? (
                <div
                  style={{
                    marginTop: 12,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 12px",
                    borderRadius: 10,
                    fontSize: 12.5,
                    color: "var(--danger)",
                    background: "rgba(239,68,68,0.10)",
                    border: "1px solid rgba(239,68,68,0.25)",
                  }}
                >
                  <i className="ti ti-ban" style={{ fontSize: 14 }} aria-hidden />
                  <span>
                    Blocked by an administrator — you can’t modify or re-enable
                    this widget.
                  </span>
                </div>
              ) : null}
            </div>

            {/* Website embed snippet */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">
                  <i className="ti ti-device-desktop" style={{ fontSize: 13 }} />
                </div>
                <div>
                  <div className="biz-card-title">
                    Connect your agent via apps or APIs
                  </div>
                  <div className="biz-card-sub">
                    Embed this snippet into your HTML and get your agent running
                    in minutes. Paste it just before the closing{" "}
                    <code
                      style={{
                        background: "var(--bg-input)",
                        padding: "1px 5px",
                        borderRadius: 4,
                        fontSize: 11,
                      }}
                    >
                      &lt;/body&gt;
                    </code>{" "}
                    tag.
                  </div>
                </div>
              </div>
              <div className="mt-4 max-w-[700px] overflow-hidden rounded-[12px] border border-border bg-muted/40">
                <div
                  className="flex items-center justify-between gap-2 border-b border-border px-3 py-2"
                  style={{ background: "var(--bg-input)" }}
                >
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: "0.06em",
                      textTransform: "uppercase",
                      color: "var(--text-dim)",
                    }}
                  >
                    Install Snippet
                  </span>
                  <div style={{ display: "flex", gap: 8 }}>
                    {testPageUrl ? (
                      <a
                        href={testPageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-secondary"
                        style={{
                          fontSize: 12.5,
                          padding: "5px 10px",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          textDecoration: "none",
                        }}
                        title="Open a test page with the live widget in a new tab"
                      >
                        <i
                          className="ti ti-external-link"
                          style={{ fontSize: 13 }}
                        />{" "}
                        Test Widget
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{
                          fontSize: 12.5,
                          padding: "5px 10px",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                        }}
                        disabled={isCreatingWidget || !teamId}
                        onClick={onCreateWidget}
                        title="Create this business's web widget and its embed token"
                      >
                        <i className="ti ti-plus" style={{ fontSize: 13 }} />{" "}
                        {isCreatingWidget ? "Creating…" : "Create Widget"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 12.5, padding: "5px 10px" }}
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(embedSnippet)
                          .then(() =>
                            toast.success("Embed snippet copied to clipboard."),
                          );
                      }}
                    >
                      <i className="ti ti-copy" style={{ fontSize: 13 }} /> Copy
                    </button>
                  </div>
                </div>
                <pre
                  className="overflow-x-auto p-4 text-xs text-foreground"
                  style={{ whiteSpace: "pre" }}
                >
                  <code>{embedSnippet}</code>
                </pre>
              </div>
            </div>

            {/* Allowed domains — which sites may load this widget */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">
                  <i className="ti ti-shield-lock" style={{ fontSize: 13 }} />
                </div>
                <div>
                  <div className="biz-card-title">Allowed Domains</div>
                  <div className="biz-card-sub">
                    Restrict where your widget can run. Only the domains listed
                    here will be able to load the widget and start
                    conversations. Leave the list empty to allow any website.
                  </div>
                </div>
                <span
                  style={{
                    marginLeft: "auto",
                    marginTop: 2,
                    flexShrink: 0,
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: domainLimitReached
                      ? "var(--danger)"
                      : "var(--text-muted)",
                    whiteSpace: "nowrap",
                  }}
                >
                  {allowedDomains.length} / {MAX_ALLOWED_DOMAINS}
                </span>
              </div>

              <div style={{ maxWidth: 600, marginTop: 16 }}>
                {allowedDomains.length === 0 ? (
                  <div
                    style={{
                      padding: "12px 14px",
                      borderRadius: 10,
                      border: "1px dashed var(--border)",
                      background: "var(--bg-input)",
                      fontSize: 12.5,
                      color: "var(--text-muted)",
                    }}
                  >
                    No domains added — the widget can be embedded on any
                    website.
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 7,
                    }}
                  >
                    {allowedDomains.map((domain, index) => (
                      <div
                        key={index}
                        style={{
                          display: "flex",
                          gap: 7,
                          alignItems: "center",
                        }}
                      >
                        <input
                          type="text"
                          className="form-input"
                          style={{ flex: 1 }}
                          placeholder="example.com"
                          value={domain}
                          disabled={allowedDomainsLocked}
                          onChange={(event) =>
                            onChangeAllowedDomain(index, event.target.value)
                          }
                        />
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: "7px 10px", flexShrink: 0 }}
                          disabled={allowedDomainsLocked}
                          onClick={() => onRemoveAllowedDomain(index)}
                          aria-label={`Remove ${domain || "domain"}`}
                        >
                          <i className="ti ti-x" style={{ fontSize: 11 }} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  className="btn-secondary"
                  style={{ marginTop: 8, fontSize: 13 }}
                  disabled={allowedDomainsLocked || domainLimitReached}
                  title={
                    domainLimitReached
                      ? `You can allow up to ${MAX_ALLOWED_DOMAINS} domains.`
                      : "Add a domain"
                  }
                  onClick={onAddAllowedDomain}
                >
                  <i className="ti ti-plus" style={{ fontSize: 13 }} /> Add
                  domain
                </button>

                <div className="help-text" style={{ marginTop: 8 }}>
                  Enter one domain per row, without <code>https://</code> — for
                  example <strong>example.com</strong>. Use{" "}
                  <strong>*.example.com</strong> to cover every subdomain
                  (shop.example.com, app.example.com) as well as the main
                  domain. Changes apply after you save.
                  {domainLimitReached ? (
                    <>
                      {" "}
                      You have reached the limit of {MAX_ALLOWED_DOMAINS}{" "}
                      domains.
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Per-channel AI toggles — responsive grid of square-ish cards */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns:
                  "repeat(auto-fill, minmax(260px, 1fr))",
                gap: 12,
                marginTop: 14,
              }}
            >
              {channels.map((channel) => {
                const blockReason = deploymentChannelBlockReason(
                  channel.name,
                  channel.availability,
                );
                const comingSoon = channel.availability === "coming_soon";
                const noApiYet = channel.availability === "unavailable";
                // Locked by the provider's availability, same as the disabled
                // card on Settings → Integrations; the server refuses it too.
                const toggleLocked = !channel.connected || blockReason !== null;
                const aiOn =
                  blockReason === null &&
                  (deploymentChannels[channel.id] ?? false);
                // Channels with public comments get a second toggle, separate from
                // DMs. Same locking as the card: not connected, coming soon.
                const hasCommentAi = channel.supportsComments;
                const commentLockReason = hasCommentAi
                  ? commentAiBlockReason(channel)
                  : null;
                const commentAiOn =
                  commentLockReason === null &&
                  (commentAiChannels[channel.id] ?? false);
                const statusLabel = comingSoon
                  ? "Coming soon"
                  : noApiYet
                    ? "No official API yet"
                    : channel.connected
                      ? "Connected"
                      : "Not connected";
                const statusColor = comingSoon
                  ? "var(--warning)"
                  : channel.connected
                    ? "var(--success)"
                    : "var(--text-dim)";
                const toggleTitle =
                  blockReason ??
                  (channel.connected
                    ? "AI responding"
                    : "Connect this channel first");
                const visual =
                  DEPLOYMENT_CHANNEL_VISUALS[channel.id] ??
                  DEFAULT_DEPLOYMENT_CHANNEL_VISUAL;
                return (
                  <div
                    className="biz-card"
                    key={channel.id}
                    style={{
                      margin: 0,
                      // Tighter than the default 20px/22px: these cards sit in
                      // ~260px grid cells, where that padding leaves too little
                      // room and every line wraps.
                      padding: 16,
                      height: "100%",
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                    }}
                  >
                    {/* Identity: icon + name over its connection status. */}
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 10 }}
                    >
                      <div
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: 10,
                          background: visual.iconBg,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <i
                          className={cn("ti", visual.icon)}
                          style={{ fontSize: 19, color: visual.iconColor }}
                          aria-hidden
                        />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          className="font-display"
                          title={channel.name}
                          style={{
                            fontSize: 14,
                            fontWeight: 700,
                            color: "var(--text-primary)",
                            lineHeight: 1.3,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {channel.name}
                        </div>
                        {/* A dot + label rather than a pill: it sits on its own
                            line, so a long name never fights it for width. */}
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            marginTop: 3,
                            fontSize: 11,
                            fontWeight: 600,
                            color: statusColor,
                          }}
                        >
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: "50%",
                              flexShrink: 0,
                              background: statusColor,
                            }}
                            aria-hidden
                          />
                          {statusLabel}
                        </div>
                      </div>
                    </div>

                    {/* Clamped to two lines so cards keep a predictable rhythm
                        however long the catalog's copy is. */}
                    <p
                      style={{
                        margin: 0,
                        fontSize: 12.5,
                        lineHeight: 1.5,
                        color: "var(--text-muted)",
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                      title={channel.description}
                    >
                      {channel.description}
                    </p>

                    {!channel.connected && blockReason === null ? (
                      <div
                        style={{
                          fontSize: 11.5,
                          color: "var(--text-dim)",
                          display: "flex",
                          alignItems: "center",
                          gap: 5,
                          minWidth: 0,
                        }}
                      >
                        <i
                          className="ti ti-info-circle"
                          style={{ fontSize: 12, flexShrink: 0 }}
                          aria-hidden
                        />
                        <span
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          Connect in Settings → Integrations
                        </span>
                      </div>
                    ) : null}

                    {/* Footer pinned to the bottom (marginTop:auto) so the
                        toggles line up across a row of uneven cards. */}
                    <div
                      style={{
                        marginTop: "auto",
                        paddingTop: 10,
                        borderTop: "1px solid var(--border-soft)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 500,
                          color: channel.connected
                            ? "var(--text-muted)"
                            : "var(--text-dim)",
                        }}
                      >
                        AI responding
                      </span>
                      {/* A disabled input emits no pointer events, so the
                          tooltip trigger wraps the label instead. */}
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <label
                              className="rc-toggle"
                              style={{ opacity: toggleLocked ? 0.45 : 1 }}
                            >
                              <input
                                type="checkbox"
                                checked={channel.connected && aiOn}
                                disabled={toggleLocked}
                                aria-label={`${channel.name}: ${toggleTitle}`}
                                onChange={(event) =>
                                  toggleDeploymentChannel(
                                    channel.id,
                                    event.target.checked,
                                  )
                                }
                              />
                              <span className="rc-toggle-slider" />
                            </label>
                          </TooltipTrigger>
                          {toggleLocked ? (
                            <TooltipContent>{toggleTitle}</TooltipContent>
                          ) : null}
                        </Tooltip>
                      </TooltipProvider>
                    </div>

                    {hasCommentAi ? (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 500,
                            color:
                              commentLockReason === null
                                ? "var(--text-muted)"
                                : "var(--text-dim)",
                          }}
                        >
                          AI replies to comments
                          {commentLockReason === COMMENT_AI_PAUSED_REASON ? (
                            <span
                              style={{
                                display: "block",
                                fontSize: 11,
                                fontWeight: 400,
                              }}
                            >
                              Manual comments only
                            </span>
                          ) : null}
                        </span>
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <label
                                className="rc-toggle"
                                style={{
                                  opacity: commentLockReason === null ? 1 : 0.45,
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={commentAiOn}
                                  disabled={commentLockReason !== null}
                                  aria-label={`${channel.name} comments: AI replies`}
                                  onChange={(event) =>
                                    toggleCommentAi(
                                      channel.id,
                                      event.target.checked,
                                    )
                                  }
                                />
                                <span className="rc-toggle-slider" />
                              </label>
                            </TooltipTrigger>
                            <TooltipContent>
                              {commentLockReason ??
                                "The AI answers public comments on your posts"}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </>
  );
}

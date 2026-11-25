"use client";

import { Lock } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DEFAULT_LAUNCHER_BG_COLOR,
  WIDGET_ICON_PRESETS,
} from "@/lib/ai-agent/constants";
import { WIDGET_FONT_OPTIONS } from "@/lib/ai-agent/fonts";
import type { AiAgentWidgetConfig } from "@/lib/ai-agent/types";
import { cn } from "@/lib/utils";

import { ColorField } from "./color-field";

export type StepAppearanceProps = {
  configError: string | null;
  /**
   * When true the whole step is read-only: the web widget is disabled by the
   * tenant or blocked by an admin. Appearance is web-widget-specific, so it
   * locks; global steps stay editable.
   */
  locked?: boolean;
  /** True when the lock is due to a platform-admin block (vs tenant-disabled). */
  adminBlocked?: boolean;
  /* Agent display name (persisted as aiConfig.bot_name) */
  agentDisplayName: string;
  setAgentDisplayName: (value: string) => void;
  /* Chat screen text */
  chatScreenEnabled: boolean;
  setChatScreenEnabled: (value: boolean) => void;
  greetingMessage: string;
  setGreetingMessage: (value: string) => void;
  starterQuestions: string[];
  setStarterQuestions: Dispatch<SetStateAction<string[]>>;
  /* Welcome banner */
  welcomeBannerEnabled: boolean;
  setWelcomeBannerEnabled: (value: boolean) => void;
  welcomeTitle: string;
  setWelcomeTitle: (value: string) => void;
  welcomeSubtitle: string;
  setWelcomeSubtitle: (value: string) => void;
  welcomeDelaySeconds: number;
  setWelcomeDelaySeconds: (value: number) => void;
  notificationSound: boolean;
  setNotificationSound: (value: boolean) => void;
  /* Branding & colors */
  channelAvatarUrl: string | null;
  setChannelAvatarUrl: (value: string | null) => void;
  /** Built-in avatar icon key; "" = no preset (upload or initials). */
  avatarIcon: string;
  setAvatarIcon: (value: string) => void;
  isUploadingAvatar: boolean;
  isUploadingLauncherIcon: boolean;
  isUploadingPoweredLogo: boolean;
  uploadAppearanceImage: (
    file: File,
    target: "launcherIcon" | "avatar" | "poweredLogo",
  ) => Promise<void>;
  primaryColor: string;
  setPrimaryColor: (value: string) => void;
  /** Widget header foreground; "" = the widget's default white. */
  headerTextColor: string;
  setHeaderTextColor: (value: string) => void;
  /* Launcher colors (edited in the Widget Launcher Icon card) */
  iconBgColor: string;
  setIconBgColor: (value: string) => void;
  launcherIconColor: string;
  setLauncherIconColor: (value: string) => void;
  /* Chat colors (edited in the Branding & Colors card) */
  /** Chat pane background — the message area behind the bubbles. */
  chatBackgroundColor: string;
  setChatBackgroundColor: (value: string) => void;
  /** One colour for the AI reply bubbles AND the welcome banner. */
  cardColor: string;
  setCardColor: (value: string) => void;
  /** Text colour inside those cards. */
  cardTextColor: string;
  setCardTextColor: (value: string) => void;
  /* Font & display */
  fontFamily: string;
  setFontFamily: (value: string) => void;
  /* Theme, position, launcher */
  theme: "light" | "dark" | "auto";
  setTheme: (value: "light" | "dark" | "auto") => void;
  bubblePosition: AiAgentWidgetConfig["bubblePosition"];
  setBubblePosition: (value: AiAgentWidgetConfig["bubblePosition"]) => void;
  launcherShape: "round" | "square" | "wide";
  setLauncherShape: (value: "round" | "square" | "wide") => void;
  launcherIcon: string;
  setLauncherIcon: (value: string) => void;
  /** Custom launcher icon image; when set it wins over the preset. */
  launcherIconUrl: string | null;
  setLauncherIconUrl: (value: string | null) => void;
  /* Powered by (white label) */
  brandingRemoved: boolean;
  /**
   * True when buying the $25/mo add-on would unlock whitelabel (the plan makes
   * it purchasable and it hasn't been bought yet). When false AND branding
   * can't be removed, whitelabel simply isn't available on the current plan.
   */
  whitelabelPurchasable: boolean;
  whitelabelPending: boolean;
  startWhitelabelCheckout: () => Promise<void>;
  poweredByEnabled: boolean;
  setPoweredByEnabled: (value: boolean) => void;
  poweredByName: string;
  setPoweredByName: (value: string) => void;
  poweredByLogoUrl: string | null;
  setPoweredByLogoUrl: (value: string | null) => void;
  disclaimer: string;
  setDisclaimer: (value: string) => void;
};

/**
 * The fixed disclaimer shown when the disclaimer toggle is ON. The field is
 * read-only — owners choose whether to show it, not what it says — so the copy
 * stays consistent across every widget.
 */
export const STATIC_DISCLAIMER =
  "AI responses may not always be accurate. Please verify important information.";

/** Wizard step 2 — chat widget appearance. */
export function StepAppearance(props: StepAppearanceProps) {
  const {
    configError,
    locked = false,
    adminBlocked = false,
    agentDisplayName,
    setAgentDisplayName,
    chatScreenEnabled,
    setChatScreenEnabled,
    greetingMessage,
    setGreetingMessage,
    starterQuestions,
    setStarterQuestions,
    welcomeBannerEnabled,
    setWelcomeBannerEnabled,
    welcomeTitle,
    setWelcomeTitle,
    welcomeSubtitle,
    setWelcomeSubtitle,
    welcomeDelaySeconds,
    setWelcomeDelaySeconds,
    notificationSound,
    setNotificationSound,
    channelAvatarUrl,
    setChannelAvatarUrl,
    avatarIcon,
    setAvatarIcon,
    isUploadingAvatar,
    isUploadingLauncherIcon,
    isUploadingPoweredLogo,
    uploadAppearanceImage,
    primaryColor,
    setPrimaryColor,
    headerTextColor,
    setHeaderTextColor,
    iconBgColor,
    setIconBgColor,
    launcherIconColor,
    setLauncherIconColor,
    chatBackgroundColor,
    setChatBackgroundColor,
    cardColor,
    setCardColor,
    cardTextColor,
    setCardTextColor,
    fontFamily,
    setFontFamily,
    theme,
    setTheme,
    bubblePosition,
    setBubblePosition,
    launcherShape,
    setLauncherShape,
    launcherIcon,
    setLauncherIcon,
    launcherIconUrl,
    setLauncherIconUrl,
    brandingRemoved,
    whitelabelPurchasable,
    whitelabelPending,
    startWhitelabelCheckout,
    poweredByEnabled,
    setPoweredByEnabled,
    poweredByName,
    setPoweredByName,
    poweredByLogoUrl,
    setPoweredByLogoUrl,
    disclaimer,
    setDisclaimer,
  } = props;

  return (
          <>
            <div className="biz-step-title">Website Appearance</div>
            <p className="biz-step-desc">
              Personalise how your chat widget looks and behaves for your
              visitors.
            </p>

            {configError ? (
              <p className="text-xs text-muted-foreground">{configError}</p>
            ) : null}

            {locked ? (
              <div
                className={cn(
                  "mb-1 flex items-start gap-2.5 rounded-[12px] border px-4 py-3 text-sm",
                  adminBlocked
                    ? "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
                )}
                role="status"
              >
                <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
                <div>
                  <p className="font-medium">
                    {adminBlocked
                      ? "This widget has been blocked by an administrator."
                      : "The web widget is disabled."}
                  </p>
                  <p className="mt-0.5 text-xs opacity-90">
                    {adminBlocked
                      ? "Website Appearance is read-only. Please contact support to restore access."
                      : "Website Appearance is read-only. Re-enable the web widget in the Deployment step to edit it. Your other settings stay available."}
                  </p>
                </div>
              </div>
            ) : null}

            <fieldset
              disabled={locked}
              className={cn(
                "m-0 flex min-w-0 flex-col gap-0 border-0 p-0",
                locked && "pointer-events-none select-none opacity-60",
              )}
            >

            {/* CARD 1: Agent Display Name */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">1</div>
                <div>
                  <div className="biz-card-title">Agent Display Name</div>
                  <div className="biz-card-sub">
                    This is the name your AI agent will use to introduce itself to
                    customers during conversations.
                  </div>
                </div>
              </div>
              <div
                className="form-group"
                style={{ maxWidth: 440, marginTop: 16 }}
              >
                <label className="form-label">
                  Agent Display Name{" "}
                  <span style={{ color: "var(--danger)" }}>*</span>
                </label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Aria, Max, Support Bot"
                  value={agentDisplayName}
                  onChange={(event) => setAgentDisplayName(event.target.value)}
                />
                <div className="help-text" style={{ marginTop: 4 }}>
                  e.g. &quot;Hi, I&apos;m <strong>Naya</strong>, your AI
                  assistant.&quot; This is what the AI says in chat.
                </div>
              </div>
            </div>

            {/* CARD 2: Auto Welcome Message Banner */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">2</div>
                <div>
                  <div className="biz-card-title">
                    Auto Welcome Message Banner
                  </div>
                  <div className="biz-card-sub">
                    The AI will automatically send a greeting message to the user
                    when they open the chat.
                  </div>
                </div>
                <label
                  className="rc-toggle"
                  style={{ marginLeft: "auto", marginTop: 2 }}
                >
                  <input
                    type="checkbox"
                    checked={welcomeBannerEnabled}
                    onChange={(event) =>
                      setWelcomeBannerEnabled(event.target.checked)
                    }
                  />
                  <span className="rc-toggle-slider" />
                </label>
              </div>
              <div className="biz-welcome-grid" style={{ marginTop: 16 }}>
                <div className="form-group">
                  <label className="form-label">Title</label>
                  <input
                    type="text"
                    className="form-input"
                    value={welcomeTitle}
                    onChange={(event) => setWelcomeTitle(event.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Subtitle</label>
                  <input
                    type="text"
                    className="form-input"
                    value={welcomeSubtitle}
                    onChange={(event) => setWelcomeSubtitle(event.target.value)}
                  />
                </div>
              </div>
              <div className="biz-welcome-grid" style={{ marginTop: 4 }}>
                <div className="form-group">
                  <label className="form-label">Show after delay (seconds)</label>
                  <input
                    type="number"
                    className="form-input"
                    min={0}
                    max={60}
                    value={welcomeDelaySeconds}
                    onChange={(event) =>
                      setWelcomeDelaySeconds(Number(event.target.value) || 0)
                    }
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Notification Sound</label>
                  <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                    <button
                      type="button"
                      className={cn(
                        "biz-sel-btn",
                        notificationSound && "active",
                      )}
                      style={{ maxWidth: 100, fontSize: 13 }}
                      onClick={() => setNotificationSound(true)}
                    >
                      <i className="ti ti-volume" style={{ fontSize: 13 }} />{" "}
                      Sound on
                    </button>
                    <button
                      type="button"
                      className={cn(
                        "biz-sel-btn",
                        !notificationSound && "active",
                      )}
                      style={{ maxWidth: 100, fontSize: 13 }}
                      onClick={() => setNotificationSound(false)}
                    >
                      <i
                        className="ti ti-volume-off"
                        style={{ fontSize: 13 }}
                      />{" "}
                      Sound off
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* CARD 3: Chat Screen Text */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">3</div>
                <div>
                  <div className="biz-card-title">Chat Screen Text</div>
                  <div className="biz-card-sub">
                    Configure the greeting and starter questions shown to
                    visitors.
                  </div>
                </div>
                <label
                  className="rc-toggle"
                  style={{ marginLeft: "auto", marginTop: 2 }}
                >
                  <input
                    type="checkbox"
                    checked={chatScreenEnabled}
                    onChange={(event) =>
                      setChatScreenEnabled(event.target.checked)
                    }
                  />
                  <span className="rc-toggle-slider" />
                </label>
              </div>
              {chatScreenEnabled ? (
                <>
                  <div
                    className="form-group"
                    style={{ maxWidth: 600, marginTop: 16 }}
                  >
                    <label className="form-label">Greeting Message</label>
                    <input
                      type="text"
                      className="form-input"
                      value={greetingMessage}
                      onChange={(event) =>
                        setGreetingMessage(event.target.value)
                      }
                    />
                  </div>
                  <div
                    className="form-group"
                    style={{ maxWidth: 600, marginTop: 4 }}
                  >
                    <label className="form-label">Starter Questions</label>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 7,
                      }}
                    >
                      {starterQuestions.map((question, index) => (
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
                            value={question}
                            onChange={(event) =>
                              setStarterQuestions((current) =>
                                current.map((entry, i) =>
                                  i === index ? event.target.value : entry,
                                ),
                              )
                            }
                          />
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: "7px 10px", flexShrink: 0 }}
                            onClick={() =>
                              setStarterQuestions((current) =>
                                current.filter((_, i) => i !== index),
                              )
                            }
                          >
                            <i className="ti ti-x" style={{ fontSize: 11 }} />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ marginTop: 8, fontSize: 13 }}
                      onClick={() =>
                        setStarterQuestions((current) => [...current, ""])
                      }
                    >
                      <i className="ti ti-plus" style={{ fontSize: 13 }} /> Add
                      question
                    </button>
                  </div>
                </>
              ) : null}
            </div>

            {/* CARD 4: Branding & Colors */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">4</div>
                <div>
                  <div className="biz-card-title">Branding &amp; Colors</div>
                  <div className="biz-card-sub">
                    Pick the chat profile picture — a built-in icon or your own
                    image — and choose your brand colors for the best results.
                  </div>
                </div>
              </div>
              <div style={{ maxWidth: 440, marginTop: 16 }}>
                <div>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 600,
                      color: "var(--text-body)",
                      marginBottom: 8,
                    }}
                  >
                    Avatar
                  </div>
                  <div className="help-text" style={{ marginBottom: 9 }}>
                    Shown as the chat profile picture, in the widget header and
                    on each AI message.
                  </div>

                  {/* One row: the built-in presets (same set as the launcher
                      button) plus an upload tile for a custom image. The widget
                      renders one or the other, so picking a preset clears the
                      upload and vice versa (mirrors the launcher icon picker). */}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {WIDGET_ICON_PRESETS.map((icon) => (
                      <button
                        key={icon.key}
                        type="button"
                        className={cn(
                          "biz-icon-opt biz-iconimg-opt",
                          !channelAvatarUrl && avatarIcon === icon.key && "active",
                        )}
                        style={{ padding: "12px 10px" }}
                        onClick={() => {
                          setAvatarIcon(icon.key);
                          setChannelAvatarUrl(null);
                        }}
                      >
                        <i
                          className={cn("ti", icon.key)}
                          style={{
                            fontSize: 17,
                            display: "block",
                            margin: "0 auto 4px",
                          }}
                        />
                        <div style={{ fontSize: 10.5 }}>{icon.label}</div>
                      </button>
                    ))}
                    <label
                      className={cn(
                        "biz-icon-opt biz-iconimg-opt",
                        channelAvatarUrl && "active",
                      )}
                      style={{
                        padding: "12px 10px",
                        borderStyle: channelAvatarUrl ? "solid" : "dashed",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: "none" }}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) void uploadAppearanceImage(file, "avatar");
                          event.target.value = "";
                        }}
                      />
                      {channelAvatarUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={channelAvatarUrl}
                          alt="Avatar"
                          style={{
                            width: 20,
                            height: 20,
                            objectFit: "cover",
                            borderRadius: "50%",
                            display: "block",
                            margin: "0 auto 4px",
                          }}
                        />
                      ) : (
                        <i
                          className="ti ti-upload"
                          style={{
                            fontSize: 17,
                            display: "block",
                            margin: "0 auto 4px",
                          }}
                        />
                      )}
                      <div style={{ fontSize: 10.5 }}>
                        {isUploadingAvatar ? "Uploading…" : "Upload"}
                      </div>
                    </label>
                  </div>
                  <div className="help-text" style={{ marginTop: 6 }}>
                    {channelAvatarUrl
                      ? "Using your uploaded image — 200×200px PNG or SVG works best. Picking an icon replaces it."
                      : avatarIcon
                        ? "Using a built-in icon as the chat profile picture."
                        : "Nothing picked: the agent's initials are shown instead."}
                  </div>

                  {/* The "no picture at all" state (initials) has no tile of its
                      own — this puts it back within reach once something is
                      selected. */}
                  {!channelAvatarUrl && avatarIcon ? (
                    <button
                      type="button"
                      className="biz-sel-btn"
                      style={{ fontSize: 12, marginTop: 6 }}
                      onClick={() => setAvatarIcon("")}
                    >
                      Use the agent&apos;s initials instead
                    </button>
                  ) : null}

                  {channelAvatarUrl ? (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ fontSize: 13, marginTop: 6, width: "100%" }}
                        >
                          <i
                            className="ti ti-trash"
                            style={{ fontSize: 12, color: "var(--danger)" }}
                          />{" "}
                          Remove
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Remove avatar?</AlertDialogTitle>
                          <AlertDialogDescription>
                            This removes the chat profile picture from the widget
                            header and every AI message. It takes effect when you
                            save. You can upload a new one anytime.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => setChannelAvatarUrl(null)}
                          >
                            Remove
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  ) : null}
                </div>
              </div>
              <div style={{ maxWidth: 440, marginTop: 14 }}>
                <ColorField
                  label="Header Color"
                  value={primaryColor}
                  onChange={setPrimaryColor}
                  optional
                  resettable
                  fallbackSwatch="#0242d8"
                  hint="Your brand color, drives the widget header, buttons, and links."
                />
              </div>
              <div style={{ maxWidth: 440, marginTop: 14 }}>
                <ColorField
                  label="Header Text Color"
                  value={headerTextColor}
                  onChange={setHeaderTextColor}
                  optional
                  resettable
                  fallbackSwatch="#ffffff"
                  hint="Agent name, status line and the header buttons. Defaults to white."
                />
              </div>
              <div style={{ maxWidth: 440, marginTop: 14 }}>
                <ColorField
                  label="Background Color"
                  value={chatBackgroundColor}
                  onChange={setChatBackgroundColor}
                  optional
                  resettable
                  hint="Background of the conversation area, behind the messages. Leave blank to follow the widget theme."
                />
              </div>
              {/* One colour for every card on that background — the AI's reply
                  bubbles and the welcome banner — so the two can't drift apart. */}
              <div style={{ maxWidth: 440, marginTop: 14 }}>
                <ColorField
                  label="Card Color"
                  value={cardColor}
                  onChange={setCardColor}
                  optional
                  resettable
                  hint="Background of the AI’s reply bubbles and the welcome banner. Leave blank to follow the widget theme."
                />
              </div>
              <div style={{ maxWidth: 440, marginTop: 14 }}>
                <ColorField
                  label="Card Text Color"
                  value={cardTextColor}
                  onChange={setCardTextColor}
                  optional
                  resettable
                  hint="Text inside the reply bubbles and the welcome banner. Leave blank to follow the widget theme."
                />
              </div>
            </div>

            {/* CARD 5: Font & Display Options */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">5</div>
                <div>
                  <div className="biz-card-title">Font &amp; Display Options</div>
                  <div className="biz-card-sub">
                    Set the font style and extra display behaviour for the
                    widget.
                  </div>
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 14,
                  maxWidth: 440,
                  marginTop: 16,
                }}
              >
                <div className="form-group">
                  <label className="form-label">Font Family</label>
                  <Select value={fontFamily} onValueChange={setFontFamily}>
                    <SelectTrigger className="form-input">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WIDGET_FONT_OPTIONS.map((font) => (
                        <SelectItem key={font} value={font}>
                          {font}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* CARD 6: Widget Theme */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">6</div>
                <div>
                  <div className="biz-card-title">Widget Theme</div>
                  <div className="biz-card-sub">
                    Choose how the chat widget theme appears to your visitors. The
                    live preview on the right reflects your choice.
                  </div>
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  maxWidth: 340,
                  marginTop: 16,
                }}
              >
                <button
                  type="button"
                  className={cn("biz-sel-btn", theme === "light" && "active")}
                  style={{ fontWeight: theme === "light" ? 700 : undefined }}
                  onClick={() => setTheme("light")}
                >
                  <i
                    className="ti ti-sun"
                    style={{
                      fontSize: 16,
                      display: "block",
                      margin: "0 auto 6px",
                    }}
                  />
                  Light only
                </button>
                <button
                  type="button"
                  className={cn("biz-sel-btn", theme === "dark" && "active")}
                  style={{ fontWeight: theme === "dark" ? 700 : undefined }}
                  onClick={() => setTheme("dark")}
                >
                  <i
                    className="ti ti-moon"
                    style={{
                      fontSize: 16,
                      display: "block",
                      margin: "0 auto 6px",
                    }}
                  />
                  Dark only
                </button>
                <button
                  type="button"
                  className={cn("biz-sel-btn", theme === "auto" && "active")}
                  style={{ fontWeight: theme === "auto" ? 700 : undefined }}
                  onClick={() => setTheme("auto")}
                >
                  <i
                    className="ti ti-device-desktop"
                    style={{
                      fontSize: 16,
                      display: "block",
                      margin: "0 auto 6px",
                    }}
                  />
                  Auto
                </button>
              </div>
            </div>

            {/* CARD 7: Widget Position */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">7</div>
                <div>
                  <div className="biz-card-title">Widget Position</div>
                  <div className="biz-card-sub">
                    Choose where the chat widget launcher appears on your website.
                  </div>
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  maxWidth: 460,
                  marginTop: 16,
                }}
              >
                <button
                  type="button"
                  className={cn(
                    "biz-sel-btn",
                    bubblePosition === "left" && "active",
                  )}
                  onClick={() => setBubblePosition("left")}
                >
                  <i
                    className="ti ti-layout-align-left"
                    style={{ fontSize: 13, marginRight: 4 }}
                  />
                  Left
                </button>
                <button
                  type="button"
                  className={cn(
                    "biz-sel-btn",
                    bubblePosition === "center" && "active",
                  )}
                  onClick={() => setBubblePosition("center")}
                >
                  <i
                    className="ti ti-layout-align-center"
                    style={{ fontSize: 13, marginRight: 4 }}
                  />
                  Center
                </button>
                <button
                  type="button"
                  className={cn(
                    "biz-sel-btn",
                    bubblePosition === "right" && "active",
                  )}
                  onClick={() => setBubblePosition("right")}
                >
                  <i
                    className="ti ti-layout-align-right"
                    style={{ fontSize: 13, marginRight: 4 }}
                  />
                  Right
                </button>
              </div>
            </div>

            {/* CARD 8: Widget Launcher Icon */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">8</div>
                <div>
                  <div className="biz-card-title">Widget Launcher Icon</div>
                  <div className="biz-card-sub">
                    Customise the button shape and icon that visitors click to
                    open the chat.
                  </div>
                </div>
              </div>
              <div style={{ marginTop: 16 }}>
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: "var(--text-body)",
                    marginBottom: 9,
                  }}
                >
                  Icon Shape
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: 10,
                    maxWidth: 380,
                    marginBottom: 18,
                  }}
                >
                  {(
                    [
                      { key: "round", label: "Deep", icon: "ti-message-circle" },
                      {
                        key: "square",
                        label: "Square",
                        icon: "ti-square-rounded",
                      },
                      { key: "wide", label: "Wide Oval", icon: "ti-message" },
                    ] as const
                  ).map((shape) => (
                    <button
                      key={shape.key}
                      type="button"
                      className={cn(
                        "biz-icon-opt biz-shape-opt",
                        launcherShape === shape.key && "active",
                      )}
                      style={{ padding: "14px 16px" }}
                      onClick={() => setLauncherShape(shape.key)}
                    >
                      <i
                        className={cn("ti", shape.icon)}
                        style={{
                          fontSize: 20,
                          display: "block",
                          margin: "0 auto 6px",
                        }}
                      />
                      <div style={{ fontSize: 11 }}>{shape.label}</div>
                    </button>
                  ))}
                </div>
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: "var(--text-body)",
                    marginBottom: 9,
                  }}
                >
                  Icon Image
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {WIDGET_ICON_PRESETS.map((icon) => (
                    <button
                      key={icon.key}
                      type="button"
                      className={cn(
                        "biz-icon-opt biz-iconimg-opt",
                        !launcherIconUrl && launcherIcon === icon.key && "active",
                      )}
                      style={{ padding: "12px 10px" }}
                      // Picking a preset drops the custom image — the widget
                      // renders one or the other, never both.
                      onClick={() => {
                        setLauncherIcon(icon.key);
                        setLauncherIconUrl(null);
                      }}
                    >
                      <i
                        className={cn("ti", icon.key)}
                        style={{
                          fontSize: 17,
                          display: "block",
                          margin: "0 auto 4px",
                        }}
                      />
                      <div style={{ fontSize: 10.5 }}>{icon.label}</div>
                    </button>
                  ))}
                  <label
                    className={cn(
                      "biz-icon-opt biz-iconimg-opt",
                      launcherIconUrl && "active",
                    )}
                    style={{
                      padding: "12px 10px",
                      borderStyle: launcherIconUrl ? "solid" : "dashed",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: "none" }}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file)
                          void uploadAppearanceImage(file, "launcherIcon");
                        event.target.value = "";
                      }}
                    />
                    {launcherIconUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={launcherIconUrl}
                        alt="Custom launcher icon"
                        style={{
                          width: 17,
                          height: 17,
                          objectFit: "contain",
                          display: "block",
                          margin: "0 auto 4px",
                        }}
                      />
                    ) : (
                      <i
                        className="ti ti-upload"
                        style={{
                          fontSize: 17,
                          display: "block",
                          margin: "0 auto 4px",
                        }}
                      />
                    )}
                    <div style={{ fontSize: 10.5 }}>
                      {isUploadingLauncherIcon ? "Uploading…" : "Custom"}
                    </div>
                  </label>
                </div>
                {launcherIconUrl ? (
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--text-muted)",
                      marginTop: 8,
                    }}
                  >
                    Using a custom launcher icon.{" "}
                    <button
                      type="button"
                      className="biz-sel-btn"
                      style={{ fontSize: 12 }}
                      onClick={() => setLauncherIconUrl(null)}
                    >
                      Use a preset instead
                    </button>
                  </div>
                ) : null}

                {/* Launcher colors — moved here from Branding & Colors so the
                    button's background and icon color live with the launcher.
                    Transparent lets a custom icon image show with no fill. */}
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: "var(--text-body)",
                    marginTop: 22,
                    marginBottom: 9,
                  }}
                >
                  Launcher Colors
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 14,
                    maxWidth: 440,
                  }}
                >
                  <ColorField
                    label="Background Color"
                    value={iconBgColor}
                    onChange={setIconBgColor}
                    optional
                    resetTo={DEFAULT_LAUNCHER_BG_COLOR}
                    fallbackSwatch={DEFAULT_LAUNCHER_BG_COLOR}
                    hint="Fill behind the launcher icon. Independent of the header color — leave it blank for ReplyCleverly blue, or press Reset to restore it."
                  />
                  <ColorField
                    label="Icon Color"
                    value={launcherIconColor}
                    onChange={setLauncherIconColor}
                    optional
                    resetTo="#ffffff"
                    fallbackSwatch="#ffffff"
                    hint="Color of the preset icon glyph. Defaults to white. Press Reset to restore it."
                  />
                </div>
              </div>
            </div>

            {/* CARD 9: Disclaimer — its own card: unlike the Powered By branding
                below it is NOT gated by the whitelabel add-on, so it doesn't
                belong inside the locked Powered By section. */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">9</div>
                <div>
                  <div className="biz-card-title">Disclaimer</div>
                  <div className="biz-card-sub">
                    Small print shown below the widget footer noting that
                    replies are AI-generated. Available on every plan.
                  </div>
                </div>
                <label
                  className="rc-toggle"
                  style={{ marginLeft: "auto", marginTop: 2 }}
                >
                  <input
                    type="checkbox"
                    checked={disclaimer.trim().length > 0}
                    onChange={(event) =>
                      setDisclaimer(event.target.checked ? STATIC_DISCLAIMER : "")
                    }
                  />
                  <span className="rc-toggle-slider" />
                </label>
              </div>
              <div
                className="form-group"
                style={{ maxWidth: 560, marginTop: 16 }}
              >
                <label className="form-label">
                  Disclaimer message{" "}
                  <span
                    style={{
                      fontSize: 11,
                      color: "var(--text-muted)",
                      fontWeight: 400,
                    }}
                  >
                    (read-only)
                  </span>
                </label>
                <textarea
                  className="form-input"
                  rows={2}
                  value={STATIC_DISCLAIMER}
                  readOnly
                  aria-readonly="true"
                  style={{
                    resize: "none",
                    minHeight: 60,
                    lineHeight: 1.6,
                    fontSize: 13,
                    color: "var(--text-muted)",
                    cursor: "not-allowed",
                  }}
                />
                <div className="help-text" style={{ marginTop: 4 }}>
                  Toggle this on to show the standard AI-accuracy disclaimer in
                  the widget. The wording is fixed and can&apos;t be edited.
                </div>
              </div>
            </div>

            {/* CARD 10: Powered By (White Label) */}
            <div className="biz-card">
              <div className="biz-card-heading">
                <div className="biz-card-num">10</div>
                <div>
                  <div className="biz-card-title">Powered By (White Label)</div>
                  <div className="biz-card-sub">
                    Customise or hide the &quot;Powered by&quot; branding shown in
                    the widget footer.{" "}
                    {brandingRemoved
                      ? "Toggle off to remove ReplyCleverly branding."
                      : "Add whitelabel to remove ReplyCleverly branding."}
                  </div>
                </div>
                <label
                  className="rc-toggle"
                  style={{
                    marginLeft: "auto",
                    marginTop: 2,
                    opacity: brandingRemoved ? 1 : 0.5,
                    cursor: brandingRemoved ? "pointer" : "not-allowed",
                  }}
                  title={
                    brandingRemoved
                      ? undefined
                      : "Add the $25/mo whitelabel add-on to remove branding."
                  }
                >
                  <input
                    type="checkbox"
                    checked={poweredByEnabled}
                    disabled={!brandingRemoved}
                    onChange={(event) =>
                      setPoweredByEnabled(event.target.checked)
                    }
                  />
                  <span className="rc-toggle-slider" />
                </label>
              </div>
              {!brandingRemoved ? (
                <div
                  className="mt-3 flex flex-col gap-2 rounded-[10px] px-[13px] py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  style={{
                    background: "var(--bg-input)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Lock
                      className="size-[14px] shrink-0"
                      style={{ color: "var(--text-muted)" }}
                      aria-hidden
                    />
                    <span className="text-[13px] text-[var(--text-muted)]">
                      {whitelabelPurchasable
                        ? 'Whitelabel is required to hide the "Powered by ReplyCleverly" branding for this business.'
                        : 'Whitelabel isn’t available on your current plan. Upgrade your plan to hide the "Powered by ReplyCleverly" branding.'}
                    </span>
                  </span>
                  {whitelabelPurchasable ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={whitelabelPending}
                      onClick={() => void startWhitelabelCheckout()}
                      className="shrink-0"
                    >
                      {whitelabelPending
                        ? "Starting checkout…"
                        : "Add whitelabel · $25/mo"}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <div
                style={{
                  maxWidth: 560,
                  marginTop: 18,
                  display: "flex",
                  flexDirection: "column",
                  gap: 14,
                }}
              >
                <div className="form-group">
                  <label className="form-label">Brand Name</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Your brand or company name"
                    value={poweredByName}
                    onChange={(event) => setPoweredByName(event.target.value)}
                    disabled={!brandingRemoved}
                    style={!brandingRemoved ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                  />
                  <div className="help-text" style={{ marginTop: 4 }}>
                    This name appears in the widget footer as &quot;Powered by
                    [Brand Name]&quot;.
                  </div>
                </div>
                <div>
                  <label
                    className="form-label"
                    style={{ display: "block", marginBottom: 8 }}
                  >
                    Brand Logo{" "}
                    <span
                      style={{
                        fontSize: 13,
                        color: "var(--text-muted)",
                        fontWeight: 400,
                      }}
                    >
                      (optional, shows alongside brand name)
                    </span>
                  </label>
                  <div
                    style={{ display: "flex", alignItems: "center", gap: 12 }}
                  >
                    <label
                      className="biz-upload-zone"
                      style={{
                        width: 100,
                        minHeight: 74,
                        flexShrink: 0,
                        cursor: brandingRemoved ? "pointer" : "not-allowed",
                        opacity: brandingRemoved ? 1 : 0.5,
                        display: "block",
                      }}
                      title={
                        brandingRemoved
                          ? undefined
                          : "Add the whitelabel add-on to customize branding."
                      }
                    >
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: "none" }}
                        disabled={!brandingRemoved}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file)
                            void uploadAppearanceImage(file, "poweredLogo");
                          event.target.value = "";
                        }}
                      />
                      {poweredByLogoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={poweredByLogoUrl}
                          alt="Brand logo"
                          style={{
                            width: 48,
                            height: 48,
                            objectFit: "contain",
                            borderRadius: 6,
                            margin: "0 auto 4px",
                          }}
                        />
                      ) : (
                        <i
                          className="ti ti-upload"
                          style={{ fontSize: 18, color: "var(--text-dim)" }}
                        />
                      )}
                      <div
                        style={{
                          fontSize: 10.5,
                          color: "var(--text-muted)",
                          marginTop: 4,
                        }}
                      >
                        {isUploadingPoweredLogo ? "Uploading…" : "Upload"}
                      </div>
                    </label>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text-muted)",
                        lineHeight: 1.6,
                      }}
                    >
                      Recommended: transparent PNG or SVG
                      <br />
                      at least 200×60px for best quality.
                    </div>
                  </div>
                  {poweredByLogoUrl ? (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 13, marginTop: 6 }}
                      disabled={!brandingRemoved}
                      onClick={() => setPoweredByLogoUrl(null)}
                    >
                      <i
                        className="ti ti-trash"
                        style={{ fontSize: 12, color: "var(--danger)" }}
                      />{" "}
                      Remove logo
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
            </fieldset>
          </>
  );
}

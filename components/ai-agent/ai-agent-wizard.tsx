"use client";

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Rocket,
  Save,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { AgentWidgetPreview } from "@/components/ai-agent/agent-widget-preview";
import { StepAgentSetup } from "@/components/ai-agent/steps/step-agent-setup";
import {
  StepAppearance,
  STATIC_DISCLAIMER,
} from "@/components/ai-agent/steps/step-appearance";
import { StepDataCollection } from "@/components/ai-agent/steps/step-data-collection";
import { StepDeployment } from "@/components/ai-agent/steps/step-deployment";
import { StepKnowledgeBase } from "@/components/ai-agent/steps/step-knowledge-base";
import { VoiceDialog } from "@/components/ai-agent/voice-dialog";
import { WizardSidebar } from "@/components/ai-agent/wizard-sidebar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createAiAgentWizardWidget,
  fetchAiAgentBootstrap,
  saveAiAgentWizardBehaviourConfig,
  saveAiAgentWizardCsatConfig,
  saveAiAgentWizardDataCollectionConfig,
  saveAiAgentWizardRuntimeConfig,
  saveAiAgentWizardSettings,
  saveAiAgentWizardWidgetActive,
  saveAiAgentWizardWidgetSettings,
  uploadAiAgentWizardBrandingLogo,
  uploadAiAgentWizardWidgetAvatar,
  uploadAiAgentWizardWidgetLauncherIcon,
} from "@/lib/ai-agent/actions";
import { MAX_ALLOWED_DOMAINS } from "@/lib/ai-agent/allowed-domains";
import {
  DEFAULT_LAUNCHER_BG_COLOR,
  WEBSITE_DEPLOYMENT_CHANNEL,
  WIZARD_STEPS,
  type DeploymentChannel,
} from "@/lib/ai-agent/constants";
import {
  GEMINI_VOICES,
  DEFAULT_GEMINI_VOICE_ID,
  findGeminiVoice,
} from "@/lib/ai-agent/voices";
import {
  OTHER_INDUSTRY_KEY,
  OTHER_INDUSTRY_MAX_LENGTH,
  type AgentType,
  type AiAgentConfigData,
  type AiAgentConfigError,
  type AiAgentIndustriesData,
  type AiAgentIndustriesError,
  type AiAgentSaveResult,
  type AiAgentTeamData,
  type AiAgentTeamError,
  type AiAgentWidgetConfig,
  type AiToneOption,
  type BusinessIndustry,
  type KnowledgeBaseTab,
  type VoiceOption,
} from "@/lib/ai-agent/types";
import {
  defaultAgentRuntimeConfig,
  type AgentBehaviourConfig,
  type AgentRuntimeConfig,
  type CsatRatingStyle,
  DEFAULT_FOLLOW_UP_END_AFTER_NUDGE_SECONDS,
  DEFAULT_FOLLOW_UP_NUDGE_AFTER_SECONDS,
  type DataCollectionConfig,
  type NoInformationBehaviour,
} from "@/lib/ai-setup/types";
import type {
  AiAgentPlanInfo,
  AiAgentPlanInfoError,
} from "@/lib/ai-agent/queries";
import type { TicketFallbackReadiness } from "@/lib/customer-service/types";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import { useHasPermission } from "@/contexts/permissions-context";
import {
  BASE_KNOWLEDGE_BASE,
  type KnowledgeBaseEntitlements,
} from "@/lib/plans/entitlements";

function isTeamError(
  data: AiAgentTeamData | AiAgentTeamError,
): data is AiAgentTeamError {
  return "message" in data && !("teamId" in data);
}

function isIndustriesError(
  data: AiAgentIndustriesData | AiAgentIndustriesError,
): data is AiAgentIndustriesError {
  return "message" in data && !("industries" in data);
}

function isConfigError(
  data: AiAgentConfigData | AiAgentConfigError,
): data is AiAgentConfigError {
  return "message" in data && !("widget" in data);
}

type AiAgentWizardProps = {
  teamId: string | null;
};

/**
 * Per-team key under which the wizard's completed-step ids are cached in
 * localStorage. Persisting them keeps the sidebar's green "done" markers visible
 * after a reload or after navigating away and back — otherwise they'd reset to
 * empty on every mount and the progress the owner already saved would disappear.
 */
function completedStepsStorageKey(teamId: string | null): string | null {
  return teamId ? `rc:ai-agent-wizard:completed-steps:${teamId}` : null;
}

function readCompletedSteps(teamId: string | null): number[] {
  const key = completedStepsStorageKey(teamId);
  if (!key || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is number =>
        typeof value === "number" && Number.isInteger(value),
    );
  } catch {
    return [];
  }
}

function writeCompletedSteps(teamId: string | null, steps: number[]): void {
  const key = completedStepsStorageKey(teamId);
  if (!key || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(steps));
  } catch {
    // Ignore storage failures (quota / private mode) — persistence is a
    // best-effort convenience, not required for the wizard to work.
  }
}

export function AiAgentWizard({ teamId }: AiAgentWizardProps) {
  const { isOrgLevel } = useSelectedTeam();
  // Business identity (name / industry / description) is editable only with the
  // Settings-menu permission; otherwise those fields render read-only. Owner and
  // admins always pass (useHasPermission short-circuits for them).
  const canEditBusiness = useHasPermission("settings.manage");

  // Starts true whenever there IS a team to load: the fetch is kicked off from
  // an effect, which runs after the first paint, so starting at false would
  // paint the empty defaults — Agent Type showing "Text Only" as selected —
  // before the skeletons ever appear.
  const [isLoadingTeam, setIsLoadingTeam] = useState(() => Boolean(teamId));
  const [teamError, setTeamError] = useState<AiAgentTeamError | null>(null);
  const [industries, setIndustries] = useState<
    { key: string; displayName: string }[]
  >([]);
  const [isLoadingIndustries, setIsLoadingIndustries] = useState(true);
  const [industriesError, setIndustriesError] = useState<string | null>(null);

  const [currentStep, setCurrentStep] = useState(1);
  const [completedSteps, setCompletedSteps] = useState<number[]>([]);

  // Unsaved-changes guard — block moving between wizard steps until the current
  // section's edits are saved. `savedSnapshot` is the serialized config as last
  // loaded or saved; the live config differing from it means the wizard is
  // dirty. `baselineNonce` is bumped to re-adopt the current config as clean
  // after a load or a successful save (see the effect below). `isDirtyRef`
  // lets the navigation guards read the latest dirty state without being
  // recreated every render.
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [baselineNonce, setBaselineNonce] = useState(0);
  const isDirtyRef = useRef(false);
  // The scrolling box outlives a step change (only its children are re-keyed),
  // and Next/Previous sit at its bottom, so without this the next step opens
  // scrolled down to wherever the last one was left.
  const contentScrollRef = useRef<HTMLDivElement | null>(null);

  // Drive the persistent Live Preview panel's visibility from a media query so
  // it reliably shows on desktop widths and hides on narrow screens, without
  // relying on CSS class specificity against the mockup's .biz-preview-panel.
  const [isWidePreview, setIsWidePreview] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const query = window.matchMedia("(min-width: 1280px)");
    const update = () => setIsWidePreview(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // White-label (Powered by) gating: the owner may turn off the ReplyCleverly
  // branding only when THIS business has an active whitelabel subscription
  // (teams.branding_removed). Resolved from the server. The paid-plan flag is
  // tracked but not currently read anywhere.
  const [, setIsPaidPlan] = useState(false);
  const [brandingRemoved, setBrandingRemoved] = useState(false);
  // When branding can't be removed, whether buying the $25/mo add-on would
  // unlock it (paid plan without it included). False means whitelabel simply
  // isn't offered, i.e. the org is on the free plan.
  const [whitelabelPurchasable, setWhitelabelPurchasable] = useState(false);
  const [whitelabelPending, setWhitelabelPending] = useState(false);

  // Knowledge-base tab gating: which KB tabs the resolved plan may use, plus the
  // resolved plan id. Default to the locked base set until plan info loads.
  const [planId, setPlanId] = useState<string>("free");
  const [kbEntitlements, setKbEntitlements] =
    useState<KnowledgeBaseEntitlements>(BASE_KNOWLEDGE_BASE);

  // AI Voice gating (features.aiVoice). Locked until plan info loads.
  const [aiVoiceAllowed, setAiVoiceAllowed] = useState<boolean>(false);

  const [agentType, setAgentType] = useState<AgentType>("text");
  const [businessName, setBusinessName] = useState("");
  const [industry, setIndustry] = useState<BusinessIndustry | null>(null);
  const [description, setDescription] = useState("");

  const [selectedVoice, setSelectedVoice] = useState<VoiceOption | null>(
    findGeminiVoice(DEFAULT_GEMINI_VOICE_ID) ?? GEMINI_VOICES[0] ?? null,
  );
  const [voiceDialogOpen, setVoiceDialogOpen] = useState(false);
  const [voiceSearch, setVoiceSearch] = useState("");
  // Inline preview state for the Selected Voice card's Play button.
  const [voicePreviewLoading, setVoicePreviewLoading] = useState(false);
  const [voicePreviewNote, setVoicePreviewNote] = useState<string | null>(null);

  const [autoDetectLanguage, setAutoDetectLanguage] = useState(true);
  const [allowInterruption, setAllowInterruption] = useState(true);
  const [askForFeedback, setAskForFeedback] = useState(false);

  // Advanced Voice Settings (mockup #bizAdvVoicePanel). Persisted to
  // AgentRuntimeConfig.voice.advanced.
  const [advVoiceOpen, setAdvVoiceOpen] = useState(true);
  const [voiceSpeed, setVoiceSpeed] = useState(1);
  const [voiceMinSilence, setVoiceMinSilence] = useState(0.5);
  const [voiceEndSilence, setVoiceEndSilence] = useState(60);
  const [voiceMaxDuration, setVoiceMaxDuration] = useState(10);
  const [voiceMinSpeech, setVoiceMinSpeech] = useState(0.35);
  const [voicePopupDelay, setVoicePopupDelay] = useState(0.1);

  const [tone, setTone] = useState("professional");
  // Owner-authored tone text used when the "Custom" chip is selected. It is the
  // source of the tonePrompt snapshot in that case (catalog lookup otherwise).
  const [customTone, setCustomTone] = useState("");
  const [toneNotes, setToneNotes] = useState("");
  // Tone-of-Voice catalog (system_ai_tones). Drives the chips + the read-only
  // prompt preview, and is the source for the tonePrompt snapshot saved into the
  // runtime config (which is what the answer engines actually read).
  const [tones, setTones] = useState<AiToneOption[]>([]);
  const [temperature, setTemperature] = useState(0.7);
  const [fallbackResponse, setFallbackResponse] = useState("");
  const [fallbackMode, setFallbackMode] =
    useState<NoInformationBehaviour>("escalate_to_human");
  // Whether "Create a ticket" would actually alert anyone. Null until the
  // config loads (or if it fails) — the hint then stays neutral rather than
  // accusing a business of a gap nobody has verified.
  const [ticketFallback, setTicketFallback] =
    useState<TicketFallbackReadiness | null>(null);

  const [welcomeMessage, setWelcomeMessage] = useState(
    "Hi! How can I help you today?",
  );

  const [isLoadingConfig, setIsLoadingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  // Widget appearance (AiAgentWidgetConfig)
  const [agentDisplayName, setAgentDisplayName] = useState("");
  const [widgetHeaderName, setWidgetHeaderName] = useState("");
  const [widgetTagline, setWidgetTagline] = useState("");
  const [widgetColor, setWidgetColor] = useState("#0242d8");
  const [bubblePosition, setBubblePosition] =
    useState<AiAgentWidgetConfig["bubblePosition"]>("right");
  const [replyTime, setReplyTime] =
    useState<AiAgentWidgetConfig["replyTime"]>("in_a_few_minutes");
  const [channelAvatarUrl, setChannelAvatarUrl] = useState<string | null>(null);
  // appearance.avatarIcon — a built-in icon used as the chat profile picture
  // when no avatar image is uploaded. "" = none (falls back to initials).
  const [avatarIcon, setAvatarIcon] = useState("");
  const [displayFilePicker, setDisplayFilePicker] = useState(true);
  const [displayEmojiPicker, setDisplayEmojiPicker] = useState(true);
  const [allowEndConversation, setAllowEndConversation] = useState(true);
  // appearance.messageFeedbackEnabled — like/dislike under the AI's replies in
  // the widget. Off unless the business turns it on (Data Collection step).
  const [messageFeedbackEnabled, setMessageFeedbackEnabled] = useState(false);

  // Additive Appearance fields (mockup #biz-appearance)
  const [chatScreenEnabled, setChatScreenEnabled] = useState(true);
  const [greetingMessage, setGreetingMessage] = useState(
    "Hi there! How can I help you today?",
  );
  const [starterQuestions, setStarterQuestions] = useState<string[]>([
    "What services do you offer?",
    "How can I contact support?",
    "Tell me about pricing",
  ]);
  const [welcomeBannerEnabled, setWelcomeBannerEnabled] = useState(true);
  const [welcomeTitle, setWelcomeTitle] = useState("Welcome!");
  const [welcomeSubtitle, setWelcomeSubtitle] = useState(
    "I'm here to help you via chat",
  );
  const [welcomeDelaySeconds, setWelcomeDelaySeconds] = useState(5);
  const [notificationSound, setNotificationSound] = useState(true);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [primaryColor, setPrimaryColor] = useState("#0242d8");
  const [iconBgColor, setIconBgColor] = useState(DEFAULT_LAUNCHER_BG_COLOR);
  const [launcherIconColor, setLauncherIconColor] = useState("");
  // appearance.headerTextColor — foreground of the widget header bar.
  // "" = the widget's default white.
  const [headerTextColor, setHeaderTextColor] = useState("");
  const [fontFamily, setFontFamily] = useState("Inter");
  // Chat pane background plus the one card colour behind every surface on it
  // (AI reply bubbles and the welcome banner). "" = follow the widget theme.
  const [chatBackgroundColor, setChatBackgroundColor] = useState("");
  const [cardColor, setCardColor] = useState("");
  const [cardTextColor, setCardTextColor] = useState("");
  const [theme, setTheme] = useState<"light" | "dark" | "auto">("auto");
  const [launcherShape, setLauncherShape] = useState<
    "round" | "square" | "wide"
  >("round");
  const [launcherIcon, setLauncherIcon] = useState("ti-robot");
  // Custom launcher icon image; when set it wins over the preset above.
  const [launcherIconUrl, setLauncherIconUrl] = useState<string | null>(null);
  const [poweredByEnabled, setPoweredByEnabled] = useState(true);
  const [poweredByName, setPoweredByName] = useState("ReplyCleverly");
  const [poweredByLogoUrl, setPoweredByLogoUrl] = useState<string | null>(null);
  // The disclaimer is now a toggle over a fixed message (see StepAppearance):
  // the value is either the standard text (shown) or "" (hidden).
  const [disclaimer, setDisclaimer] = useState(STATIC_DISCLAIMER);

  // Runtime config (AgentRuntimeConfig) — only the bits the wizard surfaces.
  const [aiAssist, setAiAssist] = useState("");
  const [runtimeConfig, setRuntimeConfig] = useState<AgentRuntimeConfig>(
    defaultAgentRuntimeConfig(),
  );

  // Knowledge base
  const [knowledgeBaseTab, setKnowledgeBaseTab] =
    useState<KnowledgeBaseTab>("ai-assist");

  // Data collection (DataCollectionConfig)
  const [dataCollectionEnabled, setDataCollectionEnabled] = useState(false);
  const [dataCollectionTiming, setDataCollectionTiming] =
    useState<DataCollectionConfig["timing"]>("before");
  const [requireName, setRequireName] = useState(true);
  const [requireEmail, setRequireEmail] = useState(true);
  const [requirePhone, setRequirePhone] = useState(false);
  const [collectName, setCollectName] = useState(true);
  const [collectEmail, setCollectEmail] = useState(true);
  const [collectPhone, setCollectPhone] = useState(true);
  // Company is an additive standard field — persisted as a reserved custom field.
  const [collectCompany, setCollectCompany] = useState(false);
  const [requireCompany, setRequireCompany] = useState(false);
  const [applyAcrossChannels, setApplyAcrossChannels] = useState(true);
  const [dataCollectionCustomFields, setDataCollectionCustomFields] = useState<
    DataCollectionConfig["customFields"]
  >([]);

  // Post-chat CSAT — the rating the AI asks for once a chat is resolved. Edited
  // in the Data Collection step; still stored in customer_service_config.csat.
  const [csatEnabled, setCsatEnabled] = useState(true);
  const [csatPromptMessage, setCsatPromptMessage] = useState("");
  const [csatRatingStyle, setCsatRatingStyle] =
    useState<CsatRatingStyle>("emoji");
  // After-chat follow-up — the nudge → end-session ladder the chat worker runs
  // on a quiet conversation. Same card, same column, saved in the same call.
  const [followUpEnabled, setFollowUpEnabled] = useState(true);
  const [followUpNudgeMessage, setFollowUpNudgeMessage] = useState("");
  const [followUpNudgeAfterSeconds, setFollowUpNudgeAfterSeconds] = useState(
    DEFAULT_FOLLOW_UP_NUDGE_AFTER_SECONDS,
  );
  const [followUpEndAfterNudgeSeconds, setFollowUpEndAfterNudgeSeconds] =
    useState(DEFAULT_FOLLOW_UP_END_AFTER_NUDGE_SECONDS);

  // Per-channel AI-on toggles surfaced in the Deployment step.
  const [deploymentChannels, setDeploymentChannels] = useState<
    Record<string, boolean>
  >({ website: true });
  // Per-channel "AI replies to comments" toggles (Instagram, Facebook, TikTok).
  const [commentAiChannels, setCommentAiChannels] = useState<
    Record<string, boolean>
  >({});

  // Data-driven chat channels for the Deployment step, from the shared
  // integrations catalog (integration_providers, category 'chat') + live
  // channel_connections status — identical to Settings → Integrations. The
  // Website card is prepended below; it is the widget embedded on this page.
  const [chatChannels, setChatChannels] = useState<DeploymentChannel[]>([]);
  const [isLoadingChannels, setIsLoadingChannels] = useState(true);

  // chatbot_scripts.widget_token for this team — the identifier the embed
  // snippet (Deployment step) passes to the widget as window.ReplyCleverly.token.
  const [widgetToken, setWidgetToken] = useState<string | null>(null);
  // chatbot_scripts.id for this team — used to build the widget test-page URL
  // (/dashboard/chat-widget/<team_id>/<widget_id>).
  const [widgetId, setWidgetId] = useState<string | null>(null);
  // chatbot_scripts.is_active — the tenant's web-widget enable switch
  // (Deployment step). Defaults to enabled.
  const [widgetActive, setWidgetActive] = useState(true);
  // chatbot_scripts.admin_blocked — platform-admin block; when true the tenant
  // can neither use the widget nor re-enable it.
  const [widgetAdminBlocked, setWidgetAdminBlocked] = useState(false);
  // Toggling the web-widget switch is saving (independent of the wizard Save).
  const [isTogglingWidget, setIsTogglingWidget] = useState(false);
  const [isCreatingWidget, setIsCreatingWidget] = useState(false);
  // chatbot_scripts.allowed_domains — the sites allowed to load this widget
  // (Deployment step). Empty = no restriction. Saved with the wizard's Save.
  const [allowedDomains, setAllowedDomains] = useState<string[]>([]);

  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingLauncherIcon, setIsUploadingLauncherIcon] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isUploadingPoweredLogo, setIsUploadingPoweredLogo] = useState(false);

  const showVoiceSettings = agentType === "voice" || agentType === "hybrid";

  // The wizard's opening reads arrive together from fetchAiAgentBootstrap (one
  // server round trip); each apply* below folds one section into state.
  const applyTeamData = useCallback((result: AiAgentTeamData | AiAgentTeamError) => {
    if (isTeamError(result)) {
      setTeamError(result);
      setIsLoadingTeam(false);
      return;
    }

    setBusinessName(result.name);
    setAgentType(result.agentType ?? "text");
    setDescription(result.description ?? "");
    setIndustry(result.businessIndustry ?? null);
    setFallbackResponse(result.fallbackResponse ?? "");
    setWelcomeMessage(
      `Hi! Welcome to ${result.name}. How can I help you today?`,
    );
    setIsLoadingTeam(false);
  }, []);

  const applyConfig = useCallback((result: AiAgentConfigData | AiAgentConfigError) => {
    if (isConfigError(result)) {
      setConfigError(result.message);
      setIsLoadingConfig(false);
      return;
    }

    const {
      widget,
      runtime,
      behaviour,
      dataCollection,
      csat,
      followUp,
      widgetToken,
      widgetId,
      widgetActive,
      widgetAdminBlocked,
      allowedDomains,
      ticketFallback: ticketFallbackReadiness,
    } = result;

    setTicketFallback(ticketFallbackReadiness);

    setWidgetToken(widgetToken);
    setWidgetId(widgetId);
    setWidgetActive(widgetActive);
    setWidgetAdminBlocked(widgetAdminBlocked);
    setAllowedDomains(allowedDomains);

    // Widget appearance
    setAgentDisplayName(widget.agentDisplayName);
    setWidgetHeaderName(widget.widgetHeaderName);
    setWidgetTagline(widget.widgetTagline);
    setWidgetColor(widget.widgetColor);
    setBubblePosition(widget.bubblePosition);
    setReplyTime(widget.replyTime);
    setChannelAvatarUrl(widget.avatarUrl);
    setDisplayFilePicker(widget.displayFilePicker);
    setDisplayEmojiPicker(widget.displayEmojiPicker);
    setAllowEndConversation(widget.allowEndConversation);
    setMessageFeedbackEnabled(widget.messageFeedbackEnabled);
    setAvatarIcon(widget.avatarIcon);
    if (widget.welcomeMessage) {
      setWelcomeMessage(widget.welcomeMessage);
    }

    // Additive Appearance fields
    setChatScreenEnabled(widget.chatScreenEnabled);
    setGreetingMessage(widget.greetingMessage);
    setStarterQuestions(widget.starterQuestions);
    setWelcomeBannerEnabled(widget.welcomeBannerEnabled);
    setWelcomeTitle(widget.welcomeTitle);
    setWelcomeSubtitle(widget.welcomeSubtitle);
    setWelcomeDelaySeconds(widget.welcomeDelaySeconds);
    setNotificationSound(widget.notificationSound);
    setLogoUrl(widget.logoUrl);
    setPrimaryColor(widget.primaryColor);
    setHeaderTextColor(widget.headerTextColor);
    setIconBgColor(widget.iconBgColor);
    setLauncherIconColor(widget.launcherIconColor);
    setFontFamily(widget.fontFamily);
    setChatBackgroundColor(widget.chatBackgroundColor);
    setCardColor(widget.cardColor);
    setCardTextColor(widget.cardTextColor);
    setTheme(widget.theme);
    setLauncherShape(widget.launcherShape);
    setLauncherIcon(widget.launcherIcon);
    setLauncherIconUrl(widget.launcherIconUrl);
    setPoweredByEnabled(widget.poweredByEnabled);
    setPoweredByName(widget.poweredByName);
    setPoweredByLogoUrl(widget.poweredByLogoUrl);
    // Coerce any saved disclaimer to the toggle model: a non-empty value means
    // "show the standard message", empty means "hidden". Legacy custom text is
    // normalised to the standard wording so the read-only field and the widget
    // never disagree.
    setDisclaimer(
      widget.disclaimer && widget.disclaimer.trim() ? STATIC_DISCLAIMER : "",
    );

    // Runtime
    setRuntimeConfig(runtime);
    setDeploymentChannels({
      website: true,
      ...(runtime.deploymentChannels ?? {}),
    });
    setCommentAiChannels({ ...(runtime.commentAiChannels ?? {}) });
    setAiAssist(runtime.aiAssist);

    // Behaviour config (Creativity + Tone of Voice + When No Information cards).
    setTemperature(behaviour.ai_temp);
    setTone(behaviour.tone_of_voice.mode);
    // For a custom tone the prompt snapshot IS the owner's text — restore it into
    // the editable field; presets read their prompt from the catalog.
    setCustomTone(
      behaviour.tone_of_voice.mode === "custom"
        ? behaviour.tone_of_voice.prompt
        : "",
    );
    setToneNotes(behaviour.tone_of_voice.additional_note);
    setFallbackMode(behaviour.behaviour_on_no_information);

    // Voice selection + behaviour toggles (additive; fall back to defaults).
    const restoredVoice =
      (runtime.voice?.voiceName
        ? findGeminiVoice(runtime.voice.voiceName)
        : null) ??
      findGeminiVoice(DEFAULT_GEMINI_VOICE_ID) ??
      GEMINI_VOICES[0] ??
      null;
    setSelectedVoice(restoredVoice);
    setAutoDetectLanguage(runtime.voice?.autoDetectLanguage ?? true);
    setAllowInterruption(runtime.voice?.allowInterruption ?? true);
    setAskForFeedback(runtime.voice?.askForFeedback ?? false);

    // Advanced voice settings (additive; fall back to defaults).
    const adv = runtime.voice?.advanced;
    setVoiceSpeed(adv?.speed ?? 1);
    setVoiceMinSilence(adv?.minSilenceSeconds ?? 0.5);
    setVoiceEndSilence(adv?.endSilenceSeconds ?? 60);
    setVoiceMaxDuration(adv?.maxDurationMinutes ?? 10);
    setVoiceMinSpeech(adv?.minSpeechSeconds ?? 0.35);
    setVoicePopupDelay(adv?.popupDelaySeconds ?? 0.1);

    // Data collection
    setDataCollectionEnabled(dataCollection.enabled);
    setDataCollectionTiming(dataCollection.timing);
    setCollectName(dataCollection.standardFields.fullName.enabled);
    setRequireName(dataCollection.standardFields.fullName.required);
    setCollectEmail(dataCollection.standardFields.email.enabled);
    setRequireEmail(dataCollection.standardFields.email.required);
    setCollectPhone(dataCollection.standardFields.mobile.enabled);
    setRequirePhone(dataCollection.standardFields.mobile.required);
    setApplyAcrossChannels(dataCollection.applyAcrossChannels);
    // "company" is a reserved additive standard field stored among custom fields.
    const companyField = dataCollection.customFields.find(
      (field) => field.key === "company",
    );
    setCollectCompany(Boolean(companyField));
    setRequireCompany(companyField?.required ?? false);
    setDataCollectionCustomFields(
      dataCollection.customFields.filter((field) => field.key !== "company"),
    );

    // Post-chat CSAT
    setCsatEnabled(csat.enabled);
    setCsatPromptMessage(csat.promptMessage);
    setCsatRatingStyle(csat.ratingStyle);

    // After-chat follow-up
    setFollowUpEnabled(followUp.enabled);
    setFollowUpNudgeMessage(followUp.nudgeMessage);
    setFollowUpNudgeAfterSeconds(followUp.nudgeAfterSeconds);
    setFollowUpEndAfterNudgeSeconds(followUp.endAfterNudgeSeconds);

    setIsLoadingConfig(false);
    // Freshly loaded config is the clean baseline.
    setBaselineNonce((nonce) => nonce + 1);
  }, []);

  const applyPlanInfo = useCallback((result: AiAgentPlanInfo | AiAgentPlanInfoError) => {
    const paid = "isPaidPlan" in result ? result.isPaidPlan : false;
    setIsPaidPlan(paid);
    setBrandingRemoved(
      "brandingRemoved" in result ? result.brandingRemoved : false,
    );
    setWhitelabelPurchasable(
      "whitelabelPurchasable" in result ? result.whitelabelPurchasable : false,
    );
    // Carry the resolved plan id + KB tab capabilities down to the KB tabs.
    if ("knowledgeBase" in result) {
      setPlanId(result.planId);
      setKbEntitlements(result.knowledgeBase);
      setAiVoiceAllowed(result.features.aiVoice);
    } else {
      setPlanId("free");
      setKbEntitlements(BASE_KNOWLEDGE_BASE);
      setAiVoiceAllowed(false);
    }
    // Without an active whitelabel subscription for this business, branding
    // cannot be removed — force the "Powered by" badge ON.
    const wl = "brandingRemoved" in result ? result.brandingRemoved : false;
    if (!wl) {
      setPoweredByEnabled(true);
    }
  }, []);

  // Starts the SkipCash hosted checkout for the $25/mo whitelabel add-on.
  const startWhitelabelCheckout = useCallback(async () => {
    if (!teamId || whitelabelPending) {
      return;
    }
    setWhitelabelPending(true);
    try {
      const res = await fetch("/api/billing/branding-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      toast.error(data.error ?? "Could not start checkout. Please try again.");
    } catch {
      toast.error("Could not start checkout. Please try again.");
    } finally {
      setWhitelabelPending(false);
    }
  }, [teamId, whitelabelPending]);

  const applyIndustries = useCallback((result: AiAgentIndustriesData | AiAgentIndustriesError) => {
    if (isIndustriesError(result)) {
      setIndustries([]);
      setIndustriesError(result.message);
    } else {
      setIndustries(result.industries);
    }

    setIsLoadingIndustries(false);
  }, []);

  // Website widget first (fixed leading card), then the DB-driven chat channels.
  const deploymentChannelList = useMemo<DeploymentChannel[]>(
    () => [WEBSITE_DEPLOYMENT_CHANNEL, ...chatChannels],
    [chatChannels],
  );

  // One round trip for everything the wizard opens with (re-run on team change:
  // the deployment channels follow the active team). Applying config BEFORE
  // plan info matters: the plan step can force "Powered by" ON for businesses
  // without white-label, and must not be overwritten by the saved value.
  useEffect(() => {
    let cancelled = false;
    setIsLoadingIndustries(true);
    setIndustriesError(null);
    setIsLoadingChannels(true);
    if (teamId) {
      setIsLoadingTeam(true);
      setTeamError(null);
      setIsLoadingConfig(true);
      setConfigError(null);
    } else {
      setTeamError(null);
      setIsLoadingTeam(false);
    }

    void (async () => {
      let data: Awaited<ReturnType<typeof fetchAiAgentBootstrap>>;
      try {
        data = await fetchAiAgentBootstrap(teamId);
      } catch (error) {
        console.error("[ai-agent] bootstrap failed", error);
        if (cancelled) return;
        const message = "Couldn't load your AI agent. Please refresh.";
        if (teamId) {
          setTeamError({ message });
          setConfigError(message);
        }
        setIndustriesError(message);
        setIsLoadingTeam(false);
        setIsLoadingConfig(false);
        setIsLoadingIndustries(false);
        setIsLoadingChannels(false);
        return;
      }
      if (cancelled) return;

      applyIndustries(data.industries);
      if ("tones" in data.tones) setTones(data.tones.tones);
      setChatChannels(data.channels ?? []);
      setIsLoadingChannels(false);
      if (data.team) applyTeamData(data.team);
      if (data.config) applyConfig(data.config);
      if (data.plan) applyPlanInfo(data.plan);
    })();

    return () => {
      cancelled = true;
    };
  }, [teamId, applyIndustries, applyTeamData, applyConfig, applyPlanInfo]);

  function markStepCompleted(step: number) {
    setCompletedSteps((current) => {
      if (current.includes(step)) return current;
      const next = [...current, step];
      // Persist so the green marker survives a reload / re-mount.
      writeCompletedSteps(teamId, next);
      return next;
    });
  }

  // Restore any previously-saved completed steps for this team on mount / team
  // switch, so the sidebar keeps its green markers instead of starting blank.
  useEffect(() => {
    setCompletedSteps(readCompletedSteps(teamId));
  }, [teamId]);

  useEffect(() => {
    contentScrollRef.current?.scrollTo({ top: 0 });
  }, [currentStep]);

  /** Shared message for the save-before-you-move guard. */
  const UNSAVED_CHANGES_MESSAGE =
    "Please save your changes before moving to the next section.";

  function goToStep(step: number) {
    if (step < 1 || step > WIZARD_STEPS.length) return;
    // Advancing to a later step requires the current edits to be saved first;
    // going back is always allowed. Applies to every navigation path into a
    // later step (the Next button, the step dots, and the mobile dropdown).
    if (step > currentStep && isDirtyRef.current) {
      toast.error(UNSAVED_CHANGES_MESSAGE);
      return;
    }
    setCurrentStep(step);
  }

  function handleNext() {
    if (isDirtyRef.current) {
      toast.error(UNSAVED_CHANGES_MESSAGE);
      return;
    }
    markStepCompleted(currentStep);
    goToStep(Math.min(currentStep + 1, WIZARD_STEPS.length));
  }

  function handlePrevious() {
    goToStep(Math.max(currentStep - 1, 1));
  }

  /** Build the runtime config payload from the current wizard state. */
  const buildRuntimeConfig = useCallback((): AgentRuntimeConfig => {
    return {
      ...runtimeConfig,
      // The persona name (agentDisplayName) is persisted into the widget
      // appearance blob (buildWidgetPayload), not the runtime config.
      aiAssist,
      channels: {
        ...runtimeConfig.channels,
        voice: showVoiceSettings,
      },
      voice: {
        ...runtimeConfig.voice,
        enabled: showVoiceSettings,
        voiceName: selectedVoice?.id ?? "Kore",
        autoDetectLanguage,
        allowInterruption,
        askForFeedback,
        advanced: {
          speed: voiceSpeed,
          minSilenceSeconds: voiceMinSilence,
          endSilenceSeconds: voiceEndSilence,
          maxDurationMinutes: voiceMaxDuration,
          minSpeechSeconds: voiceMinSpeech,
          popupDelaySeconds: voicePopupDelay,
        },
      },
      deploymentChannels,
      commentAiChannels,
    };
  }, [
    runtimeConfig,
    aiAssist,
    selectedVoice,
    autoDetectLanguage,
    allowInterruption,
    askForFeedback,
    voiceSpeed,
    voiceMinSilence,
    voiceEndSilence,
    voiceMaxDuration,
    voiceMinSpeech,
    voicePopupDelay,
    showVoiceSettings,
    deploymentChannels,
    commentAiChannels,
  ]);

  /** Build the behaviour config payload (Creativity + Tone + When-No-Info). */
  const buildBehaviourConfig = useCallback((): AgentBehaviourConfig => {
    // Snapshot the selected tone's prompt so the answer engines can read it
    // without querying system_ai_tones. For a custom tone the owner's own text is
    // the snapshot (capped in the UI, sanitized at injection); presets resolve
    // their prompt from the catalog.
    const isCustomTone = tone === "custom";
    const prompt = isCustomTone
      ? customTone.trim()
      : tones.find((option) => option.value === tone)?.aiPrompt ?? "";
    return {
      ai_temp: temperature,
      tone_of_voice: {
        mode: tone || "professional",
        prompt,
        // "Additional tone notes" is hidden for a custom tone (its whole
        // description lives in the prompt), so don't persist stale notes for it.
        additional_note: isCustomTone ? "" : toneNotes,
      },
      behaviour_on_no_information: fallbackMode,
    };
  }, [temperature, tone, tones, customTone, toneNotes, fallbackMode]);

  /** Build the full widget appearance payload (incl. additive fields). */
  const buildWidgetPayload = useCallback(
    () => ({
      agentDisplayName,
      // The "Widget header name" field was removed — the widget/preview now use
      // the Agent Display Name everywhere. Persist it as the header name too so
      // existing readers (and the public config endpoint) stay backward-compatible.
      widgetHeaderName: agentDisplayName || widgetHeaderName,
      widgetTagline,
      widgetColor,
      bubblePosition,
      replyTime,
      avatarUrl: channelAvatarUrl,
      avatarIcon,
      displayFilePicker,
      displayEmojiPicker,
      allowEndConversation,
      messageFeedbackEnabled,
      welcomeMessage,
      chatScreenEnabled,
      greetingMessage,
      starterQuestions,
      welcomeBannerEnabled,
      welcomeTitle,
      welcomeSubtitle,
      welcomeDelaySeconds,
      notificationSound,
      logoUrl,
      primaryColor,
      headerTextColor,
      iconBgColor,
      launcherIconColor,
      fontFamily,
      chatBackgroundColor,
      cardColor,
      cardTextColor,
      theme,
      launcherShape,
      launcherIcon,
      launcherIconUrl,
      poweredByEnabled,
      poweredByName,
      poweredByLogoUrl,
      disclaimer,
      // Deployment → Allowed Domains. Normalized + capped server-side.
      allowedDomains,
    }),
    [
      agentDisplayName,
      widgetHeaderName,
      widgetTagline,
      widgetColor,
      bubblePosition,
      replyTime,
      channelAvatarUrl,
      avatarIcon,
      displayFilePicker,
      displayEmojiPicker,
      allowEndConversation,
      messageFeedbackEnabled,
      welcomeMessage,
      chatScreenEnabled,
      greetingMessage,
      starterQuestions,
      welcomeBannerEnabled,
      welcomeTitle,
      welcomeSubtitle,
      welcomeDelaySeconds,
      notificationSound,
      logoUrl,
      primaryColor,
      headerTextColor,
      iconBgColor,
      launcherIconColor,
      fontFamily,
      chatBackgroundColor,
      cardColor,
      cardTextColor,
      theme,
      launcherShape,
      launcherIcon,
      launcherIconUrl,
      poweredByEnabled,
      poweredByName,
      poweredByLogoUrl,
      disclaimer,
      allowedDomains,
    ],
  );

  /** Build the data collection config payload from the current wizard state. */
  const buildDataCollectionConfig = useCallback((): DataCollectionConfig => {
    const customFields = dataCollectionCustomFields
      .filter((field) => field.key !== "company")
      .map((field) => ({
        ...field,
        key:
          field.key ||
          field.label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, ""),
      }));
    if (collectCompany) {
      customFields.push({
        key: "company",
        label: "Company",
        aiPrompt: "Ask the customer for their company name.",
        type: "text",
        required: requireCompany,
      });
    }
    return {
      enabled: dataCollectionEnabled,
      timing: dataCollectionTiming,
      standardFields: {
        fullName: { enabled: collectName, required: requireName },
        email: { enabled: collectEmail, required: requireEmail },
        mobile: { enabled: collectPhone, required: requirePhone },
      },
      customFields,
      applyAcrossChannels,
    };
  }, [
    dataCollectionEnabled,
    dataCollectionTiming,
    collectName,
    requireName,
    collectEmail,
    requireEmail,
    collectPhone,
    requirePhone,
    collectCompany,
    requireCompany,
    dataCollectionCustomFields,
    applyAcrossChannels,
  ]);

  // Serialize everything Save persists so we can tell a clean config from a
  // dirty one. The build callbacks are memoized on their own inputs, so this
  // only recomputes when a persisted field actually changes.
  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        ai: { fallbackResponse, businessName, description, industry, agentType },
        widget: buildWidgetPayload(),
        runtime: buildRuntimeConfig(),
        behaviour: buildBehaviourConfig(),
        dataCollection: buildDataCollectionConfig(),
        csat: {
          enabled: csatEnabled,
          promptMessage: csatPromptMessage,
          ratingStyle: csatRatingStyle,
        },
        followUp: {
          enabled: followUpEnabled,
          nudgeMessage: followUpNudgeMessage,
          nudgeAfterSeconds: followUpNudgeAfterSeconds,
          endAfterNudgeSeconds: followUpEndAfterNudgeSeconds,
        },
      }),
    [
      fallbackResponse,
      businessName,
      description,
      industry,
      agentType,
      buildWidgetPayload,
      buildRuntimeConfig,
      buildBehaviourConfig,
      buildDataCollectionConfig,
      csatEnabled,
      csatPromptMessage,
      csatRatingStyle,
      followUpEnabled,
      followUpNudgeMessage,
      followUpNudgeAfterSeconds,
      followUpEndAfterNudgeSeconds,
    ],
  );

  // Null baseline (before the first load) counts as clean so nothing blocks
  // during the initial fetch.
  const isDirty = savedSnapshot !== null && currentSnapshot !== savedSnapshot;

  // Adopt the current config as the clean baseline after each load / successful
  // save. Keyed on the nonce (not the snapshot) so ordinary edits don't reset
  // the baseline — only an explicit load/save bump does.
  useEffect(() => {
    if (baselineNonce > 0) setSavedSnapshot(currentSnapshot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baselineNonce]);

  // Mirror dirty state into a ref so goToStep/handleNext (declared above) always
  // read the latest value.
  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  async function uploadAppearanceImage(
    file: File,
    target: "launcherIcon" | "avatar" | "poweredLogo",
  ) {
    if (!teamId) {
      return;
    }
    const payload = new FormData();
    if (target === "poweredLogo") {
      payload.set("logo", file);
      setIsUploadingPoweredLogo(true);
      const result = await uploadAiAgentWizardBrandingLogo(teamId, payload);
      setIsUploadingPoweredLogo(false);
      if ("error" in result && result.error) {
        toast.error(result.error);
        return;
      }
      setPoweredByLogoUrl(result.logoUrl ?? null);
      toast.success(result.success ?? "Logo uploaded.");
      return;
    }
    // The launcher icon has its OWN storage key and appearance field — sharing
    // the avatar's would make each upload overwrite the other's image.
    if (target === "launcherIcon") {
      payload.set("icon", file);
      setIsUploadingLauncherIcon(true);
      const result = await uploadAiAgentWizardWidgetLauncherIcon(
        teamId,
        payload,
      );
      setIsUploadingLauncherIcon(false);
      if ("error" in result && result.error) {
        toast.error(result.error);
        return;
      }
      setLauncherIconUrl(result.launcherIconUrl ?? null);
      toast.success(result.success ?? "Launcher icon uploaded.");
      return;
    }
    payload.set("avatar", file);
    setIsUploadingAvatar(true);
    const result = await uploadAiAgentWizardWidgetAvatar(teamId, payload);
    setIsUploadingAvatar(false);
    if ("error" in result && result.error) {
      toast.error(result.error);
      return;
    }
    setChannelAvatarUrl(result.avatarUrl ?? null);
    toast.success(result.success ?? "Image uploaded.");
  }

  function toggleDeploymentChannel(id: string, enabled: boolean) {
    setDeploymentChannels((current) => ({ ...current, [id]: enabled }));
  }

  function toggleCommentAi(id: string, enabled: boolean) {
    setCommentAiChannels((current) => ({ ...current, [id]: enabled }));
  }

  /* ── Deployment → Allowed Domains (saved with the wizard's Save) ── */

  function addAllowedDomain() {
    setAllowedDomains((current) =>
      current.length >= MAX_ALLOWED_DOMAINS ? current : [...current, ""],
    );
  }

  function updateAllowedDomain(index: number, value: string) {
    setAllowedDomains((current) =>
      current.map((entry, i) => (i === index ? value : entry)),
    );
  }

  function removeAllowedDomain(index: number) {
    setAllowedDomains((current) => current.filter((_, i) => i !== index));
  }

  // The web widget's own config (Appearance) is read-only when the widget is
  // disabled by the tenant or blocked by an admin. Global sections (AI Agent,
  // Knowledge Base, Data Collection) stay editable — they apply to every
  // channel, not just the web widget.
  const appearanceLocked = !widgetActive || widgetAdminBlocked;

  /** Create the web widget for a team that has none; persists immediately. */
  async function createWidget() {
    if (!teamId || isCreatingWidget) return;
    setIsCreatingWidget(true);
    const result = await createAiAgentWizardWidget(teamId);
    setIsCreatingWidget(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    setWidgetToken(result.widgetToken);
    setWidgetId(result.widgetId);
    toast.success("Web widget created.");
  }

  /** Enable/disable the web widget; persists immediately (own action). */
  async function toggleWidgetActive(active: boolean) {
    if (!teamId || widgetAdminBlocked || isTogglingWidget) return;
    setIsTogglingWidget(true);
    const previous = widgetActive;
    setWidgetActive(active); // optimistic
    const result = await saveAiAgentWizardWidgetActive(teamId, active);
    setIsTogglingWidget(false);
    if ("error" in result) {
      setWidgetActive(previous); // revert on failure
      toast.error(result.error);
      return;
    }
    toast.success(result.success);
  }

  async function handleSave() {
    if (!teamId) {
      return;
    }

    // "Others" industry requires a description (mirrored server-side). Block the
    // save early with a clear message rather than surfacing a raw Zod error.
    if (industry?.key === OTHER_INDUSTRY_KEY) {
      const customLabel = industry.customLabel?.trim() ?? "";
      if (!customLabel) {
        toast.error("Please describe your industry for the “Others” option.");
        setCurrentStep(1);
        return;
      }
      if (customLabel.length > OTHER_INDUSTRY_MAX_LENGTH) {
        toast.error(
          `Your industry description must be ${OTHER_INDUSTRY_MAX_LENGTH} characters or fewer.`,
        );
        setCurrentStep(1);
        return;
      }
    }

    setIsSaving(true);

    const nextRuntime = buildRuntimeConfig();

    const [
      aiResult,
      widgetResult,
      runtimeResult,
      behaviourResult,
      dataCollectionResult,
      csatResult,
    ] = await Promise.all([
      saveAiAgentWizardSettings(teamId, {
        // The fallback message is persisted as-is (kept even when the mode isn't
        // "custom", so toggling back restores it). It is the mode that decides
        // behaviour: both prompt engines use this message ONLY in custom mode, so
        // a value left over from a previous Custom selection is inert elsewhere.
        fallbackResponse,
        businessName,
        description,
        industry,
        agentType,
      }),
      // Appearance is widget-specific: skip it entirely when the widget is
      // disabled/admin-blocked so global sections still save (and we never
      // write appearance for a locked widget). The server also guards this.
      appearanceLocked
        ? Promise.resolve<AiAgentSaveResult>({
            success: "Appearance unchanged (widget disabled).",
          })
        : saveAiAgentWizardWidgetSettings(teamId, buildWidgetPayload()),
      saveAiAgentWizardRuntimeConfig(teamId, nextRuntime),
      saveAiAgentWizardBehaviourConfig(teamId, buildBehaviourConfig()),
      saveAiAgentWizardDataCollectionConfig(
        teamId,
        buildDataCollectionConfig(),
      ),
      saveAiAgentWizardCsatConfig(teamId, {
        enabled: csatEnabled,
        promptMessage: csatPromptMessage,
        ratingStyle: csatRatingStyle,
        followUp: {
          enabled: followUpEnabled,
          nudgeMessage: followUpNudgeMessage,
          nudgeAfterSeconds: followUpNudgeAfterSeconds,
          endAfterNudgeSeconds: followUpEndAfterNudgeSeconds,
        },
      }),
    ]);

    setIsSaving(false);

    setRuntimeConfig(nextRuntime);

    const groups = [
      aiResult,
      widgetResult,
      runtimeResult,
      behaviourResult,
      dataCollectionResult,
      csatResult,
    ];
    const totalGroups = groups.length;

    const errors = groups
      .map((result) => ("error" in result ? result.error : null))
      .filter((message): message is string => Boolean(message));

    const savedCount = totalGroups - errors.length;

    if (savedCount === 0) {
      toast.error(errors[0] ?? "Unable to save settings.");
      return;
    }

    if (errors.length > 0) {
      toast.error(
        `${savedCount} of ${totalGroups} setting groups saved. ${errors[0] ?? "Some settings could not be saved."}`,
      );
      return;
    }

    // A full, successful save is the new clean baseline — clears the
    // save-before-you-move guard.
    setBaselineNonce((nonce) => nonce + 1);
    // Saving a section marks it complete, so its sidebar step turns green even
    // before the owner clicks Next (matches "green shows when the user saves").
    markStepCompleted(currentStep);
    toast.success("AI Agent settings saved successfully.");
  }

  function selectVoice(voice: VoiceOption) {
    setSelectedVoice(voice);
    setVoiceDialogOpen(false);
  }

  /** Play a short Gemini TTS sample of the currently selected voice. */
  async function previewSelectedVoice() {
    if (!selectedVoice) return;
    setVoicePreviewNote(null);
    setVoicePreviewLoading(true);
    try {
      const res = await fetch("/api/ai/voice-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceName: selectedVoice.id }),
      });
      const data = (await res.json()) as {
        audioDataUrl?: string;
        error?: string;
      };
      if (data.audioDataUrl) {
        const audio = new Audio(data.audioDataUrl);
        await audio.play();
      } else {
        setVoicePreviewNote(data.error ?? "Voice preview is unavailable.");
      }
    } catch {
      setVoicePreviewNote("Voice preview is unavailable.");
    } finally {
      setVoicePreviewLoading(false);
    }
  }

  function renderStepContent() {
    switch (currentStep) {
      case 1:
        return (
          <StepAgentSetup
            agentType={agentType}
            setAgentType={setAgentType}
            businessName={businessName}
            setBusinessName={setBusinessName}
            isLoadingTeam={isLoadingTeam}
            canEditBusiness={canEditBusiness}
            industry={industry}
            setIndustry={setIndustry}
            industries={industries}
            isLoadingIndustries={isLoadingIndustries}
            industriesError={industriesError}
            description={description}
            setDescription={setDescription}
            showVoiceSettings={showVoiceSettings}
            aiVoiceAllowed={aiVoiceAllowed}
            selectedVoice={selectedVoice}
            voicePreviewLoading={voicePreviewLoading}
            voicePreviewNote={voicePreviewNote}
            previewSelectedVoice={previewSelectedVoice}
            setVoiceDialogOpen={setVoiceDialogOpen}
            autoDetectLanguage={autoDetectLanguage}
            setAutoDetectLanguage={setAutoDetectLanguage}
            allowInterruption={allowInterruption}
            setAllowInterruption={setAllowInterruption}
            advVoiceOpen={advVoiceOpen}
            setAdvVoiceOpen={setAdvVoiceOpen}
            voiceSpeed={voiceSpeed}
            setVoiceSpeed={setVoiceSpeed}
            voiceMinSilence={voiceMinSilence}
            setVoiceMinSilence={setVoiceMinSilence}
            voiceEndSilence={voiceEndSilence}
            setVoiceEndSilence={setVoiceEndSilence}
            voiceMaxDuration={voiceMaxDuration}
            setVoiceMaxDuration={setVoiceMaxDuration}
            voiceMinSpeech={voiceMinSpeech}
            setVoiceMinSpeech={setVoiceMinSpeech}
            voicePopupDelay={voicePopupDelay}
            setVoicePopupDelay={setVoicePopupDelay}
            temperature={temperature}
            setTemperature={setTemperature}
            tone={tone}
            setTone={setTone}
            tones={tones}
            customTone={customTone}
            setCustomTone={setCustomTone}
            fallbackMode={fallbackMode}
            setFallbackMode={setFallbackMode}
            fallbackResponse={fallbackResponse}
            setFallbackResponse={setFallbackResponse}
            ticketFallback={ticketFallback}
          />
        );

      case 2:
        return (
          <StepAppearance
            configError={configError}
            locked={appearanceLocked}
            adminBlocked={widgetAdminBlocked}
            agentDisplayName={agentDisplayName}
            setAgentDisplayName={setAgentDisplayName}
            chatScreenEnabled={chatScreenEnabled}
            setChatScreenEnabled={setChatScreenEnabled}
            greetingMessage={greetingMessage}
            setGreetingMessage={setGreetingMessage}
            starterQuestions={starterQuestions}
            setStarterQuestions={setStarterQuestions}
            welcomeBannerEnabled={welcomeBannerEnabled}
            setWelcomeBannerEnabled={setWelcomeBannerEnabled}
            welcomeTitle={welcomeTitle}
            setWelcomeTitle={setWelcomeTitle}
            welcomeSubtitle={welcomeSubtitle}
            setWelcomeSubtitle={setWelcomeSubtitle}
            welcomeDelaySeconds={welcomeDelaySeconds}
            setWelcomeDelaySeconds={setWelcomeDelaySeconds}
            notificationSound={notificationSound}
            setNotificationSound={setNotificationSound}
            channelAvatarUrl={channelAvatarUrl}
            setChannelAvatarUrl={setChannelAvatarUrl}
            avatarIcon={avatarIcon}
            setAvatarIcon={setAvatarIcon}
            isUploadingAvatar={isUploadingAvatar}
            isUploadingLauncherIcon={isUploadingLauncherIcon}
            isUploadingPoweredLogo={isUploadingPoweredLogo}
            uploadAppearanceImage={uploadAppearanceImage}
            primaryColor={primaryColor}
            setPrimaryColor={setPrimaryColor}
            headerTextColor={headerTextColor}
            setHeaderTextColor={setHeaderTextColor}
            iconBgColor={iconBgColor}
            setIconBgColor={setIconBgColor}
            launcherIconColor={launcherIconColor}
            setLauncherIconColor={setLauncherIconColor}
            fontFamily={fontFamily}
            setFontFamily={setFontFamily}
            chatBackgroundColor={chatBackgroundColor}
            setChatBackgroundColor={setChatBackgroundColor}
            cardColor={cardColor}
            setCardColor={setCardColor}
            cardTextColor={cardTextColor}
            setCardTextColor={setCardTextColor}
            theme={theme}
            setTheme={setTheme}
            bubblePosition={bubblePosition}
            setBubblePosition={setBubblePosition}
            launcherShape={launcherShape}
            setLauncherShape={setLauncherShape}
            launcherIcon={launcherIcon}
            setLauncherIcon={setLauncherIcon}
            launcherIconUrl={launcherIconUrl}
            setLauncherIconUrl={setLauncherIconUrl}
            brandingRemoved={brandingRemoved}
            whitelabelPurchasable={whitelabelPurchasable}
            whitelabelPending={whitelabelPending}
            startWhitelabelCheckout={startWhitelabelCheckout}
            poweredByEnabled={poweredByEnabled}
            setPoweredByEnabled={setPoweredByEnabled}
            poweredByName={poweredByName}
            setPoweredByName={setPoweredByName}
            poweredByLogoUrl={poweredByLogoUrl}
            setPoweredByLogoUrl={setPoweredByLogoUrl}
            disclaimer={disclaimer}
            setDisclaimer={setDisclaimer}
          />
        );

      case 3:
        return (
          <StepDataCollection
            configError={configError}
            dataCollectionEnabled={dataCollectionEnabled}
            setDataCollectionEnabled={setDataCollectionEnabled}
            collectName={collectName}
            setCollectName={setCollectName}
            requireName={requireName}
            setRequireName={setRequireName}
            collectEmail={collectEmail}
            setCollectEmail={setCollectEmail}
            requireEmail={requireEmail}
            setRequireEmail={setRequireEmail}
            collectPhone={collectPhone}
            setCollectPhone={setCollectPhone}
            requirePhone={requirePhone}
            setRequirePhone={setRequirePhone}
            collectCompany={collectCompany}
            setCollectCompany={setCollectCompany}
            requireCompany={requireCompany}
            setRequireCompany={setRequireCompany}
            dataCollectionCustomFields={dataCollectionCustomFields}
            setDataCollectionCustomFields={setDataCollectionCustomFields}
            csatEnabled={csatEnabled}
            setCsatEnabled={setCsatEnabled}
            csatPromptMessage={csatPromptMessage}
            setCsatPromptMessage={setCsatPromptMessage}
            csatRatingStyle={csatRatingStyle}
            setCsatRatingStyle={setCsatRatingStyle}
            followUpEnabled={followUpEnabled}
            setFollowUpEnabled={setFollowUpEnabled}
            followUpNudgeMessage={followUpNudgeMessage}
            setFollowUpNudgeMessage={setFollowUpNudgeMessage}
            followUpNudgeAfterSeconds={followUpNudgeAfterSeconds}
            setFollowUpNudgeAfterSeconds={setFollowUpNudgeAfterSeconds}
            followUpEndAfterNudgeSeconds={followUpEndAfterNudgeSeconds}
            setFollowUpEndAfterNudgeSeconds={setFollowUpEndAfterNudgeSeconds}
            messageFeedbackEnabled={messageFeedbackEnabled}
            setMessageFeedbackEnabled={setMessageFeedbackEnabled}
          />
        );

      case 4:
        return (
          <StepKnowledgeBase
            teamId={teamId!}
            planId={planId}
            kbEntitlements={kbEntitlements}
            knowledgeBaseTab={knowledgeBaseTab}
            setKnowledgeBaseTab={setKnowledgeBaseTab}
          />
        );

      case 5:
        return (
          <StepDeployment
            isLoading={isLoadingConfig || isLoadingChannels}
            widgetToken={widgetToken}
            teamId={teamId}
            widgetId={widgetId}
            channels={deploymentChannelList}
            deploymentChannels={deploymentChannels}
            toggleDeploymentChannel={toggleDeploymentChannel}
            commentAiChannels={commentAiChannels}
            toggleCommentAi={toggleCommentAi}
            widgetActive={widgetActive}
            widgetAdminBlocked={widgetAdminBlocked}
            isTogglingWidget={isTogglingWidget}
            onToggleWidgetActive={toggleWidgetActive}
            isCreatingWidget={isCreatingWidget}
            onCreateWidget={createWidget}
            allowedDomains={allowedDomains}
            allowedDomainsLocked={appearanceLocked}
            onAddAllowedDomain={addAllowedDomain}
            onChangeAllowedDomain={updateAllowedDomain}
            onRemoveAllowedDomain={removeAllowedDomain}
          />
        );

      default:
        return null;
    }
  }

  if (!teamId) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-dashed border-border bg-surface-hover/40 px-6 py-14 text-center">
        <Building2 className="size-10 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium text-foreground">No team selected</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          {isOrgLevel
            ? "Select a business from the header to configure your AI agent."
            : "Your team context could not be resolved."}
        </p>
      </div>
    );
  }

  if (teamError) {
    return (
      <Alert
        variant={teamError.denied ? "default" : "destructive"}
        className="rounded-[20px]"
      >
        <AlertCircle aria-hidden />
        <AlertTitle>
          {teamError.denied ? "Access denied" : "Unable to load team data"}
        </AlertTitle>
        <AlertDescription>{teamError.message}</AlertDescription>
      </Alert>
    );
  }

  const currentLabel =
    WIZARD_STEPS.find((step) => step.id === currentStep)?.label ?? "AI Agent";

  // The persistent Live Preview panel appears ONLY on the Appearance (2) and
  // Knowledge Base (4) steps — and only at desktop widths.
  // It is hidden on the AI Agent (1), Data Collection (3), and Deployment (5)
  // steps.
  const PREVIEW_STEPS = [2, 4];
  const showLivePreview = isWidePreview && PREVIEW_STEPS.includes(currentStep);
  const isFirstStep = currentStep === 1;
  const isLastStep = currentStep === WIZARD_STEPS.length;
  const previousLabel = WIZARD_STEPS.find(
    (step) => step.id === currentStep - 1,
  )?.label;
  const nextLabel = WIZARD_STEPS.find(
    (step) => step.id === currentStep + 1,
  )?.label;

  // Persistent Live Preview panel rendered at the wizard shell level (right of
  // biz-main). It shows on the Appearance and Knowledge Base steps
  // and is an INTERACTIVE test chat — the owner can type and get real AI replies
  // via /api/ai/test-chat. On the Appearance step it reflects the chosen widget
  // theme (light/dark/auto); on the other steps it is forced light for
  // dashboard readability.
  const previewReflectsTheme = currentStep === 2;
  const livePreviewPanel = (
    <div
      className="biz-preview-panel"
      style={{
        display: "flex",
        width: 400,
        flexShrink: 0,
        alignSelf: "stretch",
      }}
    >
      <div className="biz-preview-topbar">
        <span className="biz-preview-lbl">
          <i
            className="ti ti-eye"
            style={{ fontSize: 12, marginRight: 4, verticalAlign: -1 }}
            aria-hidden
          />
          Live Preview
        </span>
      </div>
      <div className="biz-preview-scroll">
        <div
          style={{
            fontSize: 11,
            color: "var(--text-muted)",
            textAlign: "center",
            marginBottom: 4,
            letterSpacing: "0.03em",
          }}
        >
          Widget Preview · Type to test your AI live
        </div>
        <AgentWidgetPreview
          mode="interactive"
          // On the Appearance step the preview is for reviewing how the widget
          // LOOKS, so the message box is disabled. On the Knowledge Base step
          // (currentStep 4) it stays enabled so the owner can test the AI live.
          inputDisabled={currentStep === 2}
          headerName={agentDisplayName || widgetHeaderName}
          avatarUrl={channelAvatarUrl}
          avatarIcon={avatarIcon}
          theme={theme}
          forceLight={!previewReflectsTheme}
          welcomeBannerEnabled={welcomeBannerEnabled}
          welcomeTitle={welcomeTitle}
          welcomeSubtitle={welcomeSubtitle}
          greeting={greetingMessage}
          starterQuestions={chatScreenEnabled ? starterQuestions : []}
          accentColor={primaryColor}
          headerTextColor={headerTextColor}
          iconBgColor={iconBgColor}
          launcherIconColor={launcherIconColor}
          chatBackgroundColor={chatBackgroundColor}
          cardColor={cardColor}
          cardTextColor={cardTextColor}
          fontFamily={fontFamily}
          launcherShape={launcherShape}
          launcherIcon={launcherIcon}
          launcherIconUrl={launcherIconUrl}
          bubblePosition={bubblePosition}
          voiceName={selectedVoice?.id}
          // Header call button — the same two facts the live widget's
          // `voice_enabled` is computed from: the Agent Type includes voice and
          // the plan entitles it.
          voiceEnabled={showVoiceSettings && aiVoiceAllowed}
          // Voice Only leaves the transcript read-only, exactly as the live
          // widget does — the same rule the worker applies in text_enabled.
          textEnabled={!(agentType === "voice" && aiVoiceAllowed)}
          disclaimer={disclaimer}
          poweredByEnabled={poweredByEnabled}
          poweredByName={poweredByName}
          poweredByLogoUrl={poweredByLogoUrl}
          leadCapture={
            // Only simulate the pre-chat lead form on the Appearance step (2),
            // where the owner is reviewing how the widget LOOKS. On the
            // Knowledge Base step the owner is testing the AI, so
            // the form must not block the chat input.
            currentStep === 2
              ? {
                  enabled: dataCollectionEnabled,
                  timing: dataCollectionTiming,
                  fields: {
                    fullName: { enabled: collectName, required: requireName },
                    email: { enabled: collectEmail, required: requireEmail },
                    phone: { enabled: collectPhone, required: requirePhone },
                  },
                }
              : undefined
          }
        />
      </div>
    </div>
  );

  return (
    <>
      <div className="flex h-full w-full overflow-hidden">
        <div className="flex h-full min-w-0 flex-1 overflow-hidden">
          <div className="biz-wizard">
            {/* Left: step sidebar (desktop) */}
            <aside className="hidden md:flex">
              <WizardSidebar
                currentStep={currentStep}
                completedSteps={completedSteps}
                agentName={businessName}
                onStepSelect={goToStep}
              />
            </aside>

            {/* Center: main content */}
            <div className="biz-main">
              <div className="biz-topbar">
                {/* Mobile step picker */}
                <div className="md:hidden">
                  <Select
                    value={String(currentStep)}
                    onValueChange={(value) => goToStep(Number(value))}
                  >
                    <SelectTrigger className="dashboard-input h-9 w-[200px]">
                      <SelectValue placeholder="Select step" />
                    </SelectTrigger>
                    <SelectContent>
                      {WIZARD_STEPS.map((step) => (
                        <SelectItem key={step.id} value={String(step.id)}>
                          Step {step.id}: {step.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="biz-breadcrumb hidden md:block">
                  AI Agent{" "}
                  <span style={{ color: "var(--text-dim)", margin: "0 4px" }}>
                    ›
                  </span>{" "}
                  <b>{currentLabel}</b>
                </div>
                <div className="biz-step-indicator">
                  ● Step {currentStep} of {WIZARD_STEPS.length}
                </div>
              </div>

              <div className="biz-content-scroll" ref={contentScrollRef}>
                <Fragment key={currentStep}>{renderStepContent()}</Fragment>

                <div className="biz-step-nav">
                  {isFirstStep ? (
                    <div />
                  ) : (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={handlePrevious}
                      disabled={isSaving}
                    >
                      <ArrowLeft className="size-3.5" aria-hidden />
                      {previousLabel}
                    </button>
                  )}

                  <div className="biz-nav-dots">
                    {WIZARD_STEPS.map((step) => (
                      <span
                        key={step.id}
                        className={
                          step.id === currentStep
                            ? "biz-dot-nav active"
                            : "biz-dot-nav"
                        }
                      />
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleSave()}
                      disabled={!teamId || isLoadingTeam || isSaving}
                    >
                      <Save className="size-3.5" aria-hidden />
                      {isSaving ? "Saving…" : "Save"}
                    </button>
                    {isLastStep ? (
                      <button
                        type="button"
                        className="btn-accent"
                        onClick={() => void handleSave()}
                        disabled={!teamId || isLoadingTeam || isSaving}
                      >
                        <Rocket className="size-3.5" aria-hidden /> Activate
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-accent"
                        onClick={handleNext}
                        disabled={isSaving}
                      >
                        {nextLabel}
                        <ArrowRight className="size-3.5" aria-hidden />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Right: persistent Live Preview panel — visible on every step
                (desktop widths only, hidden on narrow screens). */}
            {showLivePreview ? livePreviewPanel : null}
          </div>
        </div>
      </div>

      <VoiceDialog
        open={voiceDialogOpen}
        onOpenChange={setVoiceDialogOpen}
        selectedVoiceId={selectedVoice?.id ?? null}
        voiceSearch={voiceSearch}
        onVoiceSearchChange={setVoiceSearch}
        onSelectVoice={selectVoice}
      />
    </>
  );
}

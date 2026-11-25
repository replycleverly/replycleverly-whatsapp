"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { DEFAULT_LAUNCHER_BG_COLOR } from "@/lib/ai-agent/constants";
import type { LiveVoiceSettings } from "@/lib/ai-agent/live-voice-settings";
import { cn } from "@/lib/utils";

/* ── TRUE real-time audio-to-audio (Gemini Live) — shared client engine ─────
 * The dashboard preview starts the SAME Live audio-to-audio call the embeddable
 * widget uses: one tap turns the mic ON and keeps it on, the caller talks, and
 * the assistant replies out loud in real time until the call is ended. The
 * browser never holds the API key — it fetches a short-lived ephemeral token
 * from /api/ai/live-token (authed dashboard path, no websiteToken) and opens the
 * BidiGenerateContent websocket with it.
 */

type LiveTokenResponse = {
  token?: string;
  model?: string;
  voiceName?: string;
  systemInstruction?: string;
  greeting?: string;
  /** Advanced Voice Settings, resolved server-side (same shape the widget gets). */
  voiceSettings?: LiveVoiceSettings;
  error?: string;
};

type WebkitAudioWindow = typeof window & {
  webkitAudioContext?: typeof AudioContext;
};

/** Holds every disposable resource for one live call so cleanup is one call. */
type LiveSession = {
  ws: WebSocket | null;
  micStream: MediaStream | null;
  inCtx: AudioContext | null;
  outCtx: AudioContext | null;
  /** Playback bus + analyser — lets the in-call meter read the real output level. */
  outGain: GainNode | null;
  outAnalyser: AnalyserNode | null;
  outSamples: Float32Array<ArrayBuffer> | null;
  processor: ScriptProcessorNode | null;
  source: MediaStreamAudioSourceNode | null;
  playHead: number;
  queued: AudioBufferSourceNode[];
  /** Throttle stamp for VOICE_LEVEL frames. */
  lastLevelPost: number;
  /** Call watchdogs (Advanced Voice Settings); 0 disables the limit. */
  startedAt: number;
  lastActivityAt: number;
  endSilenceMs: number;
  maxDurationMs: number;
  watchdog: ReturnType<typeof setInterval> | null;
  ended: boolean;
};

/**
 * Meter level (0..1, see frameLevel) at or above which the call counts as
 * active for the "End Call on Silence" watchdog, and how often the watchdogs
 * re-check the clock. Mirrors widget/src/script.js.
 */
const VOICE_ACTIVITY_LEVEL = 0.12;
const VOICE_WATCHDOG_INTERVAL_MS = 1000;

/** RMS of a Float32 frame, curved so ordinary speech fills the meter. */
function frameLevel(samples: Float32Array): number {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i] ?? 0;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / samples.length);
  return Math.max(0, Math.min(1, Math.pow(rms * 4.5, 0.6)));
}

/** Current loudness of the assistant's playback, or 0 when it is silent. */
function readOutputLevel(session: LiveSession | null): number {
  const analyser = session?.outAnalyser;
  if (!analyser || !session?.outSamples) return 0;
  try {
    analyser.getFloatTimeDomainData(session.outSamples);
  } catch {
    return 0;
  }
  return frameLevel(session.outSamples);
}

/** Minimum gap between VOICE_LEVEL frames; the frame eases between them. */
const VOICE_LEVEL_INTERVAL_MS = 60;

function encodeBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function decodeBase64(str: string): Uint8Array {
  const bin = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Downsample Float32 mono → little-endian PCM16 at the target rate. */
function downsampleToPCM16(
  input: Float32Array,
  inRate: number,
  outRate: number,
): Int16Array | null {
  if (!input || input.length === 0) return null;
  const ratio = inRate / outRate;
  const outLen = Math.floor(input.length / ratio);
  const out = new Int16Array(outLen);
  let pos = 0;
  for (let idx = 0; idx < outLen; idx += 1) {
    const nextPos = Math.floor((idx + 1) * ratio);
    let sum = 0;
    let count = 0;
    for (let i = pos; i < nextPos && i < input.length; i += 1) {
      sum += input[i] ?? 0;
      count += 1;
    }
    const sample = count > 0 ? sum / count : input[pos] ?? 0;
    const s = Math.max(-1, Math.min(1, sample));
    out[idx] = s < 0 ? s * 0x8000 : s * 0x7fff;
    pos = nextPos;
  }
  return out;
}

/**
 * Appearance-driven props for the chat-widget preview. These mirror the
 * Appearance step state held in the wizard (and the saved AiAgentWidgetConfig).
 */
export type AgentWidgetPreviewProps = {
  /**
   * "preview" — read-only mirror of the live Appearance state. Input disabled,
   *   starter chips inert, no network calls.
   * "interactive" — owner can chat. Sending a message (or clicking a starter
   *   chip) POSTs to /api/ai/test-chat and appends the reply.
   */
  mode: "preview" | "interactive";

  /**
   * When true, the widget's message box (and its send/attach/mic buttons) are
   * disabled — used on the Appearance step, where the preview is only for
   * reviewing the look, not for chatting.
   */
  inputDisabled?: boolean;

  /** Header / agent name shown in the widget header bar. */
  headerName: string;
  /** Optional logo or avatar image; falls back to the robot icon. */
  avatarUrl?: string | null;
  /**
   * Built-in avatar icon key (same presets as `launcherIcon`), used when no
   * avatar image is set. "" = none.
   */
  avatarIcon?: string;
  /** Widget header foreground. "" = the widget's default white. */
  headerTextColor?: string;

  /**
   * Widget theme. "light" renders the light-preview variant; "dark" renders the
   * dark variant; "auto" follows the viewer's OS preference. The wizard's
   * persistent Live Preview can force a fixed render via `forceLight`.
   */
  theme: "light" | "dark" | "auto";
  /**
   * When true, always render the light variant regardless of `theme`. Used by
   * the wizard's persistent preview panel so it stays readable on the dashboard.
   */
  forceLight?: boolean;

  /** Welcome banner toggle + copy. */
  welcomeBannerEnabled: boolean;
  welcomeTitle: string;
  welcomeSubtitle: string;

  /** Greeting bubble text (mockup #bwGreeting). */
  greeting: string;

  /** Starter-question chips (mockup .biz-pw-q). */
  starterQuestions: string[];

  /** Accent color drives --accent for the whole widget. */
  accentColor: string;
  /** Launcher button background color. "transparent" drops the fill. */
  iconBgColor?: string;
  /** Launcher icon (foreground) color. "" renders the default white. */
  launcherIconColor?: string;
  /** Background of the chat pane behind the messages. "" = theme default. */
  chatBackgroundColor?: string;
  /**
   * Background of the cards on that pane — AI → customer message bubbles and
   * the welcome banner. "" = theme default.
   */
  cardColor?: string;
  /** Text color inside those cards. "" = theme default. */
  cardTextColor?: string;
  /** Font family applied across the widget. */
  fontFamily?: string;
  /** Launcher button shape. */
  launcherShape?: "round" | "square" | "wide";
  /** Launcher button icon (Tabler icon class, e.g. "ti-robot"). */
  launcherIcon?: string;
  /** Custom launcher icon image; when set it replaces the preset glyph. */
  launcherIconUrl?: string | null;
  /** Launcher / position alignment. "left", "center", or "right". */
  bubblePosition?: "left" | "right" | "center";
  /** Optional small-print disclaimer under the footer. */
  disclaimer?: string;

  /** "Powered by" footer line. */
  poweredByEnabled: boolean;
  poweredByName: string;
  /** Optional "Powered by" logo shown beside the brand name. */
  poweredByLogoUrl?: string | null;

  /**
   * Lead capture ("Customer Data Collection") config. When enabled with
   * timing "before", the widget shows a pre-chat Contact Information form
   * before the conversation, asking for the enabled fields (required fields
   * marked with *). Mirrors the AI Agent Data Collection step.
   */
  leadCapture?: {
    enabled: boolean;
    timing: "before" | "after" | "smart";
    fields: {
      fullName: { enabled: boolean; required: boolean };
      email: { enabled: boolean; required: boolean };
      phone: { enabled: boolean; required: boolean };
    };
  };

  /**
   * Chosen prebuilt voice id (e.g. "Kore"). When set and
   * mode === "interactive", the header voice button speaks AI replies via
   * /api/ai/voice-preview. Inert otherwise.
   */
  voiceName?: string;

  /**
   * Whether the widget's header call button is available — the plan includes
   * AI Voice AND the Agent Type is Voice Only / Text + Voice. Mirrors the
   * live widget's `voice_enabled` config, which the worker computes from the
   * same two facts. Off hides the button entirely.
   */
  voiceEnabled?: boolean;

  /**
   * Whether the visitor may type. False only for a Voice Only agent, which
   * leaves the transcript read-only behind a "replies by voice" notice —
   * mirroring the live widget's `text_enabled`.
   */
  textEnabled?: boolean;
};

type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

type TestChatResponse = {
  reply?: string | null;
  outOfCredits?: boolean;
  escalated?: string | null;
  error?: string;
};

/**
 * Live, mockup-faithful reproduction of the website chat widget (.biz-pw).
 * Rendered as the wizard's persistent right-side Live Preview (mode="interactive")
 * on the Appearance, Knowledge Base, and Deployment steps. Classes/structure
 * match the dashboard mockup.
 */
export function AgentWidgetPreview({
  mode,
  inputDisabled = false,
  headerName,
  avatarUrl,
  avatarIcon,
  headerTextColor,
  theme,
  forceLight = false,
  welcomeBannerEnabled,
  welcomeTitle,
  welcomeSubtitle,
  greeting,
  starterQuestions,
  accentColor,
  iconBgColor,
  launcherIconColor,
  chatBackgroundColor,
  cardColor,
  cardTextColor,
  fontFamily,
  launcherShape = "round",
  launcherIcon = "ti-message-circle",
  launcherIconUrl,
  bubblePosition = "right",
  disclaimer,
  poweredByEnabled,
  poweredByName,
  poweredByLogoUrl,
  leadCapture,
  voiceName,
  voiceEnabled = false,
  textEnabled = true,
}: AgentWidgetPreviewProps) {
  const interactive = mode === "interactive";

  // Header voice button → TRUE real-time audio-to-audio call. One tap turns the
  // mic ON and keeps it on; the owner talks and hears the assistant reply live,
  // until they tap again (or it's cleaned up). Decorative in non-interactive mode.
  const [callActive, setCallActive] = useState(false); // a live call is running
  const [callConnecting, setCallConnecting] = useState(false); // token/setup phase
  const [callSpeaking, setCallSpeaking] = useState(false); // assistant speaking
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const sessionRef = useRef<LiveSession | null>(null);
  // Spoken opening line for the current call — the assistant says this FIRST,
  // before the caller speaks (set from the live-token response).
  const greetingForCallRef = useRef<string>("");
  // voiceName flows into the token request indirectly (server resolves it), but
  // we keep the prop referenced so eslint/exhaustive-deps stays satisfied.
  void voiceName;
  // Lead-capture form is now owned by the embedded widget (frame.html); the
  // prop is retained for API stability but no longer rendered React-side.
  void leadCapture;

  // Resolve the rendered light/dark variant. `forceLight` (the wizard's
  // persistent panel) always wins; otherwise "auto" follows the OS preference.
  const [prefersDark, setPrefersDark] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setPrefersDark(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const isLight = forceLight
    ? true
    : theme === "light"
      ? true
      : theme === "dark"
        ? false
        : !prefersDark;

  const displayName = headerName.trim() || "AI Assistant";
  const chips = starterQuestions.filter((question) => question.trim().length > 0);

  // ── Embedded widget host ──────────────────────────────────────────────────
  // The preview renders the REAL widget UI (public/widget/frame.html) in an
  // iframe and drives it exactly like the production loader (script.js) does,
  // but in a stateless "test mode": feed it appearance config, let the frame
  // draw the user's own bubble, POST each message to the shared /api/ai/test-
  // chat engine, and inject the reply via NEW_MESSAGE. No socket, no
  // persistence, no escalation — one renderer shared with production.
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);
  const historyRef = useRef<ChatTurn[]>([]);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);

  const resolvedTheme: "light" | "dark" | "auto" = forceLight ? "light" : theme;

  // Build the frame URL once on mount (needs window.origin → client only). Live
  // appearance edits flow through postMessage, never a src change (which would
  // reload the iframe and drop the conversation).
  useEffect(() => {
    const params = new URLSearchParams({
      origin: window.location.origin,
      screen: "chat",
      bot_name: displayName,
      greeting: greeting ?? "",
      color: accentColor,
      theme: resolvedTheme,
    });
    setFrameSrc(`/widget/frame.html?${params.toString()}`);
    // Build-once: later edits are pushed via postMessage, not the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const postToFrame = useCallback((type: string, payload?: unknown) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type, payload }, window.location.origin);
  }, []);

  // Push the current appearance into the frame — mirrors script.js's
  // WIDGET_READY config burst. Re-run whenever a control edits so the preview
  // reflects it live.
  const postConfig = useCallback(() => {
    postToFrame("APPEARANCE_CONFIG", {
      agentDisplayName: displayName,
      headerName: displayName,
      theme: resolvedTheme,
      primaryColor: accentColor,
      headerTextColor: headerTextColor ?? "",
      iconBgColor: iconBgColor ?? "",
      launcherIconColor: launcherIconColor ?? "",
      fontFamily: fontFamily ?? "",
      chatBackgroundColor: chatBackgroundColor ?? "",
      cardColor: cardColor ?? "",
      cardTextColor: cardTextColor ?? "",
      greetingMessage: greeting ?? "",
      starterQuestions: chips,
      welcomeBannerEnabled,
      welcomeTitle,
      welcomeSubtitle,
      notificationSound: false,
      logoUrl: avatarUrl ?? "",
      avatarUrl: avatarUrl ?? "",
      avatarIcon: avatarIcon ?? "",
      poweredByEnabled,
      poweredByName,
      poweredByLogoUrl: poweredByLogoUrl ?? "",
      disclaimer: disclaimer ?? "",
    });
    postToFrame("BOT_AVATAR_CONFIG", { url: avatarUrl ?? "" });
    // `url` is the link the footer badge points at — NOT the logo (the frame
    // reads the logo from APPEARANCE_CONFIG.poweredByLogoUrl). The preview badge
    // isn't clickable, so send no link.
    postToFrame("POWERED_BY_CONFIG", {
      title: poweredByName?.trim() || "ReplyCleverly",
      url: "",
    });
    // Lock or unlock the message box (Appearance step disables it).
    postToFrame("INPUT_STATE", { disabled: inputDisabled });
    // Header call button — only for a voice-capable agent on a plan that
    // includes it, same gate the live widget applies.
    postToFrame("VOICE_CONFIG", {
      enabled: voiceEnabled && interactive,
      textEnabled,
    });
  }, [
    postToFrame,
    inputDisabled,
    voiceEnabled,
    textEnabled,
    interactive,
    displayName,
    resolvedTheme,
    accentColor,
    iconBgColor,
    launcherIconColor,
    fontFamily,
    chatBackgroundColor,
    cardColor,
    cardTextColor,
    greeting,
    chips,
    welcomeBannerEnabled,
    welcomeTitle,
    welcomeSubtitle,
    avatarUrl,
    avatarIcon,
    headerTextColor,
    poweredByEnabled,
    poweredByName,
    poweredByLogoUrl,
    disclaimer,
  ]);

  // Send one user message to the shared engine and inject the reply. The frame
  // already drew the user's own bubble, so we only append the bot reply.
  const askWorker = useCallback(
    async (content: string) => {
      const text = content.trim();
      if (!interactive || !text) return;
      const history = historyRef.current.map((t) => ({
        role: t.role,
        content: t.content,
      }));
      postToFrame("TYPING", { is_typing: true, sender_type: "bot" });
      let reply = "Sorry, I couldn't generate a response right now.";
      try {
        const response = await fetch("/api/ai/test-chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: text, history }),
        });
        const data = (await response.json()) as TestChatResponse;
        reply = data.reply ?? data.error ?? reply;
      } catch {
        reply = "Sorry, I couldn't reach the AI service. Please try again.";
      }
      historyRef.current = [
        ...historyRef.current,
        { role: "user", content: text },
        { role: "assistant", content: reply },
      ];
      postToFrame("TYPING", { is_typing: false, sender_type: "bot" });
      postToFrame("NEW_MESSAGE", {
        sender_type: "bot",
        content: reply,
        timestamp: new Date().toISOString(),
      });
    },
    [interactive, postToFrame],
  );

  // ── TRUE real-time audio-to-audio (Gemini Live) — call control ────────────
  // Tear down every disposable resource for the current call. The mic is NEVER
  // left running after this returns.
  const teardownSession = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    s.ended = true;
    if (s.watchdog) {
      clearInterval(s.watchdog);
      s.watchdog = null;
    }
    // Stop & flush scheduled playback.
    for (const src of s.queued) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        /* ignore */
      }
    }
    s.queued = [];
    if (s.processor) {
      try {
        s.processor.disconnect();
        s.processor.onaudioprocess = null;
      } catch {
        /* ignore */
      }
    }
    if (s.source) {
      try {
        s.source.disconnect();
      } catch {
        /* ignore */
      }
    }
    if (s.micStream) {
      try {
        s.micStream.getTracks().forEach((t) => t.stop());
      } catch {
        /* ignore */
      }
    }
    if (s.inCtx) {
      try {
        void s.inCtx.close();
      } catch {
        /* ignore */
      }
    }
    if (s.outCtx) {
      try {
        void s.outCtx.close();
      } catch {
        /* ignore */
      }
    }
    if (s.ws) {
      try {
        s.ws.onopen = s.ws.onmessage = s.ws.onerror = s.ws.onclose = null;
        s.ws.close();
      } catch {
        /* ignore */
      }
    }
    sessionRef.current = null;
  }, []);

  const endCall = useCallback(
    (message?: string) => {
      teardownSession();
      setCallActive(false);
      setCallConnecting(false);
      setCallSpeaking(false);
      if (message) setVoiceError(message);
    },
    [teardownSession],
  );

  /**
   * Hang up on the owner's terms: "End Call on Silence" and "Max Call
   * Duration". Both are client-side (the Live API has no equivalent) and both
   * are disabled by a 0. Cleared by teardownSession. Mirrors
   * startVoiceWatchdogs in widget/src/script.js.
   */
  const startWatchdogs = useCallback(() => {
    const s = sessionRef.current;
    if (!s || s.watchdog) return;
    if (s.endSilenceMs <= 0 && s.maxDurationMs <= 0) return;
    s.watchdog = setInterval(() => {
      const live = sessionRef.current;
      if (!live || live.ended) return;
      const now = Date.now();
      if (live.maxDurationMs > 0 && now - live.startedAt >= live.maxDurationMs) {
        endCall("Call ended.");
        return;
      }
      if (live.endSilenceMs > 0 && now - live.lastActivityAt >= live.endSilenceMs) {
        endCall("Call ended after a long silence.");
      }
    }, VOICE_WATCHDOG_INTERVAL_MS);
  }, [endCall]);

  // Flush any in-flight playback (barge-in) without ending the call.
  const flushPlayback = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    for (const src of s.queued) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        /* ignore */
      }
    }
    s.queued = [];
    if (s.outCtx) s.playHead = s.outCtx.currentTime;
    setCallSpeaking(false);
  }, []);

  // Schedule one inbound 24 kHz PCM16 chunk for gapless playback.
  const enqueueAudio = useCallback((b64: string, mimeType: string) => {
    const s = sessionRef.current;
    if (!s || s.ended) return;
    const AC =
      window.AudioContext || (window as WebkitAudioWindow).webkitAudioContext;
    if (!AC) return;
    if (!s.outCtx) {
      s.outCtx = new AC();
      s.playHead = s.outCtx.currentTime;
      // Playback runs through a gain node that also feeds an analyser, so the
      // in-call meter can read the assistant's real output level.
      s.outGain = s.outCtx.createGain();
      s.outAnalyser = s.outCtx.createAnalyser();
      s.outAnalyser.fftSize = 512;
      s.outSamples = new Float32Array(s.outAnalyser.fftSize);
      s.outGain.connect(s.outAnalyser);
      s.outGain.connect(s.outCtx.destination);
    }
    let rate = 24000;
    const rm = /rate=(\d+)/.exec(mimeType || "");
    if (rm && rm[1]) rate = parseInt(rm[1], 10) || 24000;

    let bytes: Uint8Array;
    try {
      bytes = decodeBase64(b64);
    } catch {
      return;
    }
    const sampleCount = bytes.length >> 1;
    if (sampleCount === 0) return;
    const view = new DataView(bytes.buffer);
    const floats = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      const int16 = view.getInt16(i * 2, true);
      floats[i] = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff;
    }
    const buffer = s.outCtx.createBuffer(1, sampleCount, rate);
    buffer.getChannelData(0).set(floats);
    const src = s.outCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(s.outGain ?? s.outCtx.destination);

    const now = s.outCtx.currentTime;
    if (s.playHead < now) s.playHead = now;
    setCallSpeaking(true);
    src.start(s.playHead);
    s.playHead += buffer.duration;
    s.queued.push(src);
    src.onended = () => {
      const idx = s.queued.indexOf(src);
      if (idx !== -1) s.queued.splice(idx, 1);
      if (!s.ended && s.queued.length === 0) setCallSpeaking(false);
    };
  }, []);

  // Begin capturing the mic and streaming 16 kHz PCM16 frames continuously.
  const startMicStreaming = useCallback(() => {
    const s = sessionRef.current;
    if (!s || s.ended || s.micStream) return;
    const AC =
      window.AudioContext || (window as WebkitAudioWindow).webkitAudioContext;
    if (!AC) {
      endCall("Voice isn't supported in this browser.");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        const cur = sessionRef.current;
        if (!cur || cur.ended) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        cur.micStream = stream;
        cur.inCtx = new AC();
        cur.source = cur.inCtx.createMediaStreamSource(stream);
        const inRate = cur.inCtx.sampleRate;
        // ScriptProcessor is deprecated but universally supported — no worklet
        // module to host, keeping this dependency-free.
        const processor = cur.inCtx.createScriptProcessor(4096, 1, 1);
        cur.processor = processor;
        processor.onaudioprocess = (e) => {
          const live = sessionRef.current;
          if (!live || live.ended) return;
          const input = e.inputBuffer.getChannelData(0);

          // Feed the in-call meter first, so it reports the microphone even if
          // the socket blips. While the assistant talks, its playback level
          // takes over — one meter narrates both sides of the call.
          const now = Date.now();
          const level = Math.max(frameLevel(input), readOutputLevel(live));
          // Feed the silence watchdog on every frame (the meter itself is
          // throttled): either side speaking counts as activity, so the call is
          // never cut off mid-answer.
          if (level >= VOICE_ACTIVITY_LEVEL) live.lastActivityAt = now;
          if (now - live.lastLevelPost >= VOICE_LEVEL_INTERVAL_MS) {
            live.lastLevelPost = now;
            postToFrame("VOICE_LEVEL", { level });
          }

          if (!live.ws || live.ws.readyState !== 1) return;
          const pcm16 = downsampleToPCM16(input, inRate, 16000);
          if (!pcm16 || pcm16.byteLength === 0) return;
          const b64 = encodeBase64(new Uint8Array(pcm16.buffer));
          // TODO(live-test): confirm realtimeInput.audio (vs mediaChunks) is the
          // accepted field name for streaming PCM in the current schema.
          try {
            live.ws.send(
              JSON.stringify({
                realtimeInput: {
                  audio: { data: b64, mimeType: "audio/pcm;rate=16000" },
                },
              }),
            );
          } catch {
            /* transient send error; next frame retries */
          }
        };
        cur.source.connect(processor);
        processor.connect(cur.inCtx.destination);
      })
      .catch(() => {
        endCall("Microphone access was blocked.");
      });
  }, [endCall, postToFrame]);

  // Parse one inbound Live JSON message (setupComplete / serverContent).
  const processLiveJson = useCallback(
    (text: string) => {
      const s = sessionRef.current;
      if (!s || s.ended || !text) return;
      let msg: {
        setupComplete?: unknown;
        serverContent?: {
          interrupted?: boolean;
          turnComplete?: boolean;
          modelTurn?: {
            parts?: { inlineData?: { data?: string; mimeType?: string } }[];
          };
        };
      };
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (msg.setupComplete) {
        // Make the assistant SPEAK FIRST — send an opening turn so it greets the
        // caller before they say anything, then start streaming the mic.
        const ws = sessionRef.current?.ws;
        if (ws && ws.readyState === 1) {
          const greet = greetingForCallRef.current;
          const instruction = greet
            ? `Greet the caller now by saying: "${greet}"`
            : "Greet the caller warmly now and ask how you can help.";
          try {
            ws.send(
              JSON.stringify({
                clientContent: {
                  turns: [{ role: "user", parts: [{ text: instruction }] }],
                  turnComplete: true,
                },
              }),
            );
          } catch {
            /* ignore */
          }
        }
        startMicStreaming();
        return;
      }
      const sc = msg.serverContent;
      if (!sc) return;
      // Barge-in: caller interrupted the model → flush current playback.
      if (sc.interrupted) flushPlayback();
      const parts = sc.modelTurn?.parts;
      if (parts && parts.length) {
        for (const part of parts) {
          const inline = part?.inlineData;
          if (
            inline?.data &&
            typeof inline.mimeType === "string" &&
            inline.mimeType.indexOf("audio/pcm") === 0
          ) {
            enqueueAudio(inline.data, inline.mimeType);
          }
        }
      }
    },
    [startMicStreaming, flushPlayback, enqueueAudio],
  );

  // Handle one websocket message (string / ArrayBuffer / Blob).
  const handleLiveMessage = useCallback(
    (data: unknown) => {
      if (typeof data === "string") {
        processLiveJson(data);
      } else if (data instanceof ArrayBuffer) {
        processLiveJson(new TextDecoder("utf-8").decode(new Uint8Array(data)));
      } else if (
        typeof Blob !== "undefined" &&
        data instanceof Blob
      ) {
        void data.text().then(processLiveJson).catch(() => {
          /* ignore */
        });
      }
    },
    [processLiveJson],
  );

  // Open the BidiGenerateContent websocket and send the setup message.
  const openLiveSocket = useCallback(
    (
      token: string,
      model: string,
      voice: string,
      sysInstruction: string,
      voiceSettings: LiveVoiceSettings | null,
    ) => {
      // The ephemeral token is passed as the access_token query param — the raw
      // API key is NEVER used client-side. Uses the v1alpha
      // BidiGenerateContentConstrained endpoint.
      // TODO(live-test): if it still closes at setup, the next thing to try is
      // the unconstrained token + plain BidiGenerateContent on v1alpha.
      const url =
        "wss://generativelanguage.googleapis.com/ws/" +
        "google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained" +
        "?access_token=" +
        encodeURIComponent(token);

      // Tracks whether the server confirmed setup (setupComplete). Used by
      // onclose to decide whether a drop happened before/at setup (needs a clear
      // retry message) or after a normal call.
      let setupComplete = false;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        endCall("Couldn't start voice. Please try again.");
        return;
      }
      const s = sessionRef.current;
      if (!s || s.ended) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        return;
      }
      s.ws = ws;
      ws.binaryType = "arraybuffer";

      ws.onopen = () => {
        const cur = sessionRef.current;
        if (!cur || cur.ended) {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          return;
        }
        setCallConnecting(false);
        // The first message is the `setup` (BidiGenerateContentSetup) — verified
        // live: key is `setup` and responseModalities lives INSIDE
        // generationConfig. (`config` returns 1007 "Unknown name config".)
        const config = {
          setup: {
            model: "models/" + model,
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: voice },
                },
              },
            },
            systemInstruction: { parts: [{ text: sysInstruction }] },
            outputAudioTranscription: {},
            inputAudioTranscription: {},
            // The owner's Advanced Voice Settings → server VAD + barge-in
            // policy. Omitted when the route returned none, so the setup frame
            // stays exactly as it was before the settings existed.
            ...(voiceSettings
              ? {
                  realtimeInputConfig: {
                    automaticActivityDetection: {
                      silenceDurationMs: Math.round(
                        voiceSettings.silenceDurationMs,
                      ),
                      startOfSpeechSensitivity:
                        voiceSettings.startOfSpeechSensitivity,
                    },
                    activityHandling: voiceSettings.activityHandling,
                  },
                }
              : null),
          },
        };
        try {
          ws.send(JSON.stringify(config));
        } catch {
          endCall("Couldn't start voice. Please try again.");
        }
      };
      ws.onmessage = (evt) => {
        // Mark setup as confirmed so onclose can tell a pre-setup drop from a
        // normal end-of-call close.
        if (typeof evt.data === "string" && evt.data.indexOf("setupComplete") !== -1) {
          setupComplete = true;
        }
        handleLiveMessage(evt.data);
      };
      ws.onerror = (evt) => {
        console.error("[live] websocket error", evt);
        if (sessionRef.current && !sessionRef.current.ended)
          endCall("Couldn't start voice. Please try again.");
      };
      ws.onclose = (evt) => {
        console.error(
          `[live] websocket closed code=${evt.code} reason=${evt.reason}`,
        );
        // No auto-retry on a refused setup here (the widget restarts the call
        // without realtimeInputConfig): this preview is the owner's own bench,
        // where seeing the failure — with the close code in the console — beats
        // silently downgrading their settings.
        if (sessionRef.current && !sessionRef.current.ended) {
          // If it closed before/at setup, surface a clear retry message.
          endCall(
            setupComplete
              ? "Call ended."
              : "Couldn't start voice. Please try again.",
          );
        }
      };
    },
    [endCall, handleLiveMessage],
  );

  /**
   * Header voice button → start a TRUE real-time audio-to-audio call. One tap
   * fetches an ephemeral token from /api/ai/live-token (same-origin), opens the
   * Live websocket, turns the mic ON, and keeps it on until End is pressed.
   * Tapping again (or End) stops the mic, closes the socket and AudioContexts.
   */
  const handleVoiceButton = useCallback(() => {
    if (!interactive) return;
    if (callActive || callConnecting) {
      endCall();
      return;
    }
    // Capability checks — fail friendly, never leave the mic on.
    const AC =
      window.AudioContext || (window as WebkitAudioWindow).webkitAudioContext;
    if (
      !AC ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof WebSocket === "undefined"
    ) {
      setVoiceError("Voice isn't supported in this browser.");
      return;
    }
    setVoiceError(null);
    setCallActive(true);
    setCallConnecting(true);
    sessionRef.current = {
      ws: null,
      micStream: null,
      inCtx: null,
      outCtx: null,
      outGain: null,
      outAnalyser: null,
      outSamples: null,
      processor: null,
      source: null,
      playHead: 0,
      queued: [],
      lastLevelPost: 0,
      startedAt: Date.now(),
      lastActivityAt: Date.now(),
      endSilenceMs: 0,
      maxDurationMs: 0,
      watchdog: null,
      ended: false,
    };

    fetch("/api/ai/live-token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
      .then((r) => r.json() as Promise<LiveTokenResponse>)
      .then((data) => {
        if (!sessionRef.current || sessionRef.current.ended) return;
        if (!data || data.error || !data.token) {
          endCall(data?.error || "Voice is unavailable right now.");
          return;
        }
        greetingForCallRef.current = data.greeting || "";
        const settings = data.voiceSettings ?? null;
        // Time limits are watchdogs on this side; the VAD/barge-in half rides
        // into the Live setup frame below.
        const session = sessionRef.current;
        if (session && settings) {
          session.endSilenceMs =
            settings.endSilenceSeconds > 0 ? settings.endSilenceSeconds * 1000 : 0;
          session.maxDurationMs =
            settings.maxDurationMinutes > 0
              ? settings.maxDurationMinutes * 60000
              : 0;
          session.lastActivityAt = Date.now();
        }
        openLiveSocket(
          data.token,
          data.model || "",
          data.voiceName || "Kore",
          data.systemInstruction || "",
          settings,
        );
        startWatchdogs();
      })
      .catch(() => {
        endCall("Couldn't start the call. Please try again.");
      });
  }, [
    interactive,
    callActive,
    callConnecting,
    endCall,
    openLiveSocket,
    startWatchdogs,
  ]);

  // Tear down the call on unmount so the mic never leaks.
  useEffect(() => {
    return () => {
      teardownSession();
    };
  }, [teardownSession]);

  // ── Frame ↔ host protocol ─────────────────────────────────────────────────
  // Config on the ready handshake, an AI reply on each user send, and the mic
  // button wired to the live voice call. Same-origin (the frame is served from
  // this app), so we accept only our own origin + the iframe's own window.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as
        | { type?: string; payload?: { content?: string } }
        | null;
      const type = data?.type;
      if (type === "WIDGET_READY") {
        readyRef.current = true;
        postConfig();
        postToFrame("INIT", { conversationId: "preview" });
      } else if (type === "SEND_MESSAGE") {
        const content = data?.payload?.content ?? "";
        if (content) void askWorker(content);
      } else if (type === "VOICE_TOGGLE") {
        handleVoiceButton();
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [postConfig, postToFrame, askWorker, handleVoiceButton]);

  // Re-push appearance whenever a control edits (once the frame is ready).
  useEffect(() => {
    if (readyRef.current) postConfig();
  }, [postConfig]);

  // Reflect the live voice-call state on the frame's header call button.
  useEffect(() => {
    postToFrame("VOICE_STATE", {
      active: callActive,
      connecting: callConnecting,
      speaking: callSpeaking,
    });
  }, [callActive, callConnecting, callSpeaking, postToFrame]);

  // Launcher preview (rendered beside the embedded widget) — reflects the
  // configured shape/icon/color/side.
  const resolvedFontFamily =
    fontFamily && fontFamily.trim().length > 0
      ? `"${fontFamily.trim()}", system-ui, sans-serif`
      : undefined;
  const accentStyle = {
    "--accent": accentColor,
    ...(resolvedFontFamily ? { fontFamily: resolvedFontFamily } : {}),
  } as CSSProperties;
  const launcherRadius =
    launcherShape === "square" ? 14 : launcherShape === "wide" ? 30 : "50%";
  const launcherWidth = launcherShape === "wide" ? 80 : 56;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: bubblePosition === "left" ? "flex-start" : "center",
        gap: 12,
        width: "100%",
        ...(resolvedFontFamily ? { fontFamily: resolvedFontFamily } : {}),
      }}
    >
      {/* The REAL widget UI, rendered from public/widget/frame.html and driven
          over postMessage. One renderer shared with production — offers, cards,
          markdown, and the max-cards cap all live in frame.html. */}
      <div
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 400,
          height: 600,
          borderRadius: 16,
          overflow: "hidden",
          boxShadow: "0 12px 40px rgba(0,0,0,0.16)",
          background: isLight ? "#ffffff" : "#0f172a",
        }}
      >
        {frameSrc ? (
          <iframe
            ref={iframeRef}
            src={frameSrc}
            title="Widget preview"
            allow="microphone"
            style={{
              width: "100%",
              height: "100%",
              border: "none",
              display: "block",
            }}
          />
        ) : null}

        {/* In-call overlay — voice-only real-time audio-to-audio call. Covers
            the embedded widget with a pulsing listening/speaking indicator. */}
        {interactive && callActive ? (
          <div
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 5,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 18,
              textAlign: "center",
              padding: 24,
              background: isLight ? "#eef2fb" : "#0f172a",
            }}
          >
            <div
              className={callConnecting ? "animate-pulse" : undefined}
              style={{
                position: "relative",
                width: 120,
                height: 120,
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 46,
                color: "#fff",
                background: callSpeaking ? "#10b981" : "var(--accent, #0242d8)",
                boxShadow: callSpeaking
                  ? "0 0 0 12px rgba(16,185,129,0.18)"
                  : "0 0 0 12px rgba(2,66,216,0.14)",
                transition: "background .2s",
              }}
            >
              <i className="ti ti-microphone" aria-hidden />
            </div>
            <div
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: isLight ? "#0f172a" : "#f1f5f9",
              }}
            >
              {callConnecting
                ? "Connecting…"
                : callSpeaking
                  ? "Speaking…"
                  : "Listening…"}
            </div>
            <div
              style={{
                fontSize: 13,
                lineHeight: 1.5,
                maxWidth: 260,
                color: isLight ? "#64748b" : "#94a3b8",
              }}
            >
              Just start speaking. I&apos;ll listen, reply, and keep the
              conversation going.
            </div>
            <button
              type="button"
              aria-label="End call"
              onClick={() => endCall()}
              style={{
                border: "none",
                cursor: "pointer",
                background: "#ef4444",
                color: "#fff",
                borderRadius: 28,
                fontSize: 15,
                fontWeight: 700,
                padding: "13px 28px",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <i className="ti ti-phone-off" aria-hidden /> End
            </button>
          </div>
        ) : null}

        {/* Voice error toast (when not in a call) */}
        {interactive && voiceError && !callActive ? (
          <div
            style={{
              position: "absolute",
              left: 12,
              right: 12,
              bottom: 12,
              zIndex: 6,
              padding: "10px 12px",
              borderRadius: 10,
              background: "rgba(239,68,68,0.95)",
              color: "#fff",
              fontSize: 12.5,
              lineHeight: 1.4,
              textAlign: "center",
            }}
          >
            {voiceError}
          </div>
        ) : null}
      </div>

      {/* Launcher bubble — reflects shape, icon, color, and side */}
      <div
        style={accentStyle}
        className={cn(
          "flex w-full",
          bubblePosition === "left"
            ? "justify-start"
            : bubblePosition === "center"
              ? "justify-center"
              : "justify-end",
        )}
      >
        <button
          type="button"
          className="biz-pw-launcher"
          tabIndex={-1}
          style={{
            borderRadius: launcherRadius,
            width: launcherWidth,
            // A blank launcher background falls back to the ReplyCleverly blue,
            // NOT to the header color — same rule the live widget applies.
            background: iconBgColor || DEFAULT_LAUNCHER_BG_COLOR,
            // A transparent fill reads best without the drop shadow — matches
            // the live widget so a custom icon image floats on its own.
            ...(iconBgColor === "transparent" ? { boxShadow: "none" } : {}),
            ...(launcherIconColor ? { color: launcherIconColor } : {}),
          }}
        >
          {launcherIconUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={launcherIconUrl}
              alt=""
              style={{ width: 26, height: 26, objectFit: "contain" }}
            />
          ) : (
            <i
              className={cn("ti", launcherIcon || "ti-message-circle")}
              style={{ fontSize: 22 }}
              aria-hidden
            />
          )}
        </button>
      </div>
    </div>
  );
}

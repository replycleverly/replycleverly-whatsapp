"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { WhatsAppContactSupport } from "@/components/dashboard/integrations/whatsapp-contact-support";
import { Button } from "@/components/ui/button";
import {
  disconnectWhatsAppEmbeddedAction,
  finalizeWhatsAppEmbeddedSignupAction,
  getWhatsAppEmbeddedSignupConfigAction,
  type WhatsAppEmbeddedSignupConfig,
} from "@/lib/channels/meta-embedded-actions";
import type { ChannelConnectionStatus } from "@/lib/integrations/queries";

/**
 * One-click WhatsApp onboarding through Meta's Embedded Signup (our own Tech
 * Provider app, auth_mode `meta_embedded`). Embedded Signup v4.
 *
 * Meta reports the result in two halves that must be joined: the `code` comes
 * from the FB.login callback, while `waba_id` / `phone_number_id` arrive in a
 * `message` event from Meta's popup. Neither half is enough alone, and either
 * can arrive first. The ids are NOT trusted — the server re-reads the numbers
 * with the token the code buys and refuses an id that token can't see. The
 * access token never reaches this page.
 *
 * Phases: idle → connecting (popup open) → finalizing (server work) → done.
 */

type Phase = "idle" | "connecting" | "finalizing" | "done";

type FbLoginResponse = { authResponse?: { code?: string } | null };

type FbSdk = {
  init: (params: {
    appId: string;
    autoLogAppEvents?: boolean;
    xfbml?: boolean;
    version: string;
  }) => void;
  login: (
    callback: (response: FbLoginResponse) => void,
    options: {
      config_id: string;
      response_type: "code";
      override_default_response_type: true;
      extras: { setup: Record<string, never> };
    },
  ) => void;
};

declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

const SDK_SRC = "https://connect.facebook.net/en_US/sdk.js";
const META_ORIGINS = new Set(["https://www.facebook.com", "https://web.facebook.com"]);

/** Load the Facebook JS SDK once and init it for this app; resolves with `FB`. */
function loadFacebookSdk(appId: string, version: string): Promise<FbSdk> {
  return new Promise((resolve, reject) => {
    const ready = () => {
      if (!window.FB) return reject(new Error("Facebook SDK missing"));
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(window.FB);
    };
    if (window.FB) return ready();
    window.fbAsyncInit = ready;
    if (document.getElementById("facebook-jssdk")) return;
    const script = document.createElement("script");
    script.id = "facebook-jssdk";
    script.src = SDK_SRC;
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => reject(new Error("Facebook SDK failed to load"));
    document.body.appendChild(script);
  });
}

type SessionInfo = { wabaId: string; phoneNumberId: string };

/** Pull the ids out of Meta's popup message, or null for any other message. */
function parseSessionMessage(
  event: MessageEvent,
): { kind: "finish"; info: SessionInfo } | { kind: "cancel" | "error" } | null {
  if (!META_ORIGINS.has(event.origin)) return null;
  let data: unknown = event.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object") return null;
  const msg = data as { type?: unknown; event?: unknown; data?: unknown };
  if (msg.type !== "WA_EMBEDDED_SIGNUP") return null;
  if (msg.event === "CANCEL") return { kind: "cancel" };
  if (msg.event === "ERROR") return { kind: "error" };
  if (msg.event !== "FINISH") return null;
  const payload = (msg.data ?? {}) as { waba_id?: unknown; phone_number_id?: unknown };
  const wabaId = typeof payload.waba_id === "string" ? payload.waba_id : "";
  const phoneNumberId =
    typeof payload.phone_number_id === "string" ? payload.phone_number_id : "";
  if (!wabaId || !phoneNumberId) return { kind: "error" };
  return { kind: "finish", info: { wabaId, phoneNumberId } };
}

export function WhatsAppEmbeddedConnect({
  teamId,
  connection,
}: {
  teamId: string;
  connection: ChannelConnectionStatus | null;
}) {
  const router = useRouter();
  const [config, setConfig] = useState<WhatsAppEmbeddedSignupConfig | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  // The two halves of the result, joined as they arrive.
  const codeRef = useRef<string | null>(null);
  const infoRef = useRef<SessionInfo | null>(null);
  const finalizingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void getWhatsAppEmbeddedSignupConfigAction(teamId).then((result) => {
      if (cancelled) return;
      if (result.ok) setConfig(result);
      else {
        setConfig({ configured: false });
        setError(result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  const reset = useCallback(() => {
    codeRef.current = null;
    infoRef.current = null;
    finalizingRef.current = false;
  }, []);

  const finalizeIfReady = useCallback(async () => {
    const code = codeRef.current;
    const info = infoRef.current;
    if (!code || !info || finalizingRef.current) return;
    finalizingRef.current = true;
    setPhase("finalizing");
    const result = await finalizeWhatsAppEmbeddedSignupAction(teamId, {
      code,
      wabaId: info.wabaId,
      phoneNumberId: info.phoneNumberId,
    });
    reset();
    if (!result.ok) {
      setPhase("idle");
      setError(result.error);
      toast.error(result.error);
      return;
    }
    setPhase("done");
    toast.success("WhatsApp connected.");
    router.refresh();
  }, [teamId, router, reset]);

  // Meta's popup reports the picked WABA / number by postMessage.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const parsed = parseSessionMessage(event);
      if (!parsed) return;
      if (parsed.kind === "finish") {
        infoRef.current = parsed.info;
        void finalizeIfReady();
        return;
      }
      reset();
      setPhase("idle");
      if (parsed.kind === "error") {
        setError("Meta couldn't finish the WhatsApp signup. Please try again.");
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [finalizeIfReady, reset]);

  async function handleConnect() {
    if (!config?.configured) return;
    setError(null);
    reset();
    setPhase("connecting");
    let fb: FbSdk;
    try {
      fb = await loadFacebookSdk(config.appId, config.graphVersion);
    } catch {
      setPhase("idle");
      setError(
        "Couldn't load Meta's signup. Check your connection or ad blocker and try again.",
      );
      return;
    }
    fb.login(
      (response) => {
        const code = response.authResponse?.code;
        if (!code) {
          // Closed the popup, or declined. Not an error worth a toast.
          reset();
          setPhase("idle");
          return;
        }
        codeRef.current = code;
        void finalizeIfReady();
      },
      {
        config_id: config.configId,
        response_type: "code",
        override_default_response_type: true,
        // v4: an empty setup object. (v2's sessionInfoVersion is deprecated.)
        extras: { setup: {} },
      },
    );
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    const result = await disconnectWhatsAppEmbeddedAction(teamId);
    setDisconnecting(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success("WhatsApp disconnected.");
    router.refresh();
  }

  if (config === null) {
    return <p className="py-4 text-sm text-muted-foreground">Loading…</p>;
  }

  // Not set up on this platform yet: fall back to asking our team, rather than
  // showing a button that cannot work.
  if (!config.configured) {
    return (
      <WhatsAppContactSupport
        teamId={teamId}
        connected={Boolean(connection?.isActive)}
        displayName={connection?.displayName ?? null}
      />
    );
  }

  const connected = connection !== null && connection.isActive;
  const busy = phase === "connecting" || phase === "finalizing";

  return (
    <div className="grid gap-4 py-2">
      {connected ? (
        <div className="rounded-[10px] border border-border p-3 text-sm">
          <p className="font-medium">WhatsApp connected</p>
          <p className="text-muted-foreground">
            {connection?.displayName || connection?.externalId}
          </p>
          <p className="mt-2 text-muted-foreground">
            Meta bills WhatsApp messages sent outside the 24-hour reply window
            to your WhatsApp Business account, so keep a payment method on it.
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Connect WhatsApp in one step. Log in with Facebook, choose or create
          your WhatsApp Business account, and add your number. There are no
          tokens or webhooks to copy.
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}

      <Button
        onClick={handleConnect}
        disabled={busy || disconnecting}
        className="rounded-[10px]"
      >
        {phase === "connecting"
          ? "Waiting for Meta…"
          : phase === "finalizing"
            ? "Finishing setup…"
            : connected
              ? "Reconnect WhatsApp"
              : "Connect WhatsApp"}
      </Button>

      {connected && (
        <Button
          variant="outline"
          onClick={handleDisconnect}
          disabled={busy || disconnecting}
          className="rounded-[10px] border-border text-[var(--danger)]"
        >
          {disconnecting ? "Disconnecting…" : "Disconnect"}
        </Button>
      )}
    </div>
  );
}

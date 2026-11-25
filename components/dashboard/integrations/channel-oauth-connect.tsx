"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import Nango from "@nangohq/frontend";
import type { ConnectUI } from "@nangohq/frontend";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  deleteChannelConnectionAction,
  finalizeNangoChannelConnectAction,
  listNangoTargetsAction,
  startNangoChannelConnectAction,
} from "@/lib/channels/actions";
import type { ChannelAuthSpec, ChatChannelSpec } from "@/lib/channels/catalog";
import { CHANNEL_DISPLAY_NAME_MAX } from "@/lib/channels/schemas";
import type { ChannelConnectionStatus } from "@/lib/integrations/queries";

/**
 * OAuth-only connect flow for the Nango channels (Instagram, Facebook
 * Messenger, TikTok).
 *
 * Nango owns the OAuth handshake + token refresh; the browser only ever sees the
 * Nango connection id and a masked list of pages/accounts. The provider token is
 * fetched, derived, and mirrored into Vault entirely server-side by the three
 * actions this drives (start → list → finalize). No manual token entry here.
 *
 * Flow:
 *   idle      → "Connect with …" opens the Nango Connect UI
 *   picking   → OAuth done; choose which Page / IG account to connect (a
 *               TikTok grant is one account, so its picker has one entry)
 *   (finalize writes the row + Vault secret, then the dialog closes)
 */

type Phase = "idle" | "connecting" | "picking" | "finalizing";

type Target = { externalId: string; name: string };

/**
 * Indefinite article for a targetNoun coming from the catalog
 * (integration_providers.auth_config.targetNoun) — "an Instagram account" vs
 * "a Facebook Page". Vowel-letter test only: the nouns here are product names,
 * so the usual sound-based exceptions ("a user", "an hour") don't arise.
 */
function indefiniteArticle(noun: string): string {
  return /^[aeiou]/i.test(noun.trim()) ? "an" : "a";
}

/** Optional self-host overrides; cloud uses Nango's defaults when unset. */
function nangoUiOverrides(): { apiURL?: string; baseURL?: string } {
  const apiURL = process.env.NEXT_PUBLIC_NANGO_HOST?.trim() || undefined;
  const baseURL = process.env.NEXT_PUBLIC_NANGO_CONNECT_URL?.trim() || undefined;
  return { apiURL, baseURL };
}

/**
 * Nango mounts its Connect UI as a plain `<iframe id="connect-ui">` appended to
 * <body>, and Radix' modal Dialog sets `pointer-events: none` on <body> while it
 * is open. The overlay therefore paints on top (z-index 9999) but inherits the
 * dead pointer events: clicks fall straight through to the dialog behind it, so
 * its "Connect" button looks disabled and nothing happens. Re-enable pointer
 * events on the iframe itself — Nango removes the element on close, so there is
 * nothing to restore. `open()` appends synchronously, hence the plain lookup.
 */
function makeNangoConnectUiInteractive() {
  const iframe = document.getElementById("connect-ui");
  if (iframe) iframe.style.pointerEvents = "auto";
}

export function ChannelOAuthConnect({
  spec,
  oauth,
  connection,
  teamId,
  onDone,
}: {
  spec: ChatChannelSpec;
  oauth: ChannelAuthSpec;
  connection: ChannelConnectionStatus | null;
  teamId: string;
  onDone: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [targets, setTargets] = useState<Target[]>([]);
  const [nangoConnectionId, setNangoConnectionId] = useState<string | null>(
    null,
  );
  const [selectedExternalId, setSelectedExternalId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  // Hold the open Connect UI so we can close it once OAuth returns (we then show
  // our own page picker) and tear it down if the component unmounts mid-flow.
  const connectRef = useRef<ConnectUI | null>(null);
  useEffect(() => {
    return () => connectRef.current?.close();
  }, []);

  const busy = phase !== "idle" && phase !== "picking";

  async function loadTargets(connectionId: string) {
    const res = await listNangoTargetsAction(teamId, spec.key, connectionId);
    connectRef.current?.close();
    connectRef.current = null;
    if (!res.ok) {
      toast.error(res.error);
      setPhase("idle");
      return;
    }
    setNangoConnectionId(connectionId);
    setTargets(res.targets);
    const first = res.targets[0];
    setSelectedExternalId(first?.externalId ?? "");
    // Default the label to the picked account name (strip a leading @).
    setDisplayName(first ? first.name.replace(/^@/, "") : "");
    setPhase("picking");
  }

  async function startConnect() {
    setPhase("connecting");
    const res = await startNangoChannelConnectAction(teamId, spec.key);
    if (!res.ok) {
      toast.error(res.error);
      setPhase("idle");
      return;
    }
    try {
      const nango = new Nango();
      const connect = nango.openConnectUI({
        ...nangoUiOverrides(),
        onEvent: (event) => {
          if (event.type === "connect") {
            void loadTargets(event.payload.connectionId);
          } else if (event.type === "close") {
            // User dismissed the modal. Functional update so we reset only while
            // still connecting — never clobber a picker we've already advanced to
            // (the "connect" event fires just before "close").
            setPhase((p) => (p === "connecting" ? "idle" : p));
          } else if (event.type === "error") {
            toast.error("Couldn't complete the connection. Try again.");
            setPhase((p) => (p === "connecting" ? "idle" : p));
          }
        },
      });
      connect.setSessionToken(res.token);
      makeNangoConnectUiInteractive();
      connectRef.current = connect;
    } catch {
      toast.error("Couldn't open the connect window. Try again.");
      setPhase("idle");
    }
  }

  async function finalize() {
    if (!nangoConnectionId || !selectedExternalId) return;
    setPhase("finalizing");
    const res = await finalizeNangoChannelConnectAction(teamId, {
      channel: spec.key,
      nangoConnectionId,
      externalId: selectedExternalId,
      displayName: displayName.trim() || undefined,
    });
    if (!res.ok) {
      toast.error(res.error);
      setPhase("picking");
      return;
    }
    toast.success(`${spec.name} connected.`);
    onDone();
  }

  async function disconnect() {
    if (!connection) return;
    setIsDisconnecting(true);
    const res = await deleteChannelConnectionAction(teamId, connection.id);
    setIsDisconnecting(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`${spec.name} disconnected.`);
    onDone();
  }

  /* ── Page / account picker (after OAuth; stays up through finalize) ── */
  if (phase === "picking" || phase === "finalizing") {
    return (
      <div className="grid gap-4 py-2">
        <p className="text-sm text-muted-foreground">
          Choose the {oauth.targetNoun} to connect.
        </p>
        <div className="grid gap-2">
          {targets.map((t) => {
            const selected = t.externalId === selectedExternalId;
            return (
              <button
                key={t.externalId}
                type="button"
                onClick={() => setSelectedExternalId(t.externalId)}
                className={`flex items-center justify-between rounded-[10px] border px-3 py-2 text-left text-sm transition-colors ${
                  selected
                    ? "border-primary bg-primary/5"
                    : "border-border hover:bg-muted"
                }`}
              >
                <span className="font-medium">{t.name}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {t.externalId}
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid gap-2">
          <Label htmlFor={`channel-${spec.key}-display-name`}>
            Display name (optional)
          </Label>
          <Input
            id={`channel-${spec.key}-display-name`}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="e.g. Main support line"
            maxLength={CHANNEL_DISPLAY_NAME_MAX}
            autoComplete="off"
          />
        </div>

        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => setPhase("idle")}
            disabled={phase !== "picking"}
            className="rounded-[10px] border-border"
          >
            Back
          </Button>
          <Button
            onClick={finalize}
            disabled={!selectedExternalId || phase === "finalizing"}
            className="rounded-[10px]"
          >
            {phase === "finalizing" ? "Connecting…" : `Connect ${oauth.targetNoun}`}
          </Button>
        </div>
      </div>
    );
  }

  /* ── Idle: connect (or manage an existing connection) ── */
  const isConnected = connection !== null;
  return (
    <div className="grid gap-4 py-2">
      {isConnected ? (
        <div className="rounded-[10px] border border-border px-3 py-2 text-sm">
          <span className="text-muted-foreground">Connected as </span>
          <span className="font-medium">
            {connection.displayName || connection.externalId}
          </span>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Connect {indefiniteArticle(oauth.targetNoun)} {oauth.targetNoun}. Your{" "}
          {spec.name} login is handled by the provider — we never see your
          password.
        </p>
      )}

      <Button
        onClick={startConnect}
        disabled={busy}
        className="w-full rounded-[10px]"
      >
        {phase === "connecting"
          ? "Opening…"
          : isConnected
            ? "Reconnect"
            : oauth.buttonLabel}
      </Button>

      {isConnected ? (
        <Button
          variant="outline"
          onClick={disconnect}
          disabled={isDisconnecting || busy}
          className="rounded-[10px] border-border text-[var(--danger)]"
        >
          {isDisconnecting ? "Disconnecting…" : "Disconnect"}
        </Button>
      ) : null}
    </div>
  );
}

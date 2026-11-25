"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import Nango from "@nangohq/frontend";
import type { ConnectUI } from "@nangohq/frontend";
import { MapPin, Plug } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  finalizeGoogleReviewsConnectAction,
  listGoogleReviewLocationsAction,
  startGoogleReviewsConnectAction,
} from "@/lib/reviews/actions";

/**
 * Google Business Profile connect flow, brokered by Nango (Auth only), mirroring
 * the Meta chat channels. Nango owns the OAuth handshake + token refresh; the
 * browser only ever sees the Nango connection id — no Google token is exposed.
 *
 * Flow: idle → Nango Connect UI → (on connect) list locations → pick one →
 * finalize writes the review source row and starts the first import.
 */

type Phase = "idle" | "connecting" | "picking" | "finalizing";
type Location = { name: string; title: string };

/** Optional self-host overrides; cloud uses Nango's defaults when unset. */
function nangoUiOverrides(): { apiURL?: string; baseURL?: string } {
  const apiURL = process.env.NEXT_PUBLIC_NANGO_HOST?.trim() || undefined;
  const baseURL = process.env.NEXT_PUBLIC_NANGO_CONNECT_URL?.trim() || undefined;
  return { apiURL, baseURL };
}

/**
 * Nango mounts its Connect UI as `<iframe id="connect-ui">` on <body>, which
 * Radix' modal Dialog marks `pointer-events: none` — re-enable it on the iframe
 * so its buttons are clickable. See channel-oauth-connect.tsx for the full note.
 */
function makeNangoConnectUiInteractive() {
  const iframe = document.getElementById("connect-ui");
  if (iframe) iframe.style.pointerEvents = "auto";
}

export function GoogleReviewsConnect({
  isConnected,
  onConnected,
}: {
  isConnected: boolean;
  onConnected: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [locations, setLocations] = useState<Location[]>([]);
  const [connectionId, setConnectionId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>("");

  const connectRef = useRef<ConnectUI | null>(null);
  useEffect(() => () => connectRef.current?.close(), []);

  async function finalize(nangoConnectionId: string, locationName: string) {
    setPhase("finalizing");
    const res = await finalizeGoogleReviewsConnectAction({
      nangoConnectionId,
      locationName,
    });
    if ("error" in res) {
      toast.error(res.error);
      setPhase((p) => (p === "finalizing" ? "idle" : p));
      return;
    }
    toast.success("Google connected — importing your reviews…");
    setPhase("idle");
    onConnected();
  }

  async function loadLocations(nangoConnectionId: string) {
    const res = await listGoogleReviewLocationsAction(nangoConnectionId);
    connectRef.current?.close();
    connectRef.current = null;
    if (!res.ok) {
      toast.error(res.error);
      setPhase("idle");
      return;
    }
    setConnectionId(nangoConnectionId);
    // Single location — connect it outright; otherwise show the picker.
    if (res.locations.length === 1) {
      void finalize(nangoConnectionId, res.locations[0].name);
      return;
    }
    setLocations(res.locations);
    setSelected(res.locations[0]?.name ?? "");
    setPhase("picking");
  }

  async function startConnect() {
    setPhase("connecting");
    const res = await startGoogleReviewsConnectAction();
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
            void loadLocations(event.payload.connectionId);
          } else if (event.type === "close") {
            // Only reset while still connecting — the "connect" event fires
            // just before "close" and must not clobber the picker.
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

  /* ── Location picker (multi-location accounts) ── */
  if (phase === "picking") {
    return (
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">
          Choose the Google business location to import reviews from.
        </p>
        <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {locations.map((loc) => (
            <Button
              key={loc.name}
              variant={selected === loc.name ? "default" : "outline"}
              className="justify-start"
              onClick={() => setSelected(loc.name)}
            >
              <MapPin className="size-4 shrink-0" />
              <span className="truncate">{loc.title}</span>
            </Button>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setPhase("idle")}>
            Back
          </Button>
          <Button
            onClick={() => connectionId && finalize(connectionId, selected)}
            disabled={!selected}
          >
            Use this location
          </Button>
        </div>
      </div>
    );
  }

  /* ── Idle / connecting / finalizing (single location) ── */
  return (
    <Button onClick={startConnect} disabled={phase !== "idle"}>
      <Plug className="size-4" />
      {phase === "connecting"
        ? "Opening…"
        : phase === "finalizing"
          ? "Connecting…"
          : isConnected
            ? "Reconnect with Google"
            : "Continue with Google"}
    </Button>
  );
}

"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
} from "react";

import { useAuthSession } from "@/contexts/auth-session-context";
import { createClient } from "@/lib/supabase/client";

/**
 * The presence worker speaks a flat frame protocol: `{ type, ...fields }`,
 * e.g. `{ type: "message", message_id, conversationId }` — there is no
 * `payload` envelope. Subscribers receive the frame's fields (minus `type`),
 * with `convId`/`messageId` aliases added since the worker mixes
 * snake_case and camelCase across frame types.
 */
type WSFrame = { type: string } & Record<string, unknown>;

type MessageCallback = (payload: unknown) => void;

function isWSFrame(value: unknown): value is WSFrame {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

function toSubscriberPayload(frame: WSFrame): Record<string, unknown> {
  const { ...payload } = frame;

  const convId = frame.convId ?? frame.conversationId ?? frame.conversation_id;
  if (convId !== undefined) payload.convId = convId;

  const messageId = frame.messageId ?? frame.message_id;
  if (messageId !== undefined) payload.messageId = messageId;

  return payload;
}

type WebSocketContextType = {
  isConnected: boolean;
  /**
   * Whether a presence socket is expected to exist at all.
   *
   * False for a user who is not a live agent for the active team: the worker
   * would reject their handshake with 403 and the browser would report it as
   * a bare close code 1006, so we never open one. UI that reports connection
   * health must branch on this before calling a missing socket "reconnecting"
   * — for a non-agent there is nothing to reconnect to.
   */
  isEnabled: boolean;
  sendMessage: (type: string, payload: unknown) => void;
  subscribe: (type: string, callback: MessageCallback) => () => void;
};

const WebSocketContext = createContext<WebSocketContextType | null>(null);

export const WebSocketProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const { isAuthenticated, accessToken, teamId, agentId, isPresenceAgent } =
    useAuthSession();
  const [isConnected, setIsConnected] = useState(false);

  const supabase = useMemo(() => createClient(), []);

  const wsRef = useRef<WebSocket | null>(null);
  const connectingRef = useRef(false);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const reconnectAttempts = useRef(0);
  const attemptReconnectRef = useRef<() => void>(() => {});
  const pingIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const PING_INTERVAL = 30_000;
  const subscriptionsRef = useRef<Map<string, Set<MessageCallback>>>(new Map());

  const MAX_RECONNECT_ATTEMPTS = 5;
  const BASE_DELAY = 2000;

  // Only live agents hold a presence socket. The chat worker's handshake gate
  // (authorizeAgentForPresence) requires user_profile.agent_role plus duty for
  // THIS team; connecting without it earns a 403 the browser can only surface
  // as code 1006, which the retry loop below would replay forever.
  const canConnect =
    isAuthenticated && isPresenceAgent && Boolean(accessToken && teamId && agentId);

  const handleIncomingMessage = useCallback((event: MessageEvent) => {
    try {
      if (event.data === "pong") {
        console.log(`🔔 Pong received at ${new Date().toISOString()}`);
        return;
      }

      const frame: unknown = JSON.parse(event.data);
      if (!isWSFrame(frame)) {
        console.warn("[WS Receive] Ignoring frame without a type:", frame);
        return;
      }
      console.log(`[WS Receive] Type: ${frame.type}`, frame);

      if (frame.type === "error") {
        console.error("[WS Receive] Server error:", frame.message);
      }

      const payload = toSubscriberPayload(frame);
      const callbacks = subscriptionsRef.current.get(frame.type);
      for (const callback of callbacks || []) {
        try {
          callback(payload);
        } catch (err) {
          console.error(
            `Error in WS subscription callback for ${frame.type}:`,
            err,
          );
        }
      }
    } catch (error) {
      console.error(
        "Failed to parse incoming WebSocket message. Expected JSON.",
        event.data,
        error,
      );
    }
  }, []);

  const sendPing = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      // in sendPing
      console.log(`📤 Ping sent at ${new Date().toISOString()}`);
      wsRef.current.send("ping");
    }
  }, []);

  const startPingInterval = useCallback(() => {
    if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
    pingIntervalRef.current = setInterval(sendPing, PING_INTERVAL);
  }, [sendPing]);

  const stopPingInterval = useCallback(() => {
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
  }, []);

  /**
   * The access token in the auth session is a snapshot the server layout took
   * when the page was rendered, and a Supabase JWT lives one hour. Every
   * reconnect after that — a laptop waking from sleep, a tab left open
   * overnight — would present an expired token, the presence worker would
   * reject the handshake with 401 (the browser only reports "bad response from
   * the server" / code 1006), and the retry loop would keep replaying the same
   * dead token. So read the token from the browser session at connect time:
   * getSession() refreshes it when it has expired.
   */
  const resolveAccessToken = useCallback(async (): Promise<string | null> => {
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        // Refresh itself failed (revoked/expired refresh token) — reconnecting
        // with the stale token would just loop, so stop here.
        console.warn(
          "Cannot connect to WebSocket: session refresh failed",
          error,
        );
        return null;
      }
      // Fall back to the server-rendered token only when the browser has no
      // session to read at all (e.g. storage blocked), never over a live one.
      return data.session?.access_token ?? accessToken ?? null;
    } catch (error) {
      console.warn("Cannot connect to WebSocket: session unavailable", error);
      return null;
    }
  }, [accessToken, supabase]);

  const connectWS = useCallback(async () => {
    if (!canConnect || !teamId || !agentId) return;

    // The token lookup below awaits, so a second trigger (visibilitychange +
    // the backoff timer firing together) could otherwise open a duplicate socket.
    if (connectingRef.current) return;

    if (
      wsRef.current &&
      (wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING)
    ) {
      console.log("WebSocket already connected");
      return;
    }

    const rawBaseUrl = process.env.NEXT_PUBLIC_WEBSOCKET_URL;
    if (typeof rawBaseUrl !== "string" || rawBaseUrl.trim().length === 0) {
      console.warn("NEXT_PUBLIC_WEBSOCKET_URL is not set");
      return;
    }

    // Accept http(s) URLs in the env var; the WebSocket constructor needs ws(s).
    const baseUrl = rawBaseUrl.trim().replace(/^http/, "ws").replace(/\/$/, "");

    connectingRef.current = true;
    try {
      const token = await resolveAccessToken();
      if (!token) return;

      if (
        wsRef.current &&
        (wsRef.current.readyState === WebSocket.OPEN ||
          wsRef.current.readyState === WebSocket.CONNECTING)
      ) {
        console.log("WebSocket already connected");
        return;
      }

      const url = new URL(`${baseUrl}/presence/${teamId}`);
      url.searchParams.set("team_id", teamId);
      url.searchParams.set("agent_id", agentId);
      url.searchParams.set("access_token", token);
      console.log("🌐 WebSocket URL:", url.origin + url.pathname);
      const socket = new WebSocket(url);
      wsRef.current = socket;

      socket.onopen = () => {
        console.log("🚀 App-wide WebSocket connected");
        setIsConnected(true);
        reconnectAttempts.current = 0;
        // Ping straight away rather than waiting a full interval: the presence
        // worker judges liveness from the last ping, and after a reconnect (or
        // a worker deploy restoring a hibernated socket) the previous one is
        // already old. Waiting 30s would leave the agent briefly unassignable.
        sendPing();
        startPingInterval();
      };

      socket.onmessage = handleIncomingMessage;

      socket.onclose = (event) => {
        console.log(`❌ WebSocket disconnected. Code: ${event.code}`);
        setIsConnected(false);
        stopPingInterval();
        wsRef.current = null;
        if (event.code !== 1000) {
          attemptReconnectRef.current();
        }
      };

      socket.onerror = (error) => {
        console.error("WebSocket Error:", error);
        socket.close();
      };
    } finally {
      connectingRef.current = false;
    }
  }, [
    agentId,
    canConnect,
    handleIncomingMessage,
    resolveAccessToken,
    sendPing,
    startPingInterval,
    stopPingInterval,
    teamId,
  ]);

  const attemptReconnect = useCallback(() => {
    if (reconnectAttempts.current >= MAX_RECONNECT_ATTEMPTS) return;

    const delay = BASE_DELAY * Math.pow(2, reconnectAttempts.current);
    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);

    reconnectTimeoutRef.current = setTimeout(() => {
      reconnectAttempts.current += 1;
      void connectWS();
    }, delay);
  }, [connectWS]);

  attemptReconnectRef.current = attemptReconnect;

  const sendMessage = useCallback((type: string, payload: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      // Flat frame protocol: fields sit next to `type` (e.g. capacity updates
      // are `{ type: "capacity", max_capacity }`), not under a payload key.
      const frame =
        payload && typeof payload === "object" && !Array.isArray(payload)
          ? { type, ...(payload as Record<string, unknown>) }
          : { type, payload };
      wsRef.current.send(JSON.stringify(frame));
    } else {
      console.warn("Cannot send message, WebSocket is not connected.");
    }
  }, []);

  const subscribe = useCallback((type: string, callback: MessageCallback) => {
    if (!subscriptionsRef.current.has(type)) {
      subscriptionsRef.current.set(type, new Set());
    }

    subscriptionsRef.current.get(type)!.add(callback);

    return () => {
      const callbacks = subscriptionsRef.current.get(type);
      if (callbacks) {
        callbacks.delete(callback);
        if (callbacks.size === 0) {
          subscriptionsRef.current.delete(type);
        }
      }
    };
  }, []);

  useEffect(() => {
    console.log(
      `🔄 WS effect setup / connect triggered at ${new Date().toISOString()}`,
    );
    if (!canConnect) {
      setIsConnected(false);
      return;
    }

    void connectWS();

    // Recover after the network drops or the laptop wakes from sleep — the
    // exponential backoff may have exhausted its attempts by then.
    const reconnectNow = () => {
      reconnectAttempts.current = 0;
      void connectWS();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      // Browsers throttle timers in a hidden tab to about once a minute, so the
      // ping loop above drifts while an agent works in another tab and their
      // presence can read as stale even though the socket never dropped. A ping
      // on focus re-establishes liveness immediately; reconnectNow() alone does
      // not, since it returns early when the socket is still open.
      sendPing();
      reconnectNow();
    };
    window.addEventListener("online", reconnectNow);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      console.log(
        `🔄 WS effect cleanup / reconnect triggered at ${new Date().toISOString()}`,
      );
      window.removeEventListener("online", reconnectNow);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      stopPingInterval();
      if (wsRef.current) {
        wsRef.current.close(1000, "App unmounted");
        wsRef.current = null;
      }
    };
  }, [canConnect, connectWS, sendPing, stopPingInterval]);

  return (
    <WebSocketContext.Provider
      value={{ isConnected, isEnabled: canConnect, sendMessage, subscribe }}
    >
      {children}
    </WebSocketContext.Provider>
  );
};

export const useWebSocket = () => {
  const context = useContext(WebSocketContext);
  if (!context) {
    throw new Error("useWebSocket must be used within a WebSocketProvider");
  }
  return context;
};

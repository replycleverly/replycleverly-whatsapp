"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useWebSocket } from "@/contexts/websocket-context";

/**
 * WebSocket message types that signal a new alert/notification for the team.
 * The backend pushes events over the presence socket; we listen on a few
 * sensible names so any alert-style push bumps the badge and plays the beep.
 */
const ALERT_EVENT_TYPES = [
  "alert",
  "alert_created",
  "new_alert",
  "notification",
  "new_notification",
] as const;

type NotificationCenterValue = {
  /** Live unread count shown on the sidebar Alerts item and header bell. */
  unreadCount: number;
};

const NotificationCenterContext = createContext<NotificationCenterValue | null>(
  null,
);

/**
 * Play a short buzz/beep using the Web Audio API. No audio asset, no deps.
 * Guarded for autoplay: this only succeeds once the user has interacted with
 * the page (which is why we resume the context lazily), and any failure is
 * swallowed so a blocked sound never breaks the dashboard.
 */
function playBeep(audioContext: AudioContext | null): void {
  if (!audioContext) return;
  try {
    if (audioContext.state === "suspended") {
      // Resume is a no-op (and will be blocked) until the user has interacted.
      void audioContext.resume();
    }
    if (audioContext.state !== "running") return;

    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();

    oscillator.type = "square";
    oscillator.frequency.setValueAtTime(880, now);
    // Short two-tone buzz: 880Hz then 660Hz.
    oscillator.frequency.setValueAtTime(660, now + 0.09);

    // Quick attack, gentle release so it reads as a "buzz" not a click.
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.24);
  } catch {
    // Autoplay blocked or Web Audio unavailable — ignore silently.
  }
}

type NotificationCenterProviderProps = {
  /** Server-rendered unread count used to seed and reconcile the badge. */
  initialCount: number;
  children: ReactNode;
};

/**
 * Tracks the live unread alert count and plays a beep when it increases.
 *
 * Detection is real-time via the WebSocket context: we subscribe to alert-style
 * event types and, on each new event, optimistically bump the count and beep.
 * We also reconcile against the server `initialCount` whenever it changes (i.e.
 * on navigation / route refresh) so the badge never drifts from the database.
 * The beep only fires on a genuine increase, never on the initial render.
 */
export function NotificationCenterProvider({
  initialCount,
  children,
}: NotificationCenterProviderProps) {
  const { subscribe } = useWebSocket();
  const [unreadCount, setUnreadCount] = useState<number>(initialCount);

  const audioContextRef = useRef<AudioContext | null>(null);
  // Last value we've "seen" — used to decide whether a change is an increase.
  const lastCountRef = useRef<number>(initialCount);

  // Lazily create a single AudioContext and arm it on first user gesture so the
  // browser's autoplay policy lets us produce sound later.
  useEffect(() => {
    if (typeof window === "undefined") return;

    const win = window as Window & {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const Ctor = win.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) return;

    if (!audioContextRef.current) {
      try {
        audioContextRef.current = new Ctor();
      } catch {
        audioContextRef.current = null;
      }
    }

    const unlock = () => {
      const ctx = audioContextRef.current;
      if (ctx && ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
    };

    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);

    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const bumpAndBeep = useCallback(() => {
    setUnreadCount((prev) => {
      const next = prev + 1;
      lastCountRef.current = next;
      return next;
    });
    playBeep(audioContextRef.current);
  }, []);

  // Reconcile with the server count on navigation / refresh. If the server
  // count is higher than what we last saw (a new alert landed server-side),
  // treat it as an increase and beep; otherwise just sync silently.
  useEffect(() => {
    setUnreadCount((prev) => {
      if (initialCount === prev) return prev;
      if (initialCount > lastCountRef.current) {
        playBeep(audioContextRef.current);
      }
      lastCountRef.current = initialCount;
      return initialCount;
    });
  }, [initialCount]);

  // Subscribe to real-time alert events from the presence WebSocket.
  useEffect(() => {
    const unsubscribers = ALERT_EVENT_TYPES.map((type) =>
      subscribe(type, () => {
        bumpAndBeep();
      }),
    );
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
    };
  }, [subscribe, bumpAndBeep]);

  const value = useMemo<NotificationCenterValue>(
    () => ({ unreadCount }),
    [unreadCount],
  );

  return (
    <NotificationCenterContext.Provider value={value}>
      {children}
    </NotificationCenterContext.Provider>
  );
}

/**
 * Read the live unread count. Returns a fallback (the server-provided count)
 * when used outside the provider so header/sidebar never crash.
 */
export function useNotificationCount(fallback: number): number {
  const ctx = useContext(NotificationCenterContext);
  return ctx?.unreadCount ?? fallback;
}

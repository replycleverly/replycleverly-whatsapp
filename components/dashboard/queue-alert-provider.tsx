"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { useSelectedTeam } from "@/hooks/use-selected-team";
import { useWebSocket } from "@/contexts/websocket-context";
import { fetchQueueAlertSoundEnabled } from "@/lib/live-agents/actions";
import {
  alertedAtMs,
  pruneStaleWaits,
  queueAlertToastId,
  type QueueAlertFrame,
} from "@/lib/conversations/queue-alert";

const SOUND_URL = "/sounds/new-chat.wav";
const MUTE_STORAGE_KEY = "rc:queue-alert-muted";
/**
 * How long a waiting-customer toast stays up.
 *
 * Deliberately longer than the dispatcher's re-alert interval (2 min), so a
 * conversation that keeps waiting keeps ONE continuously-visible toast rather
 * than one that blinks out between nudges — and so the toast clears itself
 * shortly after the nudges stop (claimed, released, or timed out).
 */
const TOAST_DURATION_MS = 150_000;
/**
 * Gap between rings while somebody is waiting. A phone-like repeat rather than
 * a seamless drone: the alert has to survive being started in another tab and
 * still read as "someone is waiting", without becoming a noise an agent mutes
 * on reflex.
 */
const RING_INTERVAL_MS = 5_000;

type QueueAlertContextValue = {
  /** Whether the audible part of the alert is switched off for this browser. */
  muted: boolean;
  setMuted: (muted: boolean) => void;
  /** Play the alert sound once — used to preview it from the mute toggle. */
  preview: () => void;
  /**
   * Whether the BUSINESS has the alert sound switched on
   * (Settings → Live Agents). False silences every agent of that business.
   */
  soundEnabled: boolean;
  /** This customer has been taken — stop ringing for them right now. */
  silence: (conversationId: string) => void;
  /**
   * Re-read the business's switch. Called by the settings page the moment it
   * changes, so the header control and the ringing agree with it immediately
   * rather than at the next page load.
   */
  refreshSoundEnabled: () => Promise<void>;
};

const QueueAlertContext = createContext<QueueAlertContextValue | null>(null);

/**
 * Raises the alert when a conversation lands in the team's waiting queue: a
 * repeating sound plus a toast that jumps to the Unassigned inbox.
 *
 * Mounted app-wide (inside the dashboard shell) so an agent hears it wherever
 * they are in the dashboard, not only on the Conversations page.
 *
 * A waiting customer RINGS UNTIL SOMEBODY TAKES THEM. The ring repeats every
 * few seconds — the backend's 2-minute nudges are far too sparse to be an
 * alert on their own — and stops on the first of:
 *
 *   • `conversation_unqueued` — the chat worker says the wait is over (claimed
 *     by anyone, resolved, or timed out into a ticket). The prompt signal.
 *   • `silence(id)` — this agent claimed it here; no round trip needed.
 *   • staleness — no re-alert for ALERT_STALE_AFTER_MS, i.e. the nudges stopped
 *     and no unqueue frame reached us. The backstop, so a worker that predates
 *     the unqueue frame can still only ring for about three minutes.
 *   • the sound being switched off, per business or per browser.
 *
 * Several customers waiting at once are tracked separately but share one ring:
 * the point is "somebody is waiting", and two overlapping alert sounds are just
 * noise. The ringing stops when the LAST of them is taken.
 *
 * The two timestamps on the frame do different jobs:
 *   alerted_at   — this individual alert. Freshness is measured from it, so the
 *                  nudges are what keep a wait "live".
 *   escalated_at — the handover. The toast is keyed on the conversation, so
 *                  re-alerts refresh one toast rather than stacking new ones.
 *
 * The sound only ever fires on `conversation_queued`. An ordinary message in an
 * already-claimed conversation is a different frame entirely and is silent.
 *
 * Browsers refuse to play audio until the page has seen a real user gesture, so
 * the element is primed on the first click/keypress; without that the very
 * first alert of a session would silently do nothing.
 */
export function QueueAlertProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { subscribe } = useWebSocket();
  const { selectedTeamId } = useSelectedTeam();
  const router = useRouter();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const unlockedRef = useRef(false);
  /** Conversations still waiting, by id → the time of their latest alert. */
  const waitingRef = useRef<Map<string, number>>(new Map());
  const ringTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [muted, setMutedState] = useState(false);
  // Assume on until the business's setting is read: a customer asking for a
  // human is the one thing that should never be silently missed because a
  // lookup was still in flight.
  const [soundEnabled, setSoundEnabled] = useState(true);

  // Restore the per-browser preference before the first alert can arrive.
  useEffect(() => {
    try {
      setMutedState(window.localStorage.getItem(MUTE_STORAGE_KEY) === "1");
    } catch {
      // Private mode / storage disabled: fall back to sound on.
    }
  }, []);

  const refreshSoundEnabled = useCallback(async () => {
    if (!selectedTeamId) {
      setSoundEnabled(true);
      return;
    }
    try {
      setSoundEnabled(await fetchQueueAlertSoundEnabled(selectedTeamId));
    } catch {
      // Unreadable setting reads as ON — see the initial state above.
      setSoundEnabled(true);
    }
  }, [selectedTeamId]);

  /**
   * The business's switch: read on mount, on a change of business, and whenever
   * the tab comes back to the front.
   *
   * That last one is what keeps an already-open dashboard honest. The setting is
   * changed on another page (Settings → Live Agents) and by other people, and
   * this provider is mounted for the whole session — without the re-read, an
   * agent who left their inbox open would keep ringing after the business
   * switched the alert off, until they reloaded.
   */
  useEffect(() => {
    void refreshSoundEnabled();

    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshSoundEnabled();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refreshSoundEnabled]);

  const setMuted = useCallback((next: boolean) => {
    setMutedState(next);
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Preference just won't persist; the toggle still works this session.
    }
  }, []);

  useEffect(() => {
    const audio = new Audio(SOUND_URL);
    audio.preload = "auto";
    audioRef.current = audio;

    // Autoplay unlock: play-and-immediately-pause a muted element during a real
    // gesture marks it as user-activated for the rest of the session.
    const unlock = () => {
      if (unlockedRef.current) return;
      unlockedRef.current = true;
      const previousVolume = audio.volume;
      audio.volume = 0;
      void audio
        .play()
        .then(() => {
          audio.pause();
          audio.currentTime = 0;
          audio.volume = previousVolume;
        })
        .catch(() => {
          audio.volume = previousVolume;
        });
    };

    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });

    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      audioRef.current = null;
    };
  }, []);

  const play = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    void audio.play().catch(() => {
      // Blocked (no gesture yet) — the toast still tells them, silently.
    });
  }, []);

  const preview = useCallback(() => {
    unlockedRef.current = true;
    play();
  }, [play]);

  const stopRinging = useCallback(() => {
    if (ringTimerRef.current === null) return;
    clearInterval(ringTimerRef.current);
    ringTimerRef.current = null;
  }, []);

  /**
   * Drop waits whose nudges have stopped (see ALERT_STALE_AFTER_MS) and clear
   * their toasts. Returns true while any wait is still live.
   */
  const pruneStale = useCallback(() => {
    for (const conversationId of pruneStaleWaits(
      waitingRef.current,
      Date.now(),
    )) {
      toast.dismiss(queueAlertToastId(conversationId));
    }
    return waitingRef.current.size > 0;
  }, []);

  /**
   * Ring now and keep ringing while anybody is waiting. Idempotent — a second
   * customer joining the queue does not start a second, overlapping ring.
   */
  const startRinging = useCallback(() => {
    play();
    if (ringTimerRef.current !== null) return;
    ringTimerRef.current = setInterval(() => {
      if (!pruneStale()) {
        stopRinging();
        return;
      }
      play();
    }, RING_INTERVAL_MS);
  }, [play, pruneStale, stopRinging]);

  /**
   * This conversation is no longer waiting. Called for the claim made in this
   * browser and for the worker's `conversation_unqueued` frame — whichever
   * arrives first; the second is then a no-op.
   */
  const silence = useCallback(
    (conversationId: string) => {
      if (!conversationId) return;
      waitingRef.current.delete(conversationId);
      toast.dismiss(queueAlertToastId(conversationId));
      if (waitingRef.current.size === 0) stopRinging();
    },
    [stopRinging],
  );

  // Sound switched off (either switch) → stop mid-ring rather than at the next
  // tick. The waits themselves are kept: the toasts stay, and turning the sound
  // back on while someone is still waiting rings again on the next nudge.
  useEffect(() => {
    if (muted || !soundEnabled) stopRinging();
  }, [muted, soundEnabled, stopRinging]);

  // Leaving the dashboard must not leave a timer ringing.
  useEffect(() => stopRinging, [stopRinging]);

  useEffect(() => {
    const unsubscribeQueued = subscribe("conversation_queued", (payload) => {
      const data = (payload ?? {}) as QueueAlertFrame & { reason?: string };
      const conversationId = data.convId;
      if (!conversationId) return;

      // Freshness comes from the alert's own timestamp when it has one, so a
      // frame replayed on reconnect cannot make a long-dead wait look live.
      waitingRef.current.set(conversationId, alertedAtMs(data, Date.now()));

      if (!muted && soundEnabled) startRinging();

      // Same id every time for this conversation: a re-alert updates the toast
      // in place, and claiming it dismisses this exact toast.
      toast("A customer is waiting for an agent", {
        id: queueAlertToastId(conversationId),
        duration: TOAST_DURATION_MS,
        description: data.reason ?? "Claim the conversation to take it.",
        action: {
          label: "Open",
          onClick: () =>
            router.push(
              `/dashboard/conversations/all?view=unassigned&conversation=${encodeURIComponent(conversationId)}`,
            ),
        },
      });
    });

    // The wait is over for everyone: another agent claimed it, it was resolved,
    // or it timed out into a ticket. Sent by the chat worker's dispatcher.
    const unsubscribeUnqueued = subscribe("conversation_unqueued", (payload) => {
      const data = (payload ?? {}) as { convId?: string };
      if (data.convId) silence(data.convId);
    });

    return () => {
      unsubscribeQueued();
      unsubscribeUnqueued();
    };
  }, [muted, router, silence, soundEnabled, startRinging, subscribe]);

  return (
    <QueueAlertContext.Provider
      value={{
        muted,
        setMuted,
        preview,
        soundEnabled,
        silence,
        refreshSoundEnabled,
      }}
    >
      {children}
    </QueueAlertContext.Provider>
  );
}

/** Null outside the dashboard shell — callers should render nothing then. */
export function useQueueAlert(): QueueAlertContextValue | null {
  return useContext(QueueAlertContext);
}

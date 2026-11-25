"use client";

import { useEffect, useState } from "react";

interface PublicAnnouncement {
  id: string;
  type: "BANNER" | "FLASH";
  title: string | null;
  body: string | null;
  imageUrl: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
  bgColor: string | null;
  dismissible: boolean;
  endsAt: string | null;
}

/** Live HH:MM:SS countdown to a target time. Hides itself once elapsed. */
function Countdown({ endsAt }: { endsAt: string }) {
  const [left, setLeft] = useState(
    () => new Date(endsAt).getTime() - Date.now(),
  );
  useEffect(() => {
    const t = setInterval(
      () => setLeft(new Date(endsAt).getTime() - Date.now()),
      1000,
    );
    return () => clearInterval(t);
  }, [endsAt]);
  if (left <= 0) return null;
  const s = Math.floor(left / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pill =
    "rounded bg-white/20 px-1.5 py-0.5 text-xs font-bold tabular-nums";
  return (
    <span className="ml-1 inline-flex items-center gap-1">
      <span className="text-[11px] font-semibold uppercase opacity-80">
        Ends in
      </span>
      {d > 0 && <span className={pill}>{d}d</span>}
      <span className={pill}>{String(h).padStart(2, "0")}h</span>
      <span className={pill}>{String(m).padStart(2, "0")}m</span>
      <span className={pill}>{String(sec).padStart(2, "0")}s</span>
    </span>
  );
}

function dismissed(id: string): boolean {
  try {
    return localStorage.getItem(`rc_ann_dismissed_${id}`) === "1";
  } catch {
    return false;
  }
}
function markDismissed(id: string) {
  try {
    localStorage.setItem(`rc_ann_dismissed_${id}`, "1");
  } catch {
    /* ignore */
  }
}

/**
 * Fetches the live announcement(s) from /api/announcements and renders the
 * top banner and/or flash popup inside the app. Dismissals persist per
 * announcement id in localStorage.
 */
export function AnnouncementDisplay() {
  const [banner, setBanner] = useState<PublicAnnouncement | null>(null);
  const [flash, setFlash] = useState<PublicAnnouncement | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/announcements")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return;
        if (d.banner && !dismissed(d.banner.id)) setBanner(d.banner);
        if (d.flash && !dismissed(d.flash.id)) setFlash(d.flash);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <>
      {banner && (
        <div
          className="relative flex items-center justify-center gap-3 px-4 py-2 text-center text-sm font-medium text-white"
          style={{ background: banner.bgColor || "#2563eb" }}
        >
          <span>
            {banner.title}
            {banner.title && banner.body ? " — " : ""}
            {banner.body}
          </span>
          {banner.endsAt && <Countdown endsAt={banner.endsAt} />}
          {banner.linkUrl && (
            <a
              href={banner.linkUrl}
              className="rounded bg-white/20 px-2 py-0.5 text-xs font-semibold hover:bg-white/30"
            >
              {banner.linkLabel || "Learn more"}
            </a>
          )}
          {banner.dismissible && (
            <button
              aria-label="Dismiss"
              onClick={() => {
                markDismissed(banner.id);
                setBanner(null);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-white/80 hover:text-white"
            >
              ✕
            </button>
          )}
        </div>
      )}

      {flash && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (flash.dismissible) {
              markDismissed(flash.id);
              setFlash(null);
            }
          }}
        >
          <div
            className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {flash.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={flash.imageUrl}
                alt=""
                className="h-36 w-full object-cover"
              />
            )}
            <div className="p-5 text-center">
              {flash.title && (
                <div className="text-lg font-bold text-gray-900">
                  {flash.title}
                </div>
              )}
              {flash.body && (
                <p className="mt-2 text-sm text-gray-600">{flash.body}</p>
              )}
              <div className="mt-4 flex flex-col gap-2">
                {flash.linkUrl && (
                  <a
                    href={flash.linkUrl}
                    className="rounded-lg px-4 py-2 text-sm font-semibold text-white"
                    style={{ background: flash.bgColor || "#2563eb" }}
                  >
                    {flash.linkLabel || "Learn more"}
                  </a>
                )}
                {flash.dismissible && (
                  <button
                    onClick={() => {
                      markDismissed(flash.id);
                      setFlash(null);
                    }}
                    className="text-xs font-medium text-gray-500 hover:text-gray-700"
                  >
                    No thanks
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

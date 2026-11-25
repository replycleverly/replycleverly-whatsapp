"use client";

import { useEffect, useState } from "react";

type ChatWidgetTesterProps = {
  /** chatbot_scripts.widget_token — the identifier the live embed loads with. */
  widgetToken: string;
  /** CDN URL of the built widget bundle (script.js). */
  widgetCdnUrl: string;
};

type LoadState = "loading" | "ready" | "error";

/**
 * Loads the REAL embeddable widget exactly as a tenant's website would: it sets
 * `window.ReplyCleverly = { token }` and injects the CDN `script.js`, which then
 * fetches this business's config by that token and mounts its own launcher/iframe
 * into the document. This is the same bootstrap the production embed snippet uses
 * (components/ai-agent/steps/step-deployment.tsx) — not the static mockup preview.
 *
 * On unmount we tear everything the widget injected back down (script tag, global,
 * and any nodes it appended) so re-navigating or switching widgets starts clean.
 */
export function ChatWidgetTester({
  widgetToken,
  widgetCdnUrl,
}: ChatWidgetTesterProps) {
  const [state, setState] = useState<LoadState>("loading");

  useEffect(() => {
    // Snapshot the body's children so we can remove whatever the widget appends.
    const preexisting = new Set(Array.from(document.body.children));

    // The widget reads its token off this global at boot.
    (window as unknown as { ReplyCleverly?: { token: string } }).ReplyCleverly = {
      token: widgetToken,
    };

    const script = document.createElement("script");
    // Cache-bust the bundle for the test page only: this page exists to verify
    // the LATEST deployed build, so we never want the browser/CDN edge serving a
    // stale copy (max-age=300 + stale-while-revalidate=1w on the R2 object). A
    // per-mount timestamp forces a fresh fetch. Do NOT copy this onto the
    // customer embed (step-deployment.tsx): that loads on every visitor page
    // view and a random param there would defeat the CDN cache entirely.
    const cacheBuster = `${widgetCdnUrl.includes("?") ? "&" : "?"}t=${Date.now()}`;
    script.src = `${widgetCdnUrl}${cacheBuster}`;
    script.async = true;
    script.dataset.rcWidgetTester = "true";
    script.addEventListener("load", () => setState("ready"));
    script.addEventListener("error", () => setState("error"));
    document.body.appendChild(script);

    return () => {
      script.remove();
      delete (window as unknown as { ReplyCleverly?: unknown }).ReplyCleverly;
      // Remove any nodes the widget mounted onto <body> during this session.
      for (const node of Array.from(document.body.children)) {
        if (!preexisting.has(node)) {
          node.remove();
        }
      }
    };
    // Re-bootstrap when the target widget changes.
  }, [widgetToken, widgetCdnUrl]);

  if (state === "error") {
    return (
      <div className="rounded-[12px] border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        The widget bundle failed to load from{" "}
        <code className="break-all">{widgetCdnUrl}</code>. Check that the CDN is
        reachable from this environment.
      </div>
    );
  }

  return (
    <div className="rounded-[12px] border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
      {state === "loading"
        ? "Loading the live widget…"
        : "Live widget loaded. Look for the chat launcher in the corner of this page."}
    </div>
  );
}

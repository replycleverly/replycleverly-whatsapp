import Link from "next/link";
import { ArrowLeft, MessageSquareDashed } from "lucide-react";

import { ChatWidgetTester } from "@/components/ai-agent/chat-widget-tester";
import { requireRoutePermission } from "@/lib/access/route-guard";
import {
  resolveWidgetTesterContext,
  WIDGET_CDN_URL,
} from "@/lib/ai-agent/widget-tester";

/** Shown when the team/widget pair is out of scope or doesn't exist. Kept vague
 *  so nothing leaks about other tenants' widgets. */
function WidgetNotFound() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <Link
        href="/dashboard/ai-agent"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Back to AI Agent
      </Link>

      <div className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-card px-6 py-16 text-center text-foreground shadow-sm">
        <div className="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <MessageSquareDashed className="size-7" aria-hidden />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-semibold">Widget not found</h1>
          <p className="mx-auto max-w-md text-sm text-muted-foreground">
            We couldn&apos;t find a chat widget for this business. The link may
            be incorrect, or the widget may belong to another business.
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * Chat widget test harness — `/dashboard/chat-widget/<team_id>/<widget_id>`.
 * Loads the REAL embeddable widget by its token, exactly as a tenant's website
 * would, so it can be exercised end-to-end (launcher, escalation, live agents)
 * rather than viewed as a static appearance mockup.
 */
export default async function ChatWidgetTestPage({
  params,
}: {
  params: Promise<{ teamId: string; widgetId: string }>;
}) {
  await requireRoutePermission("/dashboard/chat-widget");

  const { teamId, widgetId } = await params;
  const context = await resolveWidgetTesterContext(teamId, widgetId);
  if (!context) {
    return <WidgetNotFound />;
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          href="/dashboard/ai-agent"
          className="inline-flex w-fit items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to AI Agent
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-bold text-foreground">
              Chat Widget Test Page
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Loads the live widget for{" "}
              <span className="font-medium text-foreground">
                {context.businessName}
              </span>{" "}
              exactly as it runs on your website.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
              context.isActive
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
                : "border-border bg-muted text-muted-foreground"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                context.isActive ? "bg-emerald-500" : "bg-muted-foreground"
              }`}
              aria-hidden
            />
            {context.isActive ? "Active" : "Inactive"}
          </span>
        </div>
      </div>

      <dl className="grid gap-3 rounded-[16px] border border-border bg-card p-4 text-sm sm:grid-cols-2">
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs uppercase tracking-wide text-muted-foreground">
            Widget
          </dt>
          <dd className="font-medium text-foreground">{context.widgetName}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs uppercase tracking-wide text-muted-foreground">
            Team ID
          </dt>
          <dd className="break-all font-mono text-xs text-foreground">
            {context.teamId}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs uppercase tracking-wide text-muted-foreground">
            Widget ID
          </dt>
          <dd className="break-all font-mono text-xs text-foreground">
            {context.widgetId}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs uppercase tracking-wide text-muted-foreground">
            Widget token
          </dt>
          <dd className="break-all font-mono text-xs text-foreground">
            {context.widgetToken}
          </dd>
        </div>
      </dl>

      <ChatWidgetTester
        widgetToken={context.widgetToken}
        widgetCdnUrl={WIDGET_CDN_URL}
      />

      {/* A neutral "page body" so the floating widget has a realistic surface to
          mount over, mirroring how it appears on a real tenant site. */}
      <div className="rounded-[16px] border border-dashed border-border bg-muted/20 px-6 py-16 text-center">
        <p className="text-sm text-muted-foreground">
          This area simulates your website. The chat widget mounts itself into
          the page — use the launcher in the corner to start a test conversation.
        </p>
      </div>
    </div>
  );
}

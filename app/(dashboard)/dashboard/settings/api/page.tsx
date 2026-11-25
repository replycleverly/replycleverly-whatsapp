import { headers } from "next/headers";

import { ApiWebhooksSection } from "@/components/dashboard/integrations/api-webhooks-section";
import { BookingApiReference } from "@/components/dashboard/integrations/booking-api-reference";
import { getApiSettings } from "@/lib/integrations/api-config";
import { resolvePlanLock } from "@/components/dashboard/integrations/plan-lock";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { requireRoutePermission } from "@/lib/access/route-guard";

/** The origin the examples should call — this deployment, as the browser sees it. */
async function resolveBaseUrl(): Promise<string> {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return "";
  const proto =
    h.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function ApiSettingsPage() {
  await requireRoutePermission("/dashboard/settings/api");

  const [apiSettings, baseUrl, plan] = await Promise.all([
    getApiSettings(),
    resolveBaseUrl(),
    fetchCurrentPlanFeatures(),
  ]);
  // Plan gates: API keys + external connections (features.apiIntegrations) and
  // webhooks (features.webhooks) are separate entitlements.
  const apiLock = resolvePlanLock(plan, "apiIntegrations");
  const webhooksLock = resolvePlanLock(plan, "webhooks");

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <div>
        <h2 className="mb-1 text-lg font-semibold">API &amp; Webhooks</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Connect ReplyCleverly to your own systems and other tools, in both
          directions.
        </p>
        <ApiWebhooksSection
          settings={apiSettings}
          apiLock={apiLock}
          webhooksLock={webhooksLock}
        />
      </div>
      <BookingApiReference baseUrl={baseUrl} teamName={apiSettings.teamName} />
    </div>
  );
}

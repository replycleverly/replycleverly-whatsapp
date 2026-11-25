import { IdentityVerificationSection } from "@/components/dashboard/integrations/identity-verification-section";
import { IntegrationsPageContent } from "@/components/dashboard/integrations/integrations-page-content";
import {
  getIntegrationCatalog,
  getReviewChannelCatalog,
} from "@/lib/integrations/catalog";
import { getEmailIngestDomain } from "@/lib/integrations/ingest-auth";
import { getIntegrationsStatus } from "@/lib/integrations/queries";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function IntegrationsSettingsPage() {
  await requireRoutePermission("/dashboard/settings/integrations");

  const [catalog, reviewChannels, status, plan] = await Promise.all([
    getIntegrationCatalog(),
    getReviewChannelCatalog(),
    getIntegrationsStatus(),
    fetchCurrentPlanFeatures(),
  ]);
  return (
    <div className="space-y-8">
      <IntegrationsPageContent
        catalog={catalog}
        reviewChannels={reviewChannels}
        status={status}
        plan={plan}
        emailIngestDomain={getEmailIngestDomain()}
      />
      <div className="mx-auto w-full max-w-5xl border-t border-border pt-8">
        <h2 className="mb-1 text-lg font-semibold">Widget identity</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Verify logged-in visitors from your website inside the chat widget.
        </p>
        <IdentityVerificationSection />
      </div>
    </div>
  );
}

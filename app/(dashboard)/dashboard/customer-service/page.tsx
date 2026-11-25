import { CustomerServicePageContent } from "@/components/customer-service/customer-service-page-content";
import { PlanLockedSection } from "@/components/dashboard/integrations/plan-locked-section";
import { resolvePlanLock } from "@/components/dashboard/integrations/plan-lock";
import { fetchCurrentPlanFeatures } from "@/lib/plans/features";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function CustomerServicePage() {
  await requireRoutePermission("/dashboard/customer-service");

  // Plan gate: AI Setup → Customer Service (ai_customer_service_enabled).
  const plan = await fetchCurrentPlanFeatures();
  const setupLock = resolvePlanLock(plan, "aiCustomerService");
  if (setupLock.locked) {
    return (
      <PlanLockedSection
        heading="Customer Service"
        subheading="Set up your AI customer service agent."
        title="AI Customer Service setup is not included in your plan"
        body="Configure how your AI agent handles customer conversations — tone, escalation, channels, and more. Upgrade to unlock AI Setup."
        minPlanLabel={setupLock.minPlanLabel}
      />
    );
  }

  return <CustomerServicePageContent />;
}

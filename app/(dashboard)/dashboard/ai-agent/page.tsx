import { AiAgentPageContent } from "@/components/ai-agent/ai-agent-page-content";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function AiAgentPage() {
  await requireRoutePermission("/dashboard/ai-agent");

  return <AiAgentPageContent />;
}

"use client";

import { KnowledgeBaseTabs } from "@/components/ai-agent/knowledge-base-tabs";
import type { KnowledgeBaseTab } from "@/lib/ai-agent/types";
import type { KnowledgeBaseEntitlements } from "@/lib/plans/entitlements";

export type StepKnowledgeBaseProps = {
  teamId: string;
  planId: string;
  kbEntitlements: KnowledgeBaseEntitlements;
  knowledgeBaseTab: KnowledgeBaseTab;
  setKnowledgeBaseTab: (tab: KnowledgeBaseTab) => void;
};

/** Wizard step 3 — knowledge base training. */
export function StepKnowledgeBase(props: StepKnowledgeBaseProps) {
  const {
    teamId,
    planId,
    kbEntitlements,
    knowledgeBaseTab,
    setKnowledgeBaseTab,
  } = props;

  return (
          <>
            <div className="biz-step-title">Knowledge Base</div>
            <p className="biz-step-desc">
              Train your AI with everything it needs to serve your customers:
              documents, FAQs, links, CTAs, images, and offers.
            </p>
            <KnowledgeBaseTabs
              teamId={teamId}
              planId={planId}
              kbEntitlements={kbEntitlements}
              knowledgeBaseTab={knowledgeBaseTab}
              onKnowledgeBaseTabChange={setKnowledgeBaseTab}
            />
          </>
  );
}

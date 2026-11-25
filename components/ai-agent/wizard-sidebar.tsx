"use client";

import { WIZARD_STEPS } from "@/lib/ai-agent/constants";
import { cn } from "@/lib/utils";

type WizardSidebarProps = {
  currentStep: number;
  completedSteps: number[];
  agentName: string;
  onStepSelect: (step: number) => void;
};

export function WizardSidebar({
  currentStep,
  completedSteps,
  agentName,
  onStepSelect,
}: WizardSidebarProps) {
  return (
    <div className="biz-steps-panel">
      <div className="biz-agent-info">
        <div className="biz-agent-name-text">{agentName || "My AI Agent"}</div>
        <div className="biz-agent-status">
          <span className="biz-agent-dot" /> Editing · AI Agent
        </div>
      </div>
      <div className="biz-steps-label">SETUP STEPS</div>
      {WIZARD_STEPS.map((step) => {
        const isActive = currentStep === step.id;
        const isCompleted = completedSteps.includes(step.id) && !isActive;

        return (
          <button
            key={step.id}
            type="button"
            className={cn(
              "biz-step-item",
              isActive && "active",
              isCompleted && "completed",
            )}
            onClick={() => onStepSelect(step.id)}
            aria-current={isActive ? "step" : undefined}
          >
            <div className="biz-step-num">{step.id}</div>
            <span className="font-bold">{step.label}</span>
          </button>
        );
      })}
    </div>
  );
}

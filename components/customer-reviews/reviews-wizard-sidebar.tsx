"use client";

import { REVIEW_WIZARD_STEPS } from "@/components/customer-reviews/constants";

type ReviewsWizardSidebarProps = {
  currentStep: number;
  completedSteps: number[];
  onStepSelect: (step: number) => void;
};

export function ReviewsWizardSidebar({
  currentStep,
  completedSteps,
  onStepSelect,
}: ReviewsWizardSidebarProps) {
  return (
    <div className="biz-steps-panel">
      <div className="biz-agent-info">
        <div className="biz-agent-name-text">Customer Reviews</div>
        <div className="biz-agent-status">
          <span className="biz-agent-dot" /> Setup Wizard
        </div>
      </div>
      <div className="biz-steps-label">SETUP STEPS</div>
      {REVIEW_WIZARD_STEPS.map((step) => {
        const isActive = currentStep === step.id;
        const isCompleted = completedSteps.includes(step.id);
        return (
          <div
            key={step.id}
            role="button"
            tabIndex={0}
            onClick={() => onStepSelect(step.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onStepSelect(step.id);
              }
            }}
            className={
              isActive
                ? "biz-step-item active"
                : isCompleted
                  ? "biz-step-item completed"
                  : "biz-step-item"
            }
            aria-current={isActive ? "step" : undefined}
          >
            <div className="biz-step-num">{step.id}</div>
            <span>{step.label}</span>
          </div>
        );
      })}
    </div>
  );
}

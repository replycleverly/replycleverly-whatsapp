"use client";

import { CUSTOMER_SERVICE_WIZARD_STEPS } from "@/lib/customer-service/types";

type WizardSidebarProps = {
  currentStep: number;
  completedSteps: number[];
  onStepSelect: (step: number) => void;
};

export function CustomerServiceWizardSidebar({
  currentStep,
  completedSteps,
  onStepSelect,
}: WizardSidebarProps) {
  return (
    <div className="biz-steps-panel">
      <div className="biz-agent-info">
        <div className="biz-agent-name-text">Customer Service</div>
        <div className="biz-agent-status">
          <span className="biz-agent-dot" style={{ background: "#22C55E" }} />{" "}
          Setup Wizard
        </div>
      </div>
      <div className="biz-steps-label">SETUP STEPS</div>
      {CUSTOMER_SERVICE_WIZARD_STEPS.map((step) => {
        const isActive = currentStep === step.id;
        const isCompleted =
          completedSteps.includes(step.id) && !isActive;
        const classes = [
          "biz-step-item",
          isActive ? "active" : "",
          isCompleted ? "completed" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={step.id}
            type="button"
            className={classes}
            onClick={() => onStepSelect(step.id)}
            aria-current={isActive ? "step" : undefined}
          >
            <div className="biz-step-num">{step.id}</div>
            <span>{step.label}</span>
          </button>
        );
      })}
    </div>
  );
}

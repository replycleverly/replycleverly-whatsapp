"use client";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Badge } from "@/components/ui/badge";
import { WIZARD_STEPS } from "@/lib/ai-agent/constants";

type StepHeaderProps = {
  currentStep: number;
};

export function StepHeader({ currentStep }: StepHeaderProps) {
  const step = WIZARD_STEPS.find((entry) => entry.id === currentStep);
  const stepLabel = step?.label ?? "Setup";

  return (
    <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-2">
        <Breadcrumb>
          <BreadcrumbList className="flex-nowrap gap-1.5 text-sm">
            <BreadcrumbItem>
              <span className="font-medium text-muted-foreground">AI Agent</span>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="truncate font-display text-sm font-semibold text-foreground sm:text-base">
                {stepLabel}
              </BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <p className="text-sm text-muted-foreground">
          Configure your AI agent settings for this step.
        </p>
      </div>
      <Badge
        variant="secondary"
        className="w-fit shrink-0 rounded-full px-3 py-1 text-xs font-semibold"
      >
        Step {currentStep} of {WIZARD_STEPS.length}
      </Badge>
    </div>
  );
}

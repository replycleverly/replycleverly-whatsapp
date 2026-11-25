"use client";

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Loader2,
  Rocket,
  Save,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { StepEmailTemplates } from "@/components/customer-service/step-email-templates";
import { StepGeneral } from "@/components/customer-service/step-general";
import { StepTicketFields } from "@/components/customer-service/step-ticket-fields";
import { StepTriggersAlerts } from "@/components/customer-service/step-triggers-alerts";
import { CustomerServiceWizardSidebar } from "@/components/customer-service/wizard-sidebar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import {
  type CustomerServiceConfig,
  defaultCustomerServiceConfig,
} from "@/lib/ai-setup/types";
import {
  fetchCustomerServiceConfig,
  saveCustomerServiceWizardConfig,
} from "@/lib/customer-service/actions";
import {
  CUSTOMER_SERVICE_WIZARD_STEPS,
  isCustomerServiceConfigError,
} from "@/lib/customer-service/types";

type CustomerServiceWizardProps = {
  teamId: string | null;
};

export function CustomerServiceWizard({ teamId }: CustomerServiceWizardProps) {
  const { isOrgLevel } = useSelectedTeam();

  const [config, setConfig] = useState<CustomerServiceConfig>(
    defaultCustomerServiceConfig(),
  );
  // The last persisted config. Compared against `config` to detect unsaved
  // edits so we can block step navigation until the user saves.
  const [savedConfig, setSavedConfig] = useState<CustomerServiceConfig>(
    defaultCustomerServiceConfig(),
  );
  // Gates the "Email my team" section in step 1 — team alerts go over the
  // business's own SMTP, so there is nothing to enable until it exists.
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    denied?: boolean;
  } | null>(null);

  const [currentStep, setCurrentStep] = useState(1);
  const [completedSteps, setCompletedSteps] = useState<number[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const loadConfig = useCallback(async (activeTeamId: string) => {
    setIsLoading(true);
    setLoadError(null);

    const result = await fetchCustomerServiceConfig(activeTeamId);

    if (isCustomerServiceConfigError(result)) {
      setLoadError({ message: result.message, denied: result.denied });
      setIsLoading(false);
      return;
    }

    setConfig(result.config);
    setSavedConfig(result.config);
    setSmtpConfigured(result.smtpConfigured);
    setIsLoading(false);
  }, []);

  // True whenever the form holds edits that haven't been persisted yet.
  const isDirty = useMemo(
    () => JSON.stringify(config) !== JSON.stringify(savedConfig),
    [config, savedConfig],
  );

  useEffect(() => {
    if (!teamId) {
      setLoadError(null);
      setIsLoading(false);
      return;
    }
    void loadConfig(teamId);
  }, [teamId, loadConfig]);

  function goToStep(step: number) {
    if (step >= 1 && step <= CUSTOMER_SERVICE_WIZARD_STEPS.length) {
      setCurrentStep(step);
    }
  }

  /**
   * Navigation entry point that guards against losing unsaved edits. If the
   * form is dirty we keep the user on the current step and prompt them to save
   * first — nothing moves until they press Save.
   */
  function requestStepChange(step: number) {
    if (step === currentStep) return;
    if (isDirty) {
      toast.error("You have unsaved changes. Save them before leaving this step.");
      return;
    }
    goToStep(step);
  }

  function markStepCompleted(step: number) {
    setCompletedSteps((current) =>
      current.includes(step) ? current : [...current, step],
    );
  }

  function handleNext() {
    if (isDirty) {
      toast.error("You have unsaved changes. Save them before moving on.");
      return;
    }
    markStepCompleted(currentStep);
    goToStep(Math.min(currentStep + 1, CUSTOMER_SERVICE_WIZARD_STEPS.length));
  }

  function handlePrevious() {
    requestStepChange(Math.max(currentStep - 1, 1));
  }

  async function handleSave() {
    if (!teamId) return;

    setIsSaving(true);
    // Snapshot what we're persisting so the dirty check clears even if the
    // user keeps editing while the request is in flight.
    const persisted = config;
    // Post-chat CSAT and the after-chat follow-up ladder are owned by AI Agent
    // → Data Collection now. They still live in this config blob, so leave them
    // out of the payload rather than writing back the copy this wizard happened
    // to load.
    const payload: Omit<CustomerServiceConfig, "csat" | "followUp"> = {
      triggersAlerts: persisted.triggersAlerts,
      general: persisted.general,
      ticketFields: persisted.ticketFields,
      ticketConfig: persisted.ticketConfig,
      emailTemplates: persisted.emailTemplates,
    };
    const result = await saveCustomerServiceWizardConfig(teamId, payload);
    setIsSaving(false);

    if ("error" in result) {
      toast.error(result.error);
      return;
    }

    setSavedConfig(persisted);
    markStepCompleted(currentStep);
    toast.success(result.success);
  }

  function renderStepContent() {
    switch (currentStep) {
      case 1:
        return (
          <StepTriggersAlerts
            value={config.triggersAlerts}
            onChange={(triggersAlerts) =>
              setConfig((current) => ({ ...current, triggersAlerts }))
            }
            smtpConfigured={smtpConfigured}
          />
        );
      case 2:
        return (
          <StepGeneral
            teamId={teamId}
            value={config.general}
            onChange={(general) =>
              setConfig((current) => ({ ...current, general }))
            }
            ticketConfig={config.ticketConfig}
            onTicketConfigChange={(ticketConfig) =>
              setConfig((current) => ({ ...current, ticketConfig }))
            }
          />
        );
      case 3:
        return teamId ? (
          <StepTicketFields
            value={config.ticketFields}
            onChange={(ticketFields) =>
              setConfig((current) => ({ ...current, ticketFields }))
            }
            teamId={teamId}
          />
        ) : null;
      case 4:
        return (
          <StepEmailTemplates
            value={config.emailTemplates}
            onChange={(emailTemplates) =>
              setConfig((current) => ({ ...current, emailTemplates }))
            }
          />
        );
      default:
        return null;
    }
  }

  if (!teamId) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-dashed border-border bg-surface-hover/40 px-6 py-14 text-center">
        <Building2 className="size-10 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium text-foreground">No team selected</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          {isOrgLevel
            ? "Select a business from the header to configure customer service."
            : "Your team context could not be resolved."}
        </p>
      </div>
    );
  }

  if (loadError) {
    return (
      <Alert
        variant={loadError.denied ? "default" : "destructive"}
        className="rounded-[20px]"
      >
        <AlertCircle aria-hidden />
        <AlertTitle>
          {loadError.denied ? "Access denied" : "Unable to load settings"}
        </AlertTitle>
        <AlertDescription>{loadError.message}</AlertDescription>
      </Alert>
    );
  }

  const currentLabel =
    CUSTOMER_SERVICE_WIZARD_STEPS.find((step) => step.id === currentStep)
      ?.label ?? "Setup";
  const isFirstStep = currentStep === 1;
  const isLastStep = currentStep === CUSTOMER_SERVICE_WIZARD_STEPS.length;

  return (
    <div className="flex h-full w-full overflow-hidden">
      <div className="biz-wizard">
        {/* Left: step sidebar (desktop) */}
        <aside className="hidden md:flex">
          <CustomerServiceWizardSidebar
            currentStep={currentStep}
            completedSteps={completedSteps}
            onStepSelect={requestStepChange}
          />
        </aside>

        {/* Center: main content */}
        <div className="biz-main">
          <div className="biz-topbar">
            {/* Mobile step picker */}
            <div className="md:hidden">
              <Select
                value={String(currentStep)}
                onValueChange={(value) => requestStepChange(Number(value))}
              >
                <SelectTrigger className="dashboard-input h-9 w-[200px]">
                  <SelectValue placeholder="Select step" />
                </SelectTrigger>
                <SelectContent>
                  {CUSTOMER_SERVICE_WIZARD_STEPS.map((step) => (
                    <SelectItem key={step.id} value={String(step.id)}>
                      Step {step.id}: {step.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="biz-breadcrumb hidden md:block">
              Customer Service{" "}
              <span style={{ color: "var(--text-dim)", margin: "0 4px" }}>
                ›
              </span>{" "}
              <b>{currentLabel}</b>
            </div>
            <div className="biz-step-indicator">
              ● Step {currentStep} of {CUSTOMER_SERVICE_WIZARD_STEPS.length}
            </div>
          </div>

          <div className="biz-content-scroll">
            {isLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Loading settings...
              </div>
            ) : (
              <>
                {renderStepContent()}

                <div className="biz-step-nav">
                  {isFirstStep ? (
                    <div />
                  ) : (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={handlePrevious}
                    >
                      <ArrowLeft className="size-3.5" aria-hidden />
                      {
                        CUSTOMER_SERVICE_WIZARD_STEPS.find(
                          (step) => step.id === currentStep - 1,
                        )?.label
                      }
                    </button>
                  )}

                  <div className="biz-nav-dots">
                    {CUSTOMER_SERVICE_WIZARD_STEPS.map((step) => (
                      <span
                        key={step.id}
                        className={
                          step.id === currentStep
                            ? "biz-dot-nav active"
                            : "biz-dot-nav"
                        }
                      />
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleSave()}
                      disabled={!teamId || isLoading || isSaving}
                    >
                      {isSaving ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Save className="size-3.5" aria-hidden />
                      )}
                      Save
                    </button>
                    {isLastStep ? (
                      <button
                        type="button"
                        className="btn-accent"
                        onClick={() => void handleSave()}
                        disabled={!teamId || isLoading || isSaving}
                      >
                        <Rocket className="size-3.5" aria-hidden /> Activate
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-accent"
                        onClick={handleNext}
                      >
                        {
                          CUSTOMER_SERVICE_WIZARD_STEPS.find(
                            (step) => step.id === currentStep + 1,
                          )?.label
                        }
                        <ArrowRight className="size-3.5" aria-hidden />
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

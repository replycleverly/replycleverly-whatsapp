"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  REVIEW_WIZARD_STEPS,
  type ChannelSource,
  type GatedReviewChannel,
} from "@/components/customer-reviews/constants";
import { ReviewsWizardSidebar } from "@/components/customer-reviews/reviews-wizard-sidebar";
import {
  StepChannels,
  type ChannelState,
} from "@/components/customer-reviews/step-channels";
import { StepReplyTemplates } from "@/components/customer-reviews/step-reply-templates";
import { StepSetupRules } from "@/components/customer-reviews/step-setup-rules";
import {
  fetchReviewsConfig,
  saveReviewChannelAction,
  saveReviewsConfigAction,
} from "@/lib/reviews/reviews-config-actions";
import { defaultReviewsConfig, type ReviewsConfig } from "@/lib/ai-setup/types";
import { useSelectedTeam } from "@/hooks/use-selected-team";

type CustomerReviewsWizardProps = {
  teamId: string | null;
  /** Review platforms (category 'review'), plan gates already resolved. */
  catalog: GatedReviewChannel[];
};

function emptyChannels(
  catalog: GatedReviewChannel[],
): Record<ChannelSource, ChannelState> {
  const out = {} as Record<ChannelSource, ChannelState>;
  for (const channel of catalog) {
    out[channel.source] = {
      source: channel.source,
      isConnected: false,
      externalAccountRef: null,
      autoReply: false,
    };
  }
  return out;
}

export function CustomerReviewsWizard({
  teamId,
  catalog,
}: CustomerReviewsWizardProps) {
  const { isOrgLevel } = useSelectedTeam();

  const [config, setConfig] = useState<ReviewsConfig>(defaultReviewsConfig());
  const [channels, setChannels] = useState<Record<ChannelSource, ChannelState>>(
    () => emptyChannels(catalog),
  );

  const [currentStep, setCurrentStep] = useState(1);
  const [completedSteps, setCompletedSteps] = useState<number[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    denied?: boolean;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingChannel, setPendingChannel] = useState<ChannelSource | null>(
    null,
  );

  const load = useCallback(
    async (activeTeamId: string) => {
      setIsLoading(true);
      setLoadError(null);
      const result = await fetchReviewsConfig(activeTeamId);
      if (!result.ok) {
        setLoadError({ message: result.error, denied: result.denied });
        setIsLoading(false);
        return;
      }
      setConfig(result.config);
      const next = emptyChannels(catalog);
      for (const row of result.sources) {
        if (row.source in next) {
          const rowConfig =
            row.config &&
            typeof row.config === "object" &&
            !Array.isArray(row.config)
              ? (row.config as Record<string, unknown>)
              : {};
          next[row.source as ChannelSource] = {
            source: row.source as ChannelSource,
            isConnected: row.isConnected,
            externalAccountRef: row.externalAccountRef ?? null,
            autoReply: rowConfig.autoReply === true,
          };
        }
      }
      setChannels(next);
      setIsLoading(false);
    },
    [catalog],
  );

  useEffect(() => {
    if (!teamId) {
      setLoadError(null);
      setIsLoading(false);
      return;
    }
    void load(teamId);
  }, [teamId, load]);

  function patchConfig(patch: Partial<ReviewsConfig>) {
    setConfig((current) => ({ ...current, ...patch }));
  }

  function markStepCompleted(step: number) {
    setCompletedSteps((current) =>
      current.includes(step) ? current : [...current, step],
    );
  }

  function goToStep(step: number) {
    if (step >= 1 && step <= REVIEW_WIZARD_STEPS.length) setCurrentStep(step);
  }

  function handleNext() {
    markStepCompleted(currentStep);
    goToStep(Math.min(currentStep + 1, REVIEW_WIZARD_STEPS.length));
  }

  function handlePrevious() {
    goToStep(Math.max(currentStep - 1, 1));
  }

  async function persistChannel(
    source: ChannelSource,
    isConnected: boolean,
    externalAccountRef: string | null,
    autoReply: boolean,
  ) {
    if (!teamId) return;
    setPendingChannel(source);
    const result = await saveReviewChannelAction(teamId, {
      source,
      isConnected,
      externalAccountRef: externalAccountRef ?? null,
      config: { autoReply },
    });
    setPendingChannel(null);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    setChannels((current) => ({
      ...current,
      [source]: { source, isConnected, externalAccountRef, autoReply },
    }));
    toast.success(result.success);
  }

  function handleToggleAutoReply(source: ChannelSource, next: boolean) {
    const state = channels[source];
    void persistChannel(
      source,
      state?.isConnected ?? false,
      state?.externalAccountRef ?? null,
      next,
    );
  }

  function handleDisconnect(source: ChannelSource) {
    void persistChannel(
      source,
      false,
      channels[source]?.externalAccountRef ?? null,
      channels[source]?.autoReply ?? false,
    );
  }

  function handleSaveChannelSettings(
    source: ChannelSource,
    externalAccountRef: string,
    connect: boolean,
  ) {
    // Saving settings always (re)connects the channel.
    void persistChannel(
      source,
      connect || true,
      externalAccountRef.trim() || null,
      channels[source]?.autoReply ?? false,
    );
  }

  async function handleSave() {
    if (!teamId) return;
    setIsSaving(true);
    const result = await saveReviewsConfigAction(teamId, config);
    setIsSaving(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    markStepCompleted(currentStep);
    toast.success(result.success);
  }

  const stepLabel = useMemo(
    () =>
      REVIEW_WIZARD_STEPS.find((s) => s.id === currentStep)?.label ?? "Setup",
    [currentStep],
  );

  if (!teamId) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-dashed border-border bg-surface-hover/40 px-6 py-14 text-center">
        <i className="ti ti-building-store text-3xl text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium text-foreground">
          No business selected
        </p>
        <p className="max-w-sm text-sm text-muted-foreground">
          {isOrgLevel
            ? "Select a business from the header to configure customer reviews."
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
        <i className="ti ti-alert-circle" aria-hidden />
        <AlertTitle>
          {loadError.denied ? "Access denied" : "Unable to load settings"}
        </AlertTitle>
        <AlertDescription>{loadError.message}</AlertDescription>
      </Alert>
    );
  }

  function renderStepContent() {
    switch (currentStep) {
      case 1:
        return <StepSetupRules config={config} onChange={patchConfig} />;
      case 2:
        return (
          <StepReplyTemplates
            config={config}
            onChange={patchConfig}
            onSave={() => void handleSave()}
            isSaving={isSaving}
          />
        );
      case 3:
        return (
          <StepChannels
            catalog={catalog}
            channels={channels}
            pendingSource={pendingChannel}
            onToggleAutoReply={handleToggleAutoReply}
            onDisconnect={handleDisconnect}
            onSaveSettings={handleSaveChannelSettings}
          />
        );
      default:
        return null;
    }
  }

  const isFirstStep = currentStep === 1;
  const isLastStep = currentStep === REVIEW_WIZARD_STEPS.length;

  return (
    <div className="biz-wizard">
      {/* Left: step sidebar (desktop) */}
      <aside className="hidden md:flex">
        <ReviewsWizardSidebar
          currentStep={currentStep}
          completedSteps={completedSteps}
          onStepSelect={goToStep}
        />
      </aside>

      {/* Right: main content */}
      <div className="biz-main">
        <div className="biz-topbar">
          {/* Mobile step picker */}
          <div className="md:hidden">
            <Select
              value={String(currentStep)}
              onValueChange={(value) => goToStep(Number(value))}
            >
              <SelectTrigger className="dashboard-input h-9 w-[200px]">
                <SelectValue placeholder="Select step" />
              </SelectTrigger>
              <SelectContent>
                {REVIEW_WIZARD_STEPS.map((step) => (
                  <SelectItem key={step.id} value={String(step.id)}>
                    Step {step.id}: {step.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="biz-breadcrumb hidden md:block">
            Customer Reviews{" "}
            <span style={{ color: "var(--text-dim)", margin: "0 4px" }}>›</span>{" "}
            <b>{stepLabel}</b>
          </div>
          <div className="biz-step-indicator">
            ● Step {currentStep} of {REVIEW_WIZARD_STEPS.length}
          </div>
        </div>

        <div className="biz-content-scroll">
          {isLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <i className="ti ti-loader-2 animate-spin" aria-hidden />
              Loading customer review settings…
            </div>
          ) : (
            <>
              {renderStepContent()}

              <div className="biz-step-nav" style={{ marginTop: 24 }}>
                {isFirstStep ? (
                  <div />
                ) : (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handlePrevious}
                  >
                    <i className="ti ti-arrow-left" style={{ fontSize: 13 }} />
                    {
                      REVIEW_WIZARD_STEPS.find((s) => s.id === currentStep - 1)
                        ?.label
                    }
                  </button>
                )}

                <div className="biz-nav-dots">
                  {REVIEW_WIZARD_STEPS.map((step) => (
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

                {isLastStep ? (
                  <button
                    type="button"
                    className="btn-accent"
                    onClick={() => void handleSave()}
                    disabled={!teamId || isLoading || isSaving}
                  >
                    {isSaving ? (
                      <i
                        className="ti ti-loader-2 animate-spin"
                        style={{ fontSize: 13 }}
                      />
                    ) : (
                      <i className="ti ti-check" style={{ fontSize: 13 }} />
                    )}{" "}
                    Save Setup
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-accent"
                    onClick={handleNext}
                  >
                    {
                      REVIEW_WIZARD_STEPS.find((s) => s.id === currentStep + 1)
                        ?.label
                    }
                    <i className="ti ti-arrow-right" style={{ fontSize: 13 }} />
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

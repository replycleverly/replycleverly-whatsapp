"use client";

import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The step-by-step frame for WhatsApp Campaigns, built from the same pieces as
 * the AI Setup wizard (components/ai-agent/ai-agent-wizard.tsx): the numbered
 * step list on the left (blue = current, green = done), a top bar with the
 * breadcrumb and "Step X of N", the content with a Back / Next footer, and an
 * optional live preview on the right. The CSS classes are the existing biz-* ones.
 */

export type WizardStep = { id: number; label: string };

type Props = {
  title: string;
  subtitle: string;
  breadcrumbRoot: string;
  steps: WizardStep[];
  current: number;
  completed: number[];
  onSelect: (step: number) => void;
  onBack: () => void;
  onNext: () => void;
  nextLabel?: string;
  /** Replaces the Next button on the last step (e.g. "Submit to Meta"). */
  finalAction?: ReactNode;
  busy?: boolean;
  /** Shown on the right of the footer next to Back/Next, e.g. "Save draft". */
  extraAction?: ReactNode;
  /** Right-hand live preview panel (desktop). */
  preview?: ReactNode;
  exitHref: string;
  children: ReactNode;
};

export function WizardShell({
  title,
  subtitle,
  breadcrumbRoot,
  steps,
  current,
  completed,
  onSelect,
  onBack,
  onNext,
  nextLabel = "Next",
  finalAction,
  busy,
  extraAction,
  preview,
  exitHref,
  children,
}: Props) {
  const isFirst = current === steps[0].id;
  const isLast = current === steps[steps.length - 1].id;
  const label = steps.find((s) => s.id === current)?.label ?? "";

  // The Next button sits at the bottom of the scrolled content, so without this the next step
  // opens already scrolled halfway down. Start every step at its top.
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [current]);

  return (
    <div className="flex h-full w-full overflow-hidden">
      <div className="flex h-full min-w-0 flex-1 overflow-hidden">
        <div className="biz-wizard">
          <aside className="hidden md:flex">
            <div className="biz-steps-panel">
              <div className="biz-agent-info">
                <div className="biz-agent-name-text">{title}</div>
                <div className="biz-agent-status">
                  <span className="biz-agent-dot" /> {subtitle}
                </div>
              </div>
              <div className="biz-steps-label">STEPS</div>
              {steps.map((s) => {
                const active = s.id === current;
                // Green tick = a step you have moved past and filled in; an untouched step is not "done".
                const done = completed.includes(s.id) && !active && s.id < current;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={cn("biz-step-item", active && "active", done && "completed")}
                    onClick={() => onSelect(s.id)}
                    aria-current={active ? "step" : undefined}
                  >
                    <div className="biz-step-num">
                      {done ? <Check className="size-3" aria-hidden /> : s.id}
                    </div>
                    <span className="font-bold">{s.label}</span>
                  </button>
                );
              })}
              <div className="mt-auto p-4">
                <Link href={exitHref} className="text-[13px] text-muted-foreground hover:underline">
                  ← Back to list
                </Link>
              </div>
            </div>
          </aside>

          <div className="biz-main">
            <div className="biz-topbar">
              <div className="biz-breadcrumb">
                {breadcrumbRoot}{" "}
                <span style={{ color: "var(--text-dim)", margin: "0 4px" }}>›</span>{" "}
                <b>{label}</b>
              </div>
              <div className="biz-step-indicator">
                ● Step {current} of {steps.length}
              </div>
            </div>

            <div className="biz-content-scroll" ref={scrollRef}>
              {children}

              <div className="biz-step-nav">
                {isFirst ? (
                  <div />
                ) : (
                  <button type="button" className="btn-secondary" onClick={onBack} disabled={busy}>
                    <ArrowLeft className="size-3.5" aria-hidden />
                    Back
                  </button>
                )}
                <div className="biz-nav-dots">
                  {steps.map((s) => (
                    <span key={s.id} className={s.id === current ? "biz-dot-nav active" : "biz-dot-nav"} />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  {extraAction}
                  {isLast && finalAction ? (
                    finalAction
                  ) : (
                    <button type="button" className="btn-accent" onClick={onNext} disabled={busy}>
                      {nextLabel}
                      <ArrowRight className="size-3.5" aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {preview ? (
            <div className="biz-preview-panel" style={{ display: "flex", width: 400, flexShrink: 0, alignSelf: "stretch" }}>
              <div className="biz-preview-topbar">
                <span className="biz-preview-lbl">
                  <i className="ti ti-eye" style={{ fontSize: 12, marginRight: 4, verticalAlign: -1 }} aria-hidden />
                  Live Preview
                </span>
              </div>
              <div className="biz-preview-scroll">{preview}</div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** A numbered card exactly like the AI Setup steps (biz-card + number + title + hint). */
export function StepCard({
  num,
  title,
  hint,
  children,
}: {
  num?: number;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="biz-card">
      <div className="biz-card-heading" style={{ marginBottom: 14 }}>
        {num ? <div className="biz-card-num">{num}</div> : null}
        <div>
          <div className="biz-card-title">{title}</div>
          {hint ? <div className="biz-card-sub">{hint}</div> : null}
        </div>
      </div>
      {children}
    </div>
  );
}

export function StepIntro({ title, description }: { title: string; description: string }) {
  return (
    <>
      <div className="biz-step-title">{title}</div>
      <div className="biz-step-desc">{description}</div>
    </>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-1.5 text-[13px] text-destructive">
      {message}
    </p>
  );
}

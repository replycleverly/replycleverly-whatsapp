"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import "@/components/questionnaires/questionnaires.css";
import { editorCardVars, formCardVars } from "@/lib/questionnaires/color";
import {
  answerableQuestions,
  type QuestionDefinition,
} from "@/lib/questionnaires/definitions";
import { submitQuestionnaireResponse } from "@/lib/questionnaires/public-actions";
import { collectQuestions } from "@/lib/questionnaires/settings";
import type { PublicQuestionnaire } from "@/lib/questionnaires/types";
import { normalizeSubmission } from "@/lib/questionnaires/validation";

import { FormHeader } from "./form-header";
import { QuestionField, type DraftAnswer } from "./question-field";

const DEFAULT_THANK_YOU = "Thanks! Your answers have been sent.";

export type FormPage = {
  title: string;
  subtitle: string | null;
  items: QuestionDefinition[];
};

/** Split a question list into pages at each section heading. */
export function toPages(questions: QuestionDefinition[]): FormPage[] {
  const pages: FormPage[] = [];
  for (const question of questions) {
    if (question.type === "section") {
      pages.push({
        title: question.label,
        subtitle: question.description ?? null,
        items: [],
      });
    } else {
      if (pages.length === 0) pages.push({ title: "", subtitle: null, items: [] });
      pages[pages.length - 1].items.push(question);
    }
  }
  const kept = pages.filter((page, index) => page.items.length > 0 || index === 0);
  return kept.length > 0 ? kept : [{ title: "", subtitle: null, items: [] }];
}

/** A small seeded shuffle, so a respondent's order is stable while they fill the form in. */
function shuffled<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let state = Math.floor(seed * 2 ** 31) || 1;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return (state >>> 0) / 2 ** 32;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The form a customer fills in from a shared link: the business's own look,
 * the contact details they chose to ask for, then the questions page by page
 * (a section starts a new page). Validation runs here with the same rules as
 * the server so mistakes show on the spot; the server checks everything again
 * on submit and its verdict is the one that counts.
 */
export function PublicQuestionnaireForm({
  questionnaire,
  preview,
}: {
  questionnaire: PublicQuestionnaire;
  /** The builder's Preview tab: nothing is sent, and the form sits inside the page. */
  preview?: { thankYou: string };
}) {
  const { settings } = questionnaire;
  const contactQuestions = useMemo(() => collectQuestions(settings), [settings]);
  const [seed, setSeed] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, DraftAnswer>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState("");
  const [done, setDone] = useState<{ message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  // Shuffling happens after mount so the server and first client render agree.
  useEffect(() => {
    if (settings.shuffle) setSeed(Math.random());
  }, [settings.shuffle]);

  const pages = useMemo(() => {
    const base = toPages(questionnaire.questions);
    if (!settings.shuffle || seed === 0) return base;
    return base.map((page, index) => ({
      ...page,
      items: shuffled(page.items, seed + index),
    }));
  }, [questionnaire.questions, settings.shuffle, seed]);

  const total = answerableQuestions(questionnaire.questions).length;
  const page = pages[Math.min(pageIndex, pages.length - 1)];
  const isLast = pageIndex >= pages.length - 1;
  const startNumber = pages
    .slice(0, pageIndex)
    .reduce((sum, p) => sum + p.items.length, 0);

  const theme = preview ? editorCardVars(settings.look) : formCardVars(settings.look);

  if (done) {
    return (
      <Shell look={settings.look} embedded={Boolean(preview)}>
        <div className="sheet live" style={theme as React.CSSProperties}>
          <FormHeader
            look={settings.look}
            businessName={questionnaire.businessName}
            title={questionnaire.title}
          />
          <div className="done">
            <h2>Thank you</h2>
            <p style={{ color: "var(--muted)", whiteSpace: "pre-line" }}>{done.message}</p>
          </div>
        </div>
      </Shell>
    );
  }

  const setAnswer = (questionId: string, value: DraftAnswer) => {
    setAnswers((current) => ({ ...current, [questionId]: value }));
    if (fieldErrors[questionId]) {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[questionId];
        return next;
      });
    }
  };

  const scrollToFirstError = (errors: Record<string, string>) => {
    const first = [...contactQuestions, ...questionnaire.questions].find(
      (q) => errors[q.id],
    );
    if (first) {
      document
        .getElementById(`question-block-${first.id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  /** Check the questions on the current page (and the contact details on page one). */
  const checkPage = (): boolean => {
    const inPage = [...(pageIndex === 0 ? contactQuestions : []), ...page.items];
    const local = normalizeSubmission(inPage, answers);
    if ("error" in local) {
      setFieldErrors(local.fieldErrors);
      setFormError(local.error);
      scrollToFirstError(local.fieldErrors);
      return false;
    }
    setFormError(null);
    return true;
  };

  const goNext = () => {
    if (!checkPage()) return;
    setPageIndex((current) => Math.min(current + 1, pages.length - 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const goBack = () => {
    setFormError(null);
    setPageIndex((current) => Math.max(current - 1, 0));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submit = () => {
    setFormError(null);
    const all = [...contactQuestions, ...questionnaire.questions];
    const local = normalizeSubmission(all, answers);
    if ("error" in local) {
      setFieldErrors(local.fieldErrors);
      setFormError(local.error);
      // Jump back to the first page that has a problem.
      const firstBad = pages.findIndex((p, index) =>
        [...(index === 0 ? contactQuestions : []), ...p.items].some(
          (q) => local.fieldErrors[q.id],
        ),
      );
      if (firstBad >= 0 && firstBad !== pageIndex) setPageIndex(firstBad);
      else scrollToFirstError(local.fieldErrors);
      return;
    }

    if (preview) {
      setDone({ message: preview.thankYou || DEFAULT_THANK_YOU });
      return;
    }

    startTransition(async () => {
      const result = await submitQuestionnaireResponse(
        questionnaire.token,
        answers,
        honeypot,
      );
      if (result.ok) {
        setDone({ message: result.thankYouMessage || DEFAULT_THANK_YOU });
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      setFormError(result.error);
      if (result.fieldErrors) {
        setFieldErrors(result.fieldErrors);
        scrollToFirstError(result.fieldErrors);
      }
    });
  };

  const showHeading = pages.length > 1 || Boolean(page.title);

  return (
    <Shell look={settings.look} embedded={Boolean(preview)}>
      <form
        noValidate
        className="sheet live"
        style={theme as React.CSSProperties}
        onSubmit={(event) => {
          event.preventDefault();
          if (isLast) submit();
          else goNext();
        }}
      >
        {settings.showProgress && pages.length > 1 && (
          <div
            className="progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={pages.length}
            aria-valuenow={pageIndex + 1}
            aria-label="Progress"
          >
            <i style={{ width: `${Math.round(((pageIndex + 1) / Math.max(1, pages.length)) * 100)}%` }} />
          </div>
        )}
        <FormHeader
          look={settings.look}
          businessName={questionnaire.businessName}
          title={questionnaire.title}
          description={pageIndex === 0 ? questionnaire.description : null}
        />
        <div className="qs">
          {showHeading && (
            <div className="secH">
              <h3>{page.title || `Section ${pageIndex + 1}`}</h3>
              {page.subtitle && <p style={{ whiteSpace: "pre-line" }}>{page.subtitle}</p>}
            </div>
          )}
          {pageIndex === 0 && contactQuestions.length > 0 && (
            <div className="q">
              <p className="qlabel">About you</p>
              <div style={{ display: "grid", gap: 8 }}>
                {contactQuestions.map((question) => (
                  <div key={question.id} id={`question-block-${question.id}`}>
                    <ContactField
                      question={question}
                      value={answers[question.id]}
                      error={fieldErrors[question.id]}
                      disabled={pending}
                      onChange={(value) => setAnswer(question.id, value)}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
          {page.items.map((question, index) => (
            <div key={question.id} id={`question-block-${question.id}`}>
              <QuestionField
                question={question}
                index={startNumber + index}
                value={answers[question.id]}
                error={fieldErrors[question.id]}
                disabled={pending}
                onChange={(value) => setAnswer(question.id, value)}
              />
            </div>
          ))}
        </div>

        {/* Honeypot: hidden from people and from assistive technology. */}
        <div aria-hidden style={{ position: "absolute", left: -9999, height: 0, width: 0, overflow: "hidden" }}>
          <label>
            Website
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(event) => setHoneypot(event.target.value)}
            />
          </label>
        </div>

        <div className="pnav">
          {pageIndex > 0 && (
            <button type="button" className="btn" onClick={goBack} disabled={pending}>
              Back
            </button>
          )}
          <button type="submit" className="submit" disabled={pending || total === 0}>
            {pending ? "Sending…" : isLast ? "Submit" : "Next"}
          </button>
          <span className="foot" style={{ padding: 0 }}>
            Page {pageIndex + 1} of {Math.max(1, pages.length)}
          </span>
        </div>
        {formError && (
          <p className="qerr" role="alert" style={{ margin: "0 28px 10px" }}>
            {formError}
          </p>
        )}
        <div className="foot">
          Your answers are sent to {questionnaire.businessName}.
          {settings.closeOn ? ` Closes on ${settings.closeOn}.` : ""}
        </div>
      </form>
    </Shell>
  );
}

/** A contact detail: one boxed line, with its label as the placeholder. */
function ContactField({
  question,
  value,
  error,
  disabled,
  onChange,
}: {
  question: QuestionDefinition;
  value: DraftAnswer;
  error?: string;
  disabled?: boolean;
  onChange: (value: DraftAnswer) => void;
}) {
  const type = question.type === "email" ? "email" : question.type === "phone" ? "tel" : "text";
  return (
    <>
      <input
        className="line box"
        type={type}
        aria-label={question.label}
        placeholder={`${question.label}${question.required ? " (required)" : " (optional)"}`}
        value={typeof value === "string" ? value : ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && (
        <p className="qerr" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function Shell({
  look,
  embedded = false,
  children,
}: {
  look: PublicQuestionnaire["settings"]["look"];
  embedded?: boolean;
  children: React.ReactNode;
}) {
  if (embedded) return <>{children}</>;
  return (
    <div className="rcx">
      <main
        style={{ minHeight: "100svh", padding: "40px 16px", background: look.backgroundColor }}
      >
        <div className="device">{children}</div>
      </main>
    </div>
  );
}

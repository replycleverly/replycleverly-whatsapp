"use client";

import { useState } from "react";

import {
  QUESTIONNAIRE_LIMITS,
  ratingLevels,
  scaleOf,
  type QuestionDefinition,
} from "@/lib/questionnaires/definitions";

/** What the form holds for one question while it is being filled in. */
export type DraftAnswer = string | string[] | number | undefined;

/**
 * One question, rendered for answering in the approved design. Used by the
 * public form and by the builder's preview, so what the business previews is
 * exactly what their customer sees. Must sit inside a `.rcx .live` form card.
 */
export function QuestionField({
  question,
  index,
  value,
  error,
  disabled,
  showNumber = true,
  onChange,
}: {
  question: QuestionDefinition;
  /** Zero-based position among the questions (sections are not counted). */
  index: number;
  /** False for the contact-detail fields, which are not numbered. */
  showNumber?: boolean;
  value: DraftAnswer;
  error?: string;
  disabled?: boolean;
  onChange: (value: DraftAnswer) => void;
}) {
  const inputId = `question-${question.id}`;
  const describedBy =
    [question.description ? `${inputId}-help` : null, error ? `${inputId}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className="q" role="group" aria-labelledby={`${inputId}-label`}>
      <p className="qlabel" id={`${inputId}-label`}>
        {showNumber ? `${index + 1}. ` : ""}
        {question.label}
        {question.required && (
          <>
            {" "}
            <span className="req" aria-hidden>
              *
            </span>
            <span className="sr-only"> (required)</span>
          </>
        )}
      </p>
      {question.description && (
        <p id={`${inputId}-help`} className="hint" style={{ margin: "-6px 0 10px", whiteSpace: "pre-line" }}>
          {question.description}
        </p>
      )}

      <AnswerInput
        question={question}
        inputId={inputId}
        describedBy={describedBy}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />

      {error && (
        <p id={`${inputId}-error`} className="qerr" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function AnswerInput({
  question,
  inputId,
  describedBy,
  value,
  disabled,
  onChange,
}: {
  question: QuestionDefinition;
  inputId: string;
  describedBy?: string;
  value: DraftAnswer;
  disabled?: boolean;
  onChange: (value: DraftAnswer) => void;
}) {
  const text = typeof value === "string" ? value : "";

  switch (question.type) {
    case "short_text":
    case "email":
    case "phone":
      return (
        <input
          id={inputId}
          className="line"
          aria-label={question.label}
          aria-describedby={describedBy}
          placeholder="Enter your answer"
          type={question.type === "email" ? "email" : question.type === "phone" ? "tel" : "text"}
          autoComplete={question.type === "email" ? "email" : question.type === "phone" ? "tel" : undefined}
          maxLength={QUESTIONNAIRE_LIMITS.shortAnswerMax}
          value={text}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      );

    case "date":
      return (
        <input
          id={inputId}
          className="line"
          aria-label={question.label}
          aria-describedby={describedBy}
          type="date"
          value={text}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          style={{ maxWidth: 220 }}
        />
      );

    case "number":
      return (
        <input
          id={inputId}
          className="line"
          aria-label={question.label}
          aria-describedby={describedBy}
          type="number"
          inputMode="decimal"
          value={typeof value === "number" || typeof value === "string" ? value : ""}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          style={{ maxWidth: 220 }}
        />
      );

    case "long_text":
      return (
        <textarea
          id={inputId}
          aria-label={question.label}
          aria-describedby={describedBy}
          placeholder="Enter your answer"
          rows={4}
          maxLength={QUESTIONNAIRE_LIMITS.longAnswerMax}
          value={text}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      );

    case "single_choice": {
      return (
        <div className="ch" role="radiogroup" aria-label={question.label} aria-describedby={describedBy}>
          {(question.options ?? []).map((option) => (
            <label key={option}>
              <input
                type="radio"
                name={inputId}
                value={option}
                checked={text === option}
                disabled={disabled}
                onChange={() => onChange(option)}
              />
              {option}
            </label>
          ))}
        </div>
      );
    }

    case "yes_no":
      return (
        <div className="yn" role="radiogroup" aria-label={question.label} aria-describedby={describedBy}>
          {(
            [
              ["yes", "Yes"],
              ["no", "No"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={text === key}
              disabled={disabled}
              onClick={() => onChange(text === key ? undefined : key)}
            >
              {label}
            </button>
          ))}
        </div>
      );

    case "multiple_choice": {
      const picked = Array.isArray(value) ? value : [];
      return (
        <div className="ch" aria-describedby={describedBy}>
          {(question.options ?? []).map((option) => (
            <label key={option}>
              <input
                type="checkbox"
                checked={picked.includes(option)}
                disabled={disabled}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...picked, option]
                      : picked.filter((item) => item !== option),
                  )
                }
              />
              {option}
            </label>
          ))}
        </div>
      );
    }

    case "dropdown":
      return (
        <select
          id={inputId}
          className="line box"
          aria-label={question.label}
          aria-describedby={describedBy}
          value={text}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value || undefined)}
        >
          <option value="">Choose an option</option>
          {(question.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );

    case "nps":
    case "rating": {
      const [min, max] = scaleOf(question) ?? [0, 0];
      const scores: number[] = [];
      for (let score = min; score <= max; score += 1) scores.push(score);
      const stars =
        question.type === "rating" &&
        question.symbol !== "number" &&
        ratingLevels(question) === 5;

      if (stars) {
        const current = typeof value === "number" ? value : 0;
        return (
          <div className="rstars" role="radiogroup" aria-label={question.label} aria-describedby={describedBy}>
            {scores.map((score) => (
              <button
                key={score}
                type="button"
                role="radio"
                aria-checked={value === score}
                aria-label={`${score} star${score === 1 ? "" : "s"}`}
                className={current >= score ? "on" : ""}
                disabled={disabled}
                onClick={() => onChange(value === score ? undefined : score)}
              >
                ★
              </button>
            ))}
          </div>
        );
      }

      return (
        <>
          <div
            className={question.type === "rating" ? "nps rn" : "nps"}
            style={
              question.type === "rating"
                ? { gridTemplateColumns: `repeat(${Math.min(scores.length, 10)}, 1fr)` }
                : undefined
            }
            role="radiogroup"
            aria-label={question.label}
            aria-describedby={describedBy}
          >
            {scores.map((score) => (
              <button
                key={score}
                type="button"
                role="radio"
                aria-checked={value === score}
                disabled={disabled}
                onClick={() => onChange(value === score ? undefined : score)}
              >
                {score}
              </button>
            ))}
          </div>
          {question.type === "nps" && (
            <div className="npsl">
              <span>{question.leftLabel ?? "Not at all likely"}</span>
              <span>{question.rightLabel ?? "Extremely likely"}</span>
            </div>
          )}
        </>
      );
    }

    case "ranking":
      return (
        <RankingInput
          question={question}
          value={Array.isArray(value) ? value : undefined}
          disabled={disabled}
          describedBy={describedBy}
          onChange={onChange}
        />
      );

    case "likert":
      return (
        <LikertInput
          question={question}
          inputId={inputId}
          value={Array.isArray(value) ? value : []}
          disabled={disabled}
          onChange={onChange}
        />
      );

    case "section":
      return null;
  }
}

/** Put the options in order: drag a row, or use the arrows. 1 is the most important. */
function RankingInput({
  question,
  value,
  disabled,
  describedBy,
  onChange,
}: {
  question: QuestionDefinition;
  value: string[] | undefined;
  disabled?: boolean;
  describedBy?: string;
  onChange: (value: DraftAnswer) => void;
}) {
  const options = question.options ?? [];
  const order = value && value.length === options.length ? value : options;
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= order.length) return;
    const next = [...order];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  };

  return (
    <div aria-describedby={describedBy}>
      <p className="hint" style={{ margin: "0 0 8px" }}>
        Drag to put these in order, or use the arrows. 1 is the most important.
      </p>
      <div className="rkl">
        {order.map((option, position) => (
          <div
            key={option}
            className={`rki${dragFrom === position ? " dragging" : ""}${
              overIndex === position && dragFrom !== position ? " over" : ""
            }`}
            draggable={!disabled}
            onDragStart={(event) => {
              setDragFrom(position);
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", option);
            }}
            onDragOver={(event) => {
              if (dragFrom === null) return;
              event.preventDefault();
              setOverIndex(position);
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragFrom !== null) move(dragFrom, position);
              setDragFrom(null);
              setOverIndex(null);
            }}
            onDragEnd={() => {
              setDragFrom(null);
              setOverIndex(null);
            }}
          >
            <span className="grip2" aria-hidden="true">
              ⋮⋮
            </span>
            <span className="rkn">{position + 1}</span>
            <span style={{ flex: 1 }}>{option}</span>
            <button
              type="button"
              className="ib"
              aria-label={`Move ${option} up`}
              disabled={disabled || position === 0}
              onClick={() => move(position, position - 1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="ib"
              aria-label={`Move ${option} down`}
              disabled={disabled || position === order.length - 1}
              onClick={() => move(position, position + 1)}
            >
              ↓
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A grid: every statement is answered from the same options. */
function LikertInput({
  question,
  inputId,
  value,
  disabled,
  onChange,
}: {
  question: QuestionDefinition;
  inputId: string;
  value: string[];
  disabled?: boolean;
  onChange: (value: DraftAnswer) => void;
}) {
  const statements = question.statements ?? [];
  const options = question.options ?? [];

  const pick = (row: number, option: string) => {
    const next = statements.map((_, index) => value[index] ?? "");
    next[row] = option;
    onChange(next);
  };

  return (
    <div className="tblwrap likw">
      <table className="lik">
        <thead>
          <tr>
            <th />
            {options.map((option) => (
              <th key={option}>{option}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {statements.map((statement, row) => (
            <tr key={statement}>
              <td>{statement}</td>
              {options.map((option, column) => (
                <td key={option}>
                  <input
                    type="radio"
                    id={`${inputId}-${row}-${column}`}
                    name={`${inputId}-${row}`}
                    checked={value[row] === option}
                    disabled={disabled}
                    aria-label={`${statement}: ${option}`}
                    onChange={() => pick(row, option)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

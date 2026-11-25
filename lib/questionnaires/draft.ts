/**
 * Pure helpers the builder uses to change a questionnaire's list of questions
 * and sections. A section is an entry in the same list; the questions after it
 * belong to it until the next section. Isomorphic and free of React so the
 * rules (the first entry is always a section; a question can't move above it)
 * can be checked on their own.
 */

import {
  answerableQuestions,
  QUESTIONNAIRE_LIMITS,
  type QuestionDefinition,
  type QuestionType,
} from "./definitions";
import { newQuestionId } from "./ids";
import { newSection } from "./library";

export function newQuestion(type: QuestionType): QuestionDefinition {
  if (type === "section") return newSection();
  const question: QuestionDefinition = {
    id: newQuestionId(),
    type,
    label: "",
    description: null,
    required: false,
  };
  switch (type) {
    case "single_choice":
    case "multiple_choice":
    case "dropdown":
      question.options = ["Option 1", "Option 2"];
      break;
    case "ranking":
      question.options = ["Option 1", "Option 2", "Option 3"];
      break;
    case "likert":
      question.statements = ["Statement 1", "Statement 2"];
      question.options = [
        "Strongly disagree",
        "Disagree",
        "Neutral",
        "Agree",
        "Strongly agree",
      ];
      break;
    case "rating":
      question.levels = 5;
      question.symbol = "star";
      question.metric = null;
      break;
    case "nps":
      question.required = true;
      break;
  }
  return question;
}

export function questionCount(questions: QuestionDefinition[]): number {
  return answerableQuestions(questions).length;
}

export function canAddQuestion(questions: QuestionDefinition[]): boolean {
  return questionCount(questions) < QUESTIONNAIRE_LIMITS.questionsMax;
}

/**
 * Index of the section heading that owns the item at `index`, or -1 when the
 * item sits before the first section (or the form has no sections at all).
 */
export function sectionStart(questions: QuestionDefinition[], index: number): number {
  let i = Math.min(index, questions.length - 1);
  while (i >= 0 && questions[i].type !== "section") i -= 1;
  return i;
}

/**
 * Index just after the last item of the block that starts at `index`. A
 * section heading starts a block; -1 means the questions before the first
 * section. A block runs until the next section heading.
 */
export function sectionEnd(questions: QuestionDefinition[], index: number): number {
  let j = index + 1;
  while (j < questions.length && questions[j].type !== "section") j += 1;
  return j;
}

export function insertAt(
  questions: QuestionDefinition[],
  item: QuestionDefinition,
  at: number,
): QuestionDefinition[] {
  const next = [...questions];
  next.splice(Math.max(0, Math.min(at, next.length)), 0, item);
  return next;
}

/** Move one item to `to` (its index in the resulting list). */
export function moveItem(
  questions: QuestionDefinition[],
  from: number,
  to: number,
): QuestionDefinition[] {
  if (from === to || from < 0 || to < 0 || from >= questions.length) return questions;
  const next = [...questions];
  const [item] = next.splice(from, 1);
  next.splice(Math.min(to, next.length), 0, item);
  return next;
}

/** Move a whole section (heading and its questions) so it starts at `to`. */
export function moveSection(
  questions: QuestionDefinition[],
  from: number,
  to: number,
): QuestionDefinition[] {
  const length = sectionEnd(questions, from) - from;
  if (to >= from && to <= from + length) return questions;
  const next = [...questions];
  const block = next.splice(from, length);
  const target = to > from ? to - length : to;
  next.splice(Math.max(target, 0), 0, ...block);
  return next;
}

/** Remove an item. Removing a section heading leaves its questions in place. */
export function removeItem(
  questions: QuestionDefinition[],
  index: number,
): QuestionDefinition[] {
  const next = [...questions];
  next.splice(index, 1);
  return next;
}

export function duplicateItem(
  questions: QuestionDefinition[],
  index: number,
): QuestionDefinition[] {
  const source = questions[index];
  if (!source || source.type === "section") return questions;
  const copy: QuestionDefinition = {
    ...source,
    id: newQuestionId(),
    options: source.options ? [...source.options] : undefined,
    statements: source.statements ? [...source.statements] : undefined,
  };
  const next = [...questions];
  next.splice(index + 1, 0, copy);
  return next;
}

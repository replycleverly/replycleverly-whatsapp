"use client";

import { ArrowDown, ArrowUp, Copy, Plus, Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  QUESTIONNAIRE_LIMITS as L,
  ratingLevels,
  RATING_LEVELS,
  type QuestionDefinition,
  type RatingMetric,
} from "@/lib/questionnaires/definitions";

import { typeLabel } from "./type-meta";

type Patch = Partial<QuestionDefinition>;

export type GripProps = {
  onPointerDown: () => void;
  onPointerUp: () => void;
};

/**
 * One question in the builder, in the approved design: grip, number, the
 * question as an underlined field, the editor for its type, then a row with
 * its type, the Required box and the move / duplicate / delete buttons.
 */
export function QuestionCard({
  question,
  number,
  canMoveUp,
  canMoveDown,
  readOnly,
  grip,
  className,
  rootProps,
  onChange,
  onMove,
  onDuplicate,
  onDelete,
}: {
  question: QuestionDefinition;
  number: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
  readOnly: boolean;
  grip: GripProps;
  className?: string;
  rootProps?: React.HTMLAttributes<HTMLDivElement>;
  onChange: (patch: Patch) => void;
  onMove: (delta: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const multi = question.type === "multiple_choice";
  const long = question.type === "long_text";
  const isChoice =
    question.type === "single_choice" ||
    question.type === "multiple_choice" ||
    question.type === "dropdown";

  return (
    <div className={`q${className ? ` ${className}` : ""}`} {...rootProps}>
      <button
        type="button"
        className="grip"
        aria-label="Drag to reorder"
        title="Drag to reorder"
        disabled={readOnly}
        {...grip}
      >
        ⋮⋮
      </button>

      <div className="qtop">
        <span className="qn num">{number}</span>
        <input
          className="qtext"
          value={question.label}
          maxLength={L.labelMax}
          placeholder="Enter your question"
          aria-label={`Question ${number}`}
          disabled={readOnly}
          onChange={(event) => onChange({ label: event.target.value })}
        />
      </div>

      {isChoice && (
        <div className="opts">
          <OptionRows
            items={question.options ?? []}
            min={2}
            max={L.optionsMax}
            marker="dot"
            itemLabel="Option"
            disabled={readOnly}
            onChange={(options) => onChange({ options })}
          />
          <AddButton
            label="Add option"
            disabled={readOnly || (question.options ?? []).length >= L.optionsMax}
            onClick={() =>
              onChange({
                options: [...(question.options ?? []), `Option ${(question.options ?? []).length + 1}`],
              })
            }
          />
        </div>
      )}

      {(question.type === "short_text" || long) && (
        <div className="textbox" style={{ height: long ? 72 : 38 }}>
          {long ? "Long answer" : "Enter your answer"}
        </div>
      )}

      {question.type === "date" && <div className="textbox">M/D/YYYY</div>}

      {question.type === "ranking" && (
        <>
          <p className="hint" style={{ margin: "10px 0 0" }}>
            Customers drag these into their own order. 1 is the most important.
          </p>
          <div className="opts">
            <OptionRows
              items={question.options ?? []}
              min={2}
              max={L.optionsMax}
              marker="number"
              itemLabel="Option"
              disabled={readOnly}
              onChange={(options) => onChange({ options })}
            />
            <AddButton
              label="Add option"
              disabled={readOnly || (question.options ?? []).length >= L.optionsMax}
              onClick={() =>
                onChange({
                  options: [...(question.options ?? []), `Option ${(question.options ?? []).length + 1}`],
                })
              }
            />
          </div>
        </>
      )}

      {question.type === "likert" && (
        <div className="lik2">
          <div>
            <span className="label">Statements</span>
            <OptionRows
              items={question.statements ?? []}
              min={1}
              max={L.statementsMax}
              itemLabel="Statement"
              disabled={readOnly}
              onChange={(statements) => onChange({ statements })}
            />
            <AddButton
              label="Add statement"
              disabled={readOnly || (question.statements ?? []).length >= L.statementsMax}
              onClick={() =>
                onChange({
                  statements: [...(question.statements ?? []), `Statement ${(question.statements ?? []).length + 1}`],
                })
              }
            />
          </div>
          <div>
            <span className="label">Options</span>
            <OptionRows
              items={question.options ?? []}
              min={2}
              max={L.likertOptionsMax}
              itemLabel="Option"
              disabled={readOnly}
              onChange={(options) => onChange({ options })}
            />
            <AddButton
              label="Add option"
              disabled={readOnly || (question.options ?? []).length >= L.likertOptionsMax}
              onClick={() =>
                onChange({
                  options: [...(question.options ?? []), `Option ${(question.options ?? []).length + 1}`],
                })
              }
            />
          </div>
        </div>
      )}

      {question.type === "nps" && (
        <>
          <div className="scale" aria-hidden>
            {Array.from({ length: 11 }, (_, score) => (
              <i key={score}>{score}</i>
            ))}
          </div>
          <div className="lblrow">
            <input
              type="text"
              value={question.leftLabel ?? ""}
              placeholder="Not at all likely"
              maxLength={L.captionMax}
              aria-label="Caption under 0"
              disabled={readOnly}
              onChange={(event) => onChange({ leftLabel: event.target.value })}
            />
            <input
              type="text"
              value={question.rightLabel ?? ""}
              placeholder="Extremely likely"
              maxLength={L.captionMax}
              aria-label="Caption under 10"
              disabled={readOnly}
              onChange={(event) => onChange({ rightLabel: event.target.value })}
            />
          </div>
        </>
      )}

      {question.type === "rating" && (
        <RatingEditor question={question} readOnly={readOnly} onChange={onChange} />
      )}

      {(question.type === "yes_no" ||
        question.type === "email" ||
        question.type === "phone" ||
        question.type === "number") && (
        <p className="hint" style={{ margin: "10px 0 0" }}>
          {typeLabel(question)} question. Customers answer it as shown on the form.
        </p>
      )}

      <div className="qmeta">
        <span className="type">{typeLabel(question)}</span>
        <label className="chk">
          <input
            type="checkbox"
            checked={question.required}
            disabled={readOnly}
            onChange={(event) => onChange({ required: event.target.checked })}
          />
          Required
        </label>
        {(question.type === "single_choice" || question.type === "multiple_choice") && (
          <label className="chk">
            <input
              type="checkbox"
              checked={multi}
              disabled={readOnly}
              onChange={(event) =>
                onChange({ type: event.target.checked ? "multiple_choice" : "single_choice" })
              }
            />
            Multiple answers
          </label>
        )}
        {(question.type === "short_text" || question.type === "long_text") && (
          <label className="chk">
            <input
              type="checkbox"
              checked={long}
              disabled={readOnly}
              onChange={(event) =>
                onChange({ type: event.target.checked ? "long_text" : "short_text" })
              }
            />
            Long answer
          </label>
        )}
        <span className="sp" />
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Move up" disabled={readOnly || !canMoveUp} onClick={() => onMove(-1)}>
          <ArrowUp />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Move down" disabled={readOnly || !canMoveDown} onClick={() => onMove(1)}>
          <ArrowDown />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Duplicate question" disabled={readOnly} onClick={onDuplicate}>
          <Copy />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-destructive hover:text-destructive"
          aria-label="Delete question"
          disabled={readOnly}
          onClick={onDelete}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}

/** Rating: stars or numbers, then Levels, Symbol and Counts as. */
function RatingEditor({
  question,
  readOnly,
  onChange,
}: {
  question: QuestionDefinition;
  readOnly: boolean;
  onChange: (patch: Patch) => void;
}) {
  const levels = ratingLevels(question);
  const stars = question.symbol !== "number" && levels === 5;
  const metric: RatingMetric | "" = question.metric ?? "";

  return (
    <>
      {stars ? (
        <div className="stars" aria-hidden>
          ★★★★★
        </div>
      ) : (
        <div className="scale" aria-hidden>
          {Array.from({ length: levels }, (_, index) => (
            <i key={index}>{index + 1}</i>
          ))}
        </div>
      )}
      <div className="mini">
        <span>Levels</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={String(levels)}
          disabled={readOnly}
          onValueChange={(value) => {
            const n = RATING_LEVELS.find((level) => String(level) === value);
            if (!n) return;
            onChange({ levels: n, ...(n !== 5 ? { symbol: "number" as const } : {}) });
          }}
          aria-label="Levels"
        >
          {RATING_LEVELS.map((n) => (
            <ToggleGroupItem key={n} value={String(n)}>
              {n}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span>Symbol</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={stars ? "star" : "number"}
          disabled={readOnly}
          onValueChange={(value) => value && onChange({ symbol: value as "star" | "number" })}
          aria-label="Symbol"
        >
          <ToggleGroupItem value="star" disabled={levels !== 5}>
            Star
          </ToggleGroupItem>
          <ToggleGroupItem value="number">Number</ToggleGroupItem>
        </ToggleGroup>
        <span>Counts as</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={metric ?? "none"}
          disabled={readOnly}
          onValueChange={(value) => value && onChange({ metric: value === "none" ? null : (value as "csat" | "ces") })}
          aria-label="Counts as"
        >
          <ToggleGroupItem value="none">None</ToggleGroupItem>
          <ToggleGroupItem value="csat">CSAT</ToggleGroupItem>
          <ToggleGroupItem value="ces">CES</ToggleGroupItem>
        </ToggleGroup>
      </div>
    </>
  );
}

function AddButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="justify-self-start"
      disabled={disabled}
      onClick={onClick}
    >
      <Plus /> {label}
    </Button>
  );
}

/** Text boxes with a remove button each: options, statements, answers. */
function OptionRows({
  items,
  min,
  max,
  marker,
  itemLabel,
  disabled,
  onChange,
}: {
  items: string[];
  min: number;
  max: number;
  marker?: "dot" | "number";
  itemLabel: string;
  disabled?: boolean;
  onChange: (items: string[]) => void;
}) {
  void max;
  return (
    <>
      {items.map((item, index) => (
        <div className="opt" key={index}>
          {marker === "dot" && <span className="dot" />}
          {marker === "number" && <span className="rkn">{index + 1}</span>}
          <input
            type="text"
            value={item}
            maxLength={L.optionMax}
            aria-label={`${itemLabel} ${index + 1}`}
            disabled={disabled}
            onChange={(event) =>
              onChange(items.map((current, i) => (i === index ? event.target.value : current)))
            }
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="text-destructive hover:text-destructive"
            aria-label={`Remove ${itemLabel.toLowerCase()} ${index + 1}`}
            disabled={disabled || items.length <= min}
            onClick={() => onChange(items.filter((_, i) => i !== index))}
          >
            <X />
          </Button>
        </div>
      ))}
    </>
  );
}

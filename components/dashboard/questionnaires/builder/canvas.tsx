"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

import { editorCardVars, editorStageBackground } from "@/lib/questionnaires/color";
import {
  QUESTIONNAIRE_LIMITS as L,
  type QuestionDefinition,
  type QuestionType,
} from "@/lib/questionnaires/definitions";
import {
  canAddQuestion,
  duplicateItem,
  insertAt,
  moveItem,
  moveSection,
  newQuestion,
  questionCount,
  removeItem,
  sectionEnd,
  sectionStart,
} from "@/lib/questionnaires/draft";
import { libraryEntry, questionFromLibrary } from "@/lib/questionnaires/library";

import { QuestionCard } from "./question-card";
import { ITEM_DRAG_TYPE, LIBRARY_DRAG_TYPE, type Draft } from "./types";
import { TILE_ART, TILE_TYPES, TYPE_META } from "./type-meta";

/** Key of the add row for the questions that sit before the first section. */
const LEAD = "__lead";

/**
 * The form as the business edits it, in the approved design: header (logo,
 * company, title, description), then questions. Sections are optional: add
 * as many as needed, delete any of them (their questions stay). Questions and
 * whole sections can be dragged; a recommended question dropped here is added
 * at that spot.
 */
export function BuilderCanvas({
  draft,
  businessName,
  readOnly,
  onDraft,
}: {
  draft: Draft;
  businessName: string;
  readOnly: boolean;
  onDraft: (patch: Partial<Draft>) => void;
}) {
  const { questions, settings } = draft;
  const look = settings.look;
  const company = look.company?.trim() || businessName;
  const fileRef = useRef<HTMLInputElement>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [openAdd, setOpenAdd] = useState<string | null>(null);

  const setQuestions = (next: QuestionDefinition[]) => onDraft({ questions: next });
  const setLook = (patch: Partial<typeof look>) =>
    onDraft({ settings: { ...settings, look: { ...look, ...patch } } });

  const patchQuestion = (id: string, patch: Partial<QuestionDefinition>) =>
    setQuestions(
      questions.map((q) => {
        if (q.id !== id) return q;
        const next = { ...q, ...patch };
        if (next.type === "rating" && (next.levels ?? 5) !== 5) next.symbol = "number";
        return next;
      }),
    );

  const addAt = (question: QuestionDefinition, at: number) => {
    if (question.type !== "section" && !canAddQuestion(questions)) {
      toast.error(`A questionnaire can have at most ${L.questionsMax} questions.`);
      return;
    }
    if (question.type === "section" && questions.filter((q) => q.type === "section").length >= L.sectionsMax) {
      toast.error(`A questionnaire can have at most ${L.sectionsMax} sections.`);
      return;
    }
    setQuestions(insertAt(questions, question, at));
  };

  const addFromTile = (type: QuestionType, blockStart: number) => {
    addAt(newQuestion(type), sectionEnd(questions, blockStart));
    setOpenAdd(null);
  };

  const onLogoFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose an image file (PNG, JPG, SVG or WebP).");
      return;
    }
    if (file.size > 180_000) {
      toast.error("That logo is too large. Use an image under 180 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setLook({ logo: reader.result });
    };
    reader.readAsDataURL(file);
  };

  /** Where a drop on item `index` should insert: before a question, after a section heading. */
  const insertionIndex = (index: number | "end") =>
    index === "end" ? questions.length : questions[index].type === "section" ? index + 1 : index;

  const handleDrop = (event: React.DragEvent, index: number | "end") => {
    event.preventDefault();
    setOver(null);
    setDragging(null);
    setArmed(null);
    const libraryId = event.dataTransfer.getData(LIBRARY_DRAG_TYPE);
    const itemId = event.dataTransfer.getData(ITEM_DRAG_TYPE);

    if (libraryId) {
      const entry = libraryEntry(libraryId);
      if (entry) addAt(questionFromLibrary(entry, company), insertionIndex(index));
      return;
    }
    if (!itemId) return;
    const from = questions.findIndex((q) => q.id === itemId);
    if (from < 0) return;

    if (questions[from].type === "section") {
      const target =
        index === "end" ? questions.length : Math.max(0, sectionStart(questions, index));
      setQuestions(moveSection(questions, from, target));
      return;
    }
    const d = insertionIndex(index);
    setQuestions(moveItem(questions, from, d > from ? d - 1 : d));
  };

  const dragProps = (id: string, index: number) => ({
    draggable: armed === id,
    onDragStart: (event: React.DragEvent) => {
      if (armed !== id) return;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(ITEM_DRAG_TYPE, id);
      setDragging(id);
    },
    onDragEnd: () => {
      setDragging(null);
      setOver(null);
      setArmed(null);
    },
    onDragOver: (event: React.DragEvent) => {
      const types = Array.from(event.dataTransfer.types);
      if (types.includes(ITEM_DRAG_TYPE) || types.includes(LIBRARY_DRAG_TYPE)) {
        event.preventDefault();
        setOver(id);
      }
    },
    onDrop: (event: React.DragEvent) => handleDrop(event, index),
  });

  const grip = (id: string) => ({
    onPointerDown: () => setArmed(id),
    onPointerUp: () => setArmed((current) => (current === id ? null : current)),
  });

  const flag = (id: string) =>
    `${dragging === id ? " dragging" : ""}${over === id ? " over" : ""}`;

  function addRow(blockStart: number, key: string) {
    const open = openAdd === key;
    return (
      <div className="addrow" key={`add-${key}`}>
        <button
          type="button"
          className="addbtn"
          disabled={readOnly}
          aria-expanded={open}
          onClick={() => setOpenAdd(open ? null : key)}
        >
          <span className="plus">{open ? "×" : "+"}</span>Add new question
        </button>
        {open && (
          <div className="tiles">
            {TILE_TYPES.map((type) => {
              const art = TILE_ART[type];
              const meta = TYPE_META[type];
              return (
                <button
                  key={type}
                  type="button"
                  className="tile"
                  style={
                    {
                      "--tbg": art?.colors[0],
                      "--tfg": art?.colors[1],
                    } as React.CSSProperties
                  }
                  onClick={() => addFromTile(type, blockStart)}
                >
                  <span className="ti">
                    <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: art?.paths ?? "" }} />
                  </span>
                  <span className="tt">
                    <b>{meta.label}</b>
                    <small>{meta.hint}</small>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const sectionTotal = questions.filter((q) => q.type === "section").length;
  const blocks: React.ReactNode[] = [];
  let number = 0;
  let sectionNumber = 0;
  // The block being filled: its start index (-1 before the first section) and key.
  let current: { start: number; key: string } | null =
    questions.length === 0 || questions[0].type !== "section" ? { start: -1, key: LEAD } : null;

  questions.forEach((item, index) => {
    if (item.type === "section") {
      if (current) blocks.push(addRow(current.start, current.key));
      current = { start: index, key: item.id };
      sectionNumber += 1;
      blocks.push(
        <div
          key={item.id}
          className={`sec${flag(item.id)}`}
          {...dragProps(item.id, index)}
        >
          <div className="sbar">
            <button
              type="button"
              className="grip"
              aria-label="Drag section"
              title="Drag section"
              disabled={readOnly}
              {...grip(item.id)}
            >
              ⋮⋮
            </button>
            <span>
              Section {sectionNumber} of {sectionTotal}
            </span>
            <span className="sp" />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Move section up"
              disabled={readOnly || index === 0}
              onClick={() =>
                setQuestions(moveSection(questions, index, Math.max(0, sectionStart(questions, index - 1))))
              }
            >
              <ArrowUp />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Move section down"
              disabled={readOnly || sectionEnd(questions, index) >= questions.length}
              onClick={() =>
                setQuestions(moveSection(questions, index, sectionEnd(questions, sectionEnd(questions, index))))
              }
            >
              <ArrowDown />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-destructive hover:text-destructive"
              aria-label="Delete section"
              disabled={readOnly}
              onClick={() => setQuestions(removeItem(questions, index))}
            >
              <Trash2 />
            </Button>
          </div>
          <div className="spanel">
            <input
              type="text"
              className="stitle"
              value={item.label}
              maxLength={L.labelMax}
              placeholder="Section title"
              aria-label="Section title"
              disabled={readOnly}
              onChange={(event) => patchQuestion(item.id, { label: event.target.value })}
            />
            <input
              type="text"
              className="ssub"
              value={item.description ?? ""}
              maxLength={L.questionDescriptionMax}
              placeholder="Enter a subtitle"
              aria-label="Section subtitle"
              disabled={readOnly}
              onChange={(event) => patchQuestion(item.id, { description: event.target.value })}
            />
          </div>
        </div>,
      );
      return;
    }

    number += 1;
    blocks.push(
      <QuestionCard
        key={item.id}
        question={item}
        number={number}
        canMoveUp={index > 0}
        canMoveDown={index < questions.length - 1}
        readOnly={readOnly}
        grip={grip(item.id)}
        className={flag(item.id).trim()}
        rootProps={dragProps(item.id, index)}
        onChange={(patch) => patchQuestion(item.id, patch)}
        onMove={(delta) => setQuestions(moveItem(questions, index, index + delta))}
        onDuplicate={() => {
          if (!canAddQuestion(questions)) {
            toast.error(`A questionnaire can have at most ${L.questionsMax} questions.`);
            return;
          }
          setQuestions(duplicateItem(questions, index));
        }}
        onDelete={() => setQuestions(removeItem(questions, index))}
      />,
    );
  });
  if (current) blocks.push(addRow(current.start, current.key));

  const layout = look.layout === "centered" ? "center" : look.layout;

  return (
    <div className="stage" style={{ background: editorStageBackground(look) }}>
      <div className="sheet" style={editorCardVars(look) as React.CSSProperties}>
        <div className={`fhead ${layout}`}>
          <div className="brandrow">
            {look.logo ? (
              <span className="logoslot has">
                {/* eslint-disable-next-line @next/next/no-img-element -- a small data-URL logo uploaded by the business */}
                <img className="logo" src={look.logo} alt="Company logo" />
                <button
                  type="button"
                  className="lx"
                  aria-label="Remove logo"
                  title="Remove logo"
                  disabled={readOnly}
                  onClick={() => setLook({ logo: null })}
                >
                  ×
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="logoslot"
                title="Upload your logo"
                disabled={readOnly}
                onClick={() => fileRef.current?.click()}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 16V5M7 9l5-5 5 5M5 19h14" />
                </svg>
                <span>Add your logo</span>
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              style={{ display: "none" }}
              onChange={(event) => {
                onLogoFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <input
              className="brandin"
              value={look.company ?? ""}
              maxLength={L.companyMax}
              placeholder={businessName || "Company name"}
              aria-label="Company name"
              disabled={readOnly}
              onChange={(event) => setLook({ company: event.target.value })}
            />
          </div>
          <input
            className="ftitle"
            value={draft.title}
            maxLength={L.titleMax}
            placeholder="Enter a form title"
            aria-label="Form title"
            disabled={readOnly}
            onChange={(event) => onDraft({ title: event.target.value })}
          />
          <textarea
            className="fdesc"
            value={draft.description}
            maxLength={L.descriptionMax}
            rows={2}
            placeholder="It takes about a minute. Your answers help us improve."
            aria-label="Description"
            disabled={readOnly}
            onChange={(event) => onDraft({ description: event.target.value })}
          />
        </div>

        <div className="qs" style={{ paddingBottom: 0, paddingTop: 6, textAlign: "right" }}>
          <span className="hint">
            {questionCount(questions)} / {L.questionsMax} questions
          </span>
        </div>
        <div className="qs">{blocks}</div>
        <div className="qs" style={{ paddingTop: 0 }}>
          <div
            className={`dropend${over === "end" ? " over" : ""}`}
            onDragOver={(event) => {
              const types = Array.from(event.dataTransfer.types);
              if (types.includes(ITEM_DRAG_TYPE) || types.includes(LIBRARY_DRAG_TYPE)) {
                event.preventDefault();
                setOver("end");
              }
            }}
            onDragLeave={() => setOver((value) => (value === "end" ? null : value))}
            onDrop={(event) => handleDrop(event, "end")}
          >
            Drop a recommended question here
          </div>
        </div>
      </div>
    </div>
  );
}

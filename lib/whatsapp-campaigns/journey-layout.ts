/**
 * Where everything sits on the journey canvas. PURE.
 *
 * Left to right, one column per card. A split sits in the middle of its paths ("Else" always the lowest),
 * so the Start card ends up in the middle of the picture. A person may pull a card up or down; everything after
 * it on the same path comes with it. Columns never change, so lines always run forwards and a card added later
 * lands next to its neighbour.
 */
import { endsList, isSplit, pathsOf, type JourneyStep } from "./journey-config";
import type { Slot } from "./journey-tree";

export const CARD_W = 208;
export const CARD_H = 76;
const COL = CARD_W + 84;
const ROW = CARD_H + 44;
const PAD = 32;
/** How close to the canvas edge a card may be pulled. */
const EDGE = 8;

/** How far up (below zero) or down each pulled card has been moved, by step id. */
export type Shifts = Record<string, number>;
/** "If yes", "Else", or a button's text. */
export type PathLabel = string;

/** A line between two cards; its "+" sits in the middle. */
export type Link = { slot: Slot; from: string; to: string; label?: PathLabel; x1: number; y1: number; x2: number; y2: number };
/** The open end of a path: a short line and a "+". */
export type Stub = { slot: Slot; from: string; label?: PathLabel; x1: number; y1: number; x: number; y: number };

export type JourneyLayout = {
  /** Top-left corner of each card, "start" included. */
  cards: Map<string, { x: number; y: number }>;
  /** How far each card sits from its automatic height, counting the cards before it. */
  lift: Map<string, number>;
  links: Link[];
  stubs: Stub[];
  width: number;
  height: number;
};

/** How many rows a path needs: one, or the rows of all its paths when it ends in a split. */
function rows(list: JourneyStep[]): number {
  const last = list[list.length - 1];
  return last && isSplit(last) ? pathsOf(last).reduce((n, p) => n + rows(p.steps), 0) : 1;
}

/** The row (counted in rows from `top`) at which a path runs. */
function middle(list: JourneyStep[], top: number): number {
  const last = list[list.length - 1];
  if (!last || !isSplit(last)) return top + 0.5;
  const paths = pathsOf(last);
  const lowest = paths[paths.length - 1].steps;
  return (middle(paths[0].steps, top) + middle(lowest, top + rows(list) - rows(lowest))) / 2;
}

/** Height of the automatic arrangement, used to centre it on the screen. */
export function autoHeight(steps: JourneyStep[]): number {
  return rows(steps) * ROW - (ROW - CARD_H);
}

export function layoutJourney(steps: JourneyStep[], shifts: Shifts, origin: { x: number; y: number }): JourneyLayout {
  const out: JourneyLayout = { cards: new Map(), lift: new Map(), links: [], stubs: [], width: 0, height: 0 };
  const top = origin.y - (ROW - CARD_H) / 2;

  // Positions saved by the first version (an {x, y} pair) are ignored, which puts those cards back in line.
  const own = (id: string) => (Number.isFinite(shifts[id]) ? shifts[id] : 0);
  const place = (id: string, col: number, row: number, lift: number) => {
    const auto = top + row * ROW - CARD_H / 2;
    const y = Math.max(EDGE, auto + lift);
    out.lift.set(id, y - auto);
    out.cards.set(id, { x: origin.x + col * COL, y });
  };
  const right = (id: string) => {
    const c = out.cards.get(id)!;
    return { x1: c.x + CARD_W, y1: c.y + CARD_H / 2 };
  };

  const walk = (list: JourneyStep[], col: number, topRow: number, from: string, lift: number, owner: string | null, side: string | null, label?: PathLabel) => {
    const row = middle(list, topRow);
    let previous = from;
    let carried = lift;
    list.forEach((step, index) => {
      place(step.id, col + index, row, carried + own(step.id));
      carried = out.lift.get(step.id)!;
      const c = out.cards.get(step.id)!;
      out.links.push({ slot: { owner, side, index }, from: previous, to: step.id, label: index === 0 ? label : undefined, ...right(previous), x2: c.x, y2: c.y + CARD_H / 2 });
      previous = step.id;
      let pathTop = topRow;
      for (const p of pathsOf(step)) {
        walk(p.steps, col + index + 1, pathTop, step.id, carried, step.id, p.side, p.label);
        pathTop += rows(p.steps);
      }
    });
    const last = list[list.length - 1];
    if (last && endsList(last)) return;
    // The open end hangs level with the path it belongs to.
    out.stubs.push({
      slot: { owner, side, index: list.length },
      from: previous,
      label: list.length === 0 ? label : undefined,
      ...right(previous),
      x: origin.x + (col + list.length) * COL + 12,
      y: Math.max(EDGE + CARD_H / 2, top + row * ROW + carried),
    });
  };

  place("start", 0, middle(steps, 0), 0);
  walk(steps, 1, 0, "start", 0, null, null);

  for (const c of out.cards.values()) {
    out.width = Math.max(out.width, c.x + CARD_W + PAD);
    out.height = Math.max(out.height, c.y + CARD_H + PAD);
  }
  for (const s of out.stubs) {
    out.width = Math.max(out.width, s.x + PAD);
    out.height = Math.max(out.height, s.y + PAD);
  }
  return out;
}

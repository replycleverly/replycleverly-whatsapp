"use client";

/**
 * The picture of a journey: cards placed by journey-layout (and wherever the person has pulled them), with
 * lines that follow them. Every line has a "+", which is also where options and cards can be dropped.
 */
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { Play, Plus, TriangleAlert, type LucideIcon } from "lucide-react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MAX_JOURNEY_DEPTH, flattenJourney, indexJourney, type JourneyStep } from "@/lib/whatsapp-campaigns/journey-config";
import { CARD_H, CARD_W, type JourneyLayout, type PathLabel } from "@/lib/whatsapp-campaigns/journey-layout";
import type { PaletteKind, Slot } from "@/lib/whatsapp-campaigns/journey-tree";
import { cn } from "@/lib/utils";

import type { ApprovedTemplate } from "../values-editor";
import { PALETTE, PALETTE_GROUPS, TONE, cardText, kindOf, stepProblem, waitingProblems, type Tone } from "./meta";

export const slotId = (s: Slot) => `slot:${s.owner ?? ""}:${s.side ?? ""}:${s.index}`;

export type CanvasProps = {
  steps: JourneyStep[];
  layout: JourneyLayout;
  /** Size of the drawing surface (at least the visible area, so cards can be pulled anywhere in it). */
  size: { width: number; height: number };
  templates: ApprovedTemplate[];
  startTitle: string;
  startProblem: string | null;
  /** The journey starts when someone writes in. */
  writesIn?: boolean;
  selected: string | null;
  /** Something is being dragged that can be dropped on a "+". */
  dragging: boolean;
  /** The card being dragged right now, and whether it is being carried sideways to another place. */
  moving: { id: string; carrying: boolean } | null;
  /** Looking only: nothing can be added or moved. */
  readOnly?: boolean;
  onSelect: (id: string) => void;
  onAdd: (slot: Slot, kind: PaletteKind) => void;
};

export function CardFace({
  icon: Icon,
  tone,
  title,
  text,
  problem,
  selected,
  className,
}: {
  icon: LucideIcon;
  tone: Tone;
  title: string;
  text: string;
  problem?: string | null;
  selected?: boolean;
  className?: string;
}) {
  return (
    <span
      style={{ width: CARD_W, height: CARD_H }}
      className={cn(
        "relative flex shrink-0 items-center gap-2.5 rounded-[14px] border-[1.5px] bg-[var(--bg-elevated)] px-3 text-left shadow-sm transition-colors",
        selected ? "border-[var(--accent)] ring-2 ring-[var(--accent-border)]" : "border-[var(--border)] hover:border-[var(--accent-border)]",
        className,
      )}
    >
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-[10px]", TONE[tone])}>
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate font-display text-[13px] font-bold text-[var(--text-primary)]">{title}</span>
        <span className="mt-0.5 line-clamp-2 break-words text-[11.5px] text-muted-foreground" dir="auto">{text}</span>
      </span>
      {problem ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="absolute -right-2 -top-2 flex size-5 items-center justify-center rounded-full bg-orange-500 text-white shadow">
              <TriangleAlert className="size-3" aria-label={problem} />
            </span>
          </TooltipTrigger>
          <TooltipContent>{problem}</TooltipContent>
        </Tooltip>
      ) : null}
    </span>
  );
}

/** A card on the canvas: click to change it, drag to move it. The Start card stays where it is. */
function PlacedCard({ id, at, p, children }: { id: string; at: { x: number; y: number }; p: CanvasProps; children: React.ReactNode }) {
  const fixed = p.readOnly || id === "start";
  const drag = useDraggable({ id: `card:${id}`, data: { card: id }, disabled: fixed });
  const held = p.moving?.id === id;
  return (
    <button
      ref={drag.setNodeRef}
      type="button"
      data-step={id}
      className={cn("absolute rounded-[14px]", fixed ? "cursor-pointer" : "cursor-grab touch-none", held && "z-10 cursor-grabbing shadow-lg", held && p.moving?.carrying && "opacity-40")}
      style={{ left: at.x, top: at.y }}
      {...drag.attributes}
      {...drag.listeners}
      aria-disabled={false}
      onClick={() => p.onSelect(id)}
    >
      {children}
    </button>
  );
}

function PlusSlot({ slot, x, y, atEnd, depth, label, disabled, p }: { slot: Slot; x: number; y: number; atEnd: boolean; depth: number; label?: PathLabel; disabled: boolean; p: CanvasProps }) {
  const drop = useDroppable({ id: slotId(slot), data: { slot }, disabled });
  const setNodeRef = drop.setNodeRef;
  // A card pulled straight up or down never lands on a "+", so none of them light up for it.
  const isOver = drop.isOver && (!p.moving || p.moving.carrying);
  const allowed = (k: PaletteKind) => (k !== "end" || atEnd) && (depth < MAX_JOURNEY_DEPTH || (k !== "wait_for" && k !== "branch" && k !== "buttons"));
  return (
    <div ref={setNodeRef} className="absolute flex size-11 items-center justify-center" style={{ left: x - 22, top: y - 22 }}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={label ? `Add a step on the “${label}” path` : "Add a step here"}
            data-slot-button={slotId(slot)}
            className={cn(
              "flex items-center justify-center rounded-full border-[1.5px] bg-[var(--bg-elevated)] transition-all",
              isOver ? "size-11 border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]" : "size-6 border-[var(--border)] text-muted-foreground hover:border-[var(--accent)] hover:text-[var(--accent)]",
              p.dragging && !isOver && !disabled && "size-9 border-dashed border-[var(--accent)] text-[var(--accent)]",
            )}
          >
            <Plus className="size-3.5" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {PALETTE_GROUPS.flatMap((g) => g.kinds).filter(allowed).map((k) => {
            const Icon = PALETTE[k].icon;
            return (
              <DropdownMenuItem key={k} onSelect={() => p.onAdd(slot, k)}>
                <Icon className="size-4" aria-hidden /> {PALETTE[k].label}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Tag({ label, x, y }: { label: PathLabel; x: number; y: number }) {
  return (
    <span
      className={cn(
        "pointer-events-none absolute max-w-[110px] -translate-x-1/2 -translate-y-1/2 truncate whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold",
        label === "Else" ? "border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-300" : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
      )}
      style={{ left: x, top: y }}
    >
      {label}
    </span>
  );
}

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const bend = Math.max(36, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
};

export function JourneyCanvas(p: CanvasProps) {
  const { layout } = p;
  const index = indexJourney(p.steps);
  const waiting = waitingProblems(p.steps, p.templates);
  // How many splits a path is inside of.
  const depthOf = (slot: Slot) => (slot.owner ? (index.get(slot.owner)?.depth ?? 0) + 1 : 0);
  // Dropping a card on a line it already touches would change nothing, so those "+" stay out of its way.
  const beside = (from: string, to?: string) => p.moving !== null && (from === p.moving.id || to === p.moving.id);
  const start = layout.cards.get("start")!;
  const stubs = p.readOnly ? [] : layout.stubs;

  return (
    <div className="relative" style={{ width: p.size.width, height: p.size.height }} onClick={(e) => e.target === e.currentTarget && p.onSelect("")}>
      <svg className="pointer-events-none absolute inset-0" width={p.size.width} height={p.size.height} aria-hidden>
        {layout.links.map((l) => (
          <path key={`${l.from}>${l.to}`} d={curve(l.x1, l.y1, l.x2, l.y2)} fill="none" stroke="var(--text-muted)" strokeOpacity={0.45} strokeWidth={2} />
        ))}
        {stubs.map((s) => (
          <path key={slotId(s.slot)} d={curve(s.x1, s.y1, s.x, s.y)} fill="none" stroke="var(--text-muted)" strokeOpacity={0.45} strokeWidth={2} strokeDasharray="5 5" />
        ))}
      </svg>

      {layout.links.map((l) => {
        const x = (l.x1 + l.x2) / 2;
        const y = (l.y1 + l.y2) / 2;
        return (
          <div key={`${l.from}>${l.to}`}>
            {l.label ? <Tag label={l.label} x={x} y={y - (p.readOnly ? 0 : 24)} /> : null}
            {p.readOnly ? null : <PlusSlot slot={l.slot} x={x} y={y} atEnd={false} depth={depthOf(l.slot)} label={l.label} disabled={beside(l.from, l.to)} p={p} />}
          </div>
        );
      })}
      {stubs.map((s) => (
        <div key={slotId(s.slot)}>
          {s.label ? <Tag label={s.label} x={s.x} y={s.y - 24} /> : null}
          <PlusSlot slot={s.slot} x={s.x} y={s.y} atEnd depth={depthOf(s.slot)} label={s.label} disabled={beside(s.from)} p={p} />
        </div>
      ))}

      <PlacedCard id="start" at={start} p={p}>
        <CardFace icon={Play} tone="start" title="Start" text={p.startTitle} problem={p.readOnly ? null : p.startProblem} selected={p.selected === "start"} />
      </PlacedCard>
      {flattenJourney(p.steps).map((s) => {
        const at = layout.cards.get(s.id);
        if (!at) return null;
        const meta = PALETTE[kindOf(s)];
        return (
          <PlacedCard key={s.id} id={s.id} at={at} p={p}>
            <CardFace icon={meta.icon} tone={meta.tone} title={meta.label} text={cardText(s, p.templates)} problem={p.readOnly ? null : (stepProblem(s, p.templates, p.writesIn) ?? waiting.get(s.id))} selected={p.selected === s.id} />
          </PlacedCard>
        );
      })}
    </div>
  );
}

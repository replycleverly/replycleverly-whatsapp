"use client";

import { DndContext, DragOverlay, PointerSensor, closestCenter, pointerWithin, useDraggable, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from "@dnd-kit/core";
import { ArrowLeft, CalendarDays, Eye, LayoutGrid, Maximize, MessageCircle, Minus, Pause, Pencil, Play, Plus, Save, Settings2, Undo2, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { setAutomationStatusAction } from "@/lib/whatsapp-campaigns/automation-actions";
import { saveJourneyAction } from "@/lib/whatsapp-campaigns/journey-actions";
import {
  buttonPaths,
  cleanKeywords,
  countSends,
  describeStart,
  flattenJourney,
  isSplit,
  pathsOf,
  startOf,
  validateJourneyConfig,
  type JourneyConfig,
  type JourneyStart,
} from "@/lib/whatsapp-campaigns/journey-config";
import { CARD_H, autoHeight, layoutJourney } from "@/lib/whatsapp-campaigns/journey-layout";
import { buttonsBefore } from "@/lib/whatsapp-campaigns/journey-reactions";
import { journeyState, type JourneyState } from "@/lib/whatsapp-campaigns/journey-schedule";
import {
  insertStep,
  itemStep,
  moveStep,
  presetJourney,
  removeStep,
  updateStep,
  whereIs,
  type PaletteKind,
  type PresetKey,
  type Slot,
  type TreeResult,
} from "@/lib/whatsapp-campaigns/journey-tree";
import { cn } from "@/lib/utils";

import { AddDialog, ImportDialog } from "../contacts-view";
import type { ApprovedTemplate } from "../values-editor";
import { CardFace, JourneyCanvas } from "./canvas";
import { PALETTE, PALETTE_GROUPS, TONE, cardText, kindOf, quickRepliesOf, stepProblem, waitingProblems, type Tone } from "./meta";
import { PanelShell, SettingsPanel, StartPanel, StepPanel, startChange, type ConnectionOption } from "./panels";

const LIST_HREF = "/dashboard/marketing/whatsapp/automations";

export type JourneyBuilderProps = {
  templates: ApprovedTemplate[];
  customFields: string[];
  lists: { tag: string; count: number }[];
  connections: ConnectionOption[];
  initial: { id: string; name: string; status: "draft" | "active" | "paused"; config: JourneyConfig } | null;
  preset: PresetKey | null;
  /** "View": the picture only. `editHref` is where changing it happens. */
  view?: { editHref: string; reportHref: string | null } | null;
};

type Snapshot = { name: string; config: JourneyConfig };
type StartType = JourneyStart["type"];
type Dragged = { kind?: PaletteKind; start?: StartType; card?: string };

const START_OPTIONS: Record<StartType, { label: string; icon: LucideIcon; help: string }> = {
  list: { label: "Joins a list", icon: Users, help: "When someone is added." },
  date: { label: "Date on contact", icon: CalendarDays, help: "Birthday, renewal date." },
  message: { label: "Sends a message", icon: MessageCircle, help: "They type a word, like PRICE." },
};

const STATE_LABEL: Record<JourneyState, string> = { draft: "Draft", scheduled: "Scheduled", on: "On", paused: "Paused", ended: "Ended" };

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Dragging a card this far sideways (in screen pixels) means "put it somewhere else", not "move it up or down". */
const SIDEWAYS = 90;

/** Options may be let go near a "+"; a card must be let go right on one. */
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (hits.length || (args.active.data.current as Dragged | undefined)?.card) return hits;
  const pointer = args.pointerCoordinates;
  return closestCenter(args).filter((hit) => {
    const rect = args.droppableRects.get(hit.id);
    return !!rect && !!pointer && Math.hypot(rect.left + rect.width / 2 - pointer.x, rect.top + rect.height / 2 - pointer.y) < 110;
  });
};

export function JourneyBuilder({ templates, customFields, lists, connections, initial, preset, view = null }: JourneyBuilderProps) {
  const router = useRouter();
  const [doc, setDoc] = useState<Snapshot>(() => (initial ? { name: initial.name, config: initial.config } : presetJourney(preset ?? "blank")));
  const [id, setId] = useState(initial?.id ?? null);
  const [status, setStatus] = useState(initial?.status ?? "draft");
  const [history, setHistory] = useState<Snapshot[]>([]);
  // A ready-made journey opens on "Start", the first thing to fill in; a blank sheet opens with nothing on top of it.
  const [selected, setSelected] = useState<string | null>(!initial && preset && preset !== "blank" ? "start" : null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [adding, setAdding] = useState<"import" | "one" | null>(null);
  const [moving, setMoving] = useState<{ id: string; y: number; carrying: boolean } | null>(null);
  const [screen, setScreen] = useState({ width: 900, height: 560 });
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"publish" | "leave" | null>(null);
  const lastEdit = useRef<{ key: string; at: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const { name, config } = doc;
  const all = flattenJourney(config.steps);
  const step = all.find((s) => s.id === selected) ?? null;

  /* Where everything is drawn: centred up and down, plus wherever cards have been pulled. */
  const originY = Math.max(40, (screen.height / zoom - autoHeight(config.steps)) / 2);
  const shifts = { ...(config.layout ?? {}) };
  if (moving && !moving.carrying) shifts[moving.id] = (Number(shifts[moving.id]) || 0) + moving.y;
  const layout = layoutJourney(config.steps, shifts, { x: 32, y: originY });
  const size = { width: Math.max(layout.width, screen.width / zoom), height: Math.max(layout.height, screen.height / zoom) };
  const tidy = Object.keys(config.layout ?? {}).length === 0;
  const start = startOf(config);
  const startProblem =
    start.type === "list" ? (config.tag.trim() ? null : "Choose the list that starts the journey.")
    : start.type === "message" ? (cleanKeywords(start.keywords).length ? null : "Type the word that starts the journey.")
    : start.dateField.trim() ? null : "Choose which date starts it.";
  const state = journeyState(status, config, new Date());

  // A new journey takes the time zone of the computer it is made on.
  useEffect(() => {
    if (!initial) setDoc((d) => ({ ...d, config: { ...d.config, timezone: browserZone() } }));
  }, [initial]);

  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const watch = new ResizeObserver(() => setScreen({ width: box.clientWidth, height: box.clientHeight }));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  // A long journey opens zoomed out a little, so more of it is in view.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const wide = layoutJourney(doc.config.steps, {}, { x: 32, y: 40 }).width;
    setZoom(Math.max(0.7, Math.min(1, Math.floor((box.clientWidth / wide) * 20) / 20)));
    // Only when the screen opens, never while someone is editing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A card that was just added or clicked is brought into view, without moving the rest of the page.
  useEffect(() => {
    const box = scroller.current;
    const card = selected ? box?.querySelector(`[data-step="${CSS.escape(selected)}"]`) : null;
    if (!box || !card) return;
    const b = box.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    const off = (low: number, high: number, from: number, to: number) => (low < from ? low - from - 24 : high > to ? high - to + 24 : 0);
    box.scrollBy({ left: off(c.left, c.right, b.left, b.right), top: off(c.top, c.bottom, b.top, b.bottom), behavior: "smooth" });
  }, [selected, all.length, screen.width]);

  /** Every edit goes through here, so it can be undone. Typing in one box counts as one edit. */
  const change = useCallback(
    (next: Partial<Snapshot>, key = "") => {
      const now = Date.now();
      const sameBox = key !== "" && lastEdit.current?.key === key && now - lastEdit.current.at < 1200;
      lastEdit.current = { key, at: now };
      if (!sameBox) setHistory((h) => [...h.slice(-49), doc]);
      setDoc({ ...doc, ...next });
      setDirty(true);
      setError(null);
    },
    [doc],
  );
  const set = (patch: Partial<JourneyConfig>) => change({ config: { ...config, ...patch } }, Object.keys(patch).join());

  const undo = useCallback(() => {
    const previous = history[history.length - 1];
    if (!previous) return;
    lastEdit.current = null;
    setHistory((h) => h.slice(0, -1));
    setDoc(previous);
    setDirty(true);
    setError(null);
  }, [history]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
      // Inside a text box the browser's own undo is what people expect.
      if ((e.target as HTMLElement | null)?.closest("input, textarea, [contenteditable='true']")) return;
      e.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function apply(r: TreeResult, select?: string, positions = config.layout) {
    if (!r.ok) return void toast.error(r.error);
    change({ config: { ...config, steps: r.steps, layout: positions } });
    if (select) setSelected(select);
  }

  function add(slot: Slot, kind: PaletteKind) {
    let s = itemStep(kind);
    if (s.type === "buttons") {
      // Start with one path for each button of the message above.
      const texts = buttonsBefore(config.steps, slot, quickRepliesOf(templates));
      if (texts.length) s = { ...s, paths: buttonPaths(texts) };
    }
    apply(insertStep(config.steps, slot, s), s.id);
  }

  /** Clicking an option puts it at the end of the main line (or the first path after a split). */
  function addAtEnd(kind: PaletteKind) {
    let list = config.steps;
    let owner: string | null = null;
    let side: string | null = null;
    for (;;) {
      const last = list[list.length - 1];
      if (!last || !isSplit(last)) break;
      const first = pathsOf(last)[0];
      owner = last.id;
      side = first.side;
      list = first.steps;
    }
    if (list[list.length - 1]?.type === "end") return void toast.error("That path has ended. Use a “+” on another line.");
    add({ owner, side, index: list.length }, kind);
  }

  function setStartType(type: StartType) {
    if (start.type !== type) set(startChange(type));
    setSelected("start");
  }

  function onDragEnd(e: DragEndEvent) {
    setDragged(null);
    setMoving(null);
    const what = e.active.data.current as Dragged | undefined;
    const where = e.over?.data.current as { slot?: Slot } | undefined;
    if (!what) return;

    if (what.card) {
      const id = what.card;
      // Carried sideways onto a "+": it takes that place in the journey. Pulled up or down: it only moves on screen.
      if (Math.abs(e.delta.x) > SIDEWAYS) {
        if (!where?.slot) return;
        const positions = { ...(config.layout ?? {}) };
        delete positions[id];
        return apply(moveStep(config.steps, id, where.slot), undefined, positions);
      }
      const lifted = layout.lift.get(id);
      const before = layoutJourney(config.steps, config.layout ?? {}, { x: 32, y: originY }).lift.get(id);
      const moved = Math.round((lifted ?? 0) - (before ?? 0));
      if (!moved) return;
      change({ config: { ...config, layout: { ...config.layout, [id]: Math.round((Number(config.layout?.[id]) || 0) + moved) } } });
      return;
    }
    if (what.start) return setStartType(what.start);
    if (what.kind && where?.slot) add(where.slot, what.kind);
  }

  /** Zoom out until the whole journey, as it is now, is in view. */
  function fit() {
    const box = scroller.current;
    if (!box) return;
    const cards = [...layout.cards.values()];
    const tall = Math.max(...cards.map((c) => c.y)) - Math.min(...cards.map((c) => c.y)) + CARD_H + 120;
    setZoom(Math.max(0.4, Math.floor(Math.min(box.clientWidth / layout.width, box.clientHeight / tall, 1) * 20) / 20));
    box.scrollTo({ left: 0, top: 0 });
  }

  async function save(publish: boolean) {
    if (!name.trim()) {
      setSelected("settings");
      return void setError("Give the journey a name.");
    }
    setBusy(true);
    const r = await saveJourneyAction({ automationId: id, name, config, activate: publish });
    setBusy(false);
    if ("error" in r) return void setError(r.error);
    setDirty(false);
    setId(r.automationId);
    setStatus(r.status as typeof status);
    if (publish) {
      toast.success("Journey published.");
      router.push(LIST_HREF);
      router.refresh();
      return;
    }
    window.history.replaceState(null, "", `?id=${r.automationId}`);
    toast.success(status === "draft" ? "Draft saved." : "Changes saved.");
  }

  /** Point at the first thing that is missing, before asking the server. */
  function askPublish() {
    const writesIn = start.type === "message";
    const unfinished = all.find((s) => stepProblem(s, templates, writesIn));
    if (!name.trim()) {
      setSelected("settings");
      return void setError("Give the journey a name.");
    }
    if (startProblem) {
      setSelected("start");
      return void setError(startProblem);
    }
    if (unfinished) {
      setSelected(unfinished.id);
      return void setError(`A card still needs something: ${stepProblem(unfinished, templates, writesIn)}`);
    }
    const [waiting] = waitingProblems(config.steps, templates);
    if (waiting) {
      setSelected(waiting[0]);
      return void setError(waiting[1]);
    }
    const problem = validateJourneyConfig(config)[0];
    if (problem) {
      setSelected("settings");
      return void setError(problem);
    }
    setConfirm("publish");
  }

  async function pause() {
    if (!id) return;
    setBusy(true);
    const r = await setAutomationStatusAction(id, "paused");
    setBusy(false);
    if ("error" in r) return void setError(r.error);
    setStatus("paused");
    toast.success("Journey paused.");
  }

  const draggedKind = dragged?.kind ?? null;
  const carried = moving?.carrying ? all.find((s) => s.id === moving.id) : null;
  const viewed = view && selected ? all.find((s) => s.id === selected) : null;

  return (
    <TooltipProvider>
      <DndContext
        id="journey-builder"
        sensors={sensors}
        collisionDetection={collide}
        onDragStart={(e) => setDragged((e.active.data.current as Dragged) ?? null)}
        onDragMove={(e) => {
          const card = (e.active.data.current as Dragged | undefined)?.card;
          if (card) setMoving({ id: card, y: e.delta.y / zoom, carrying: Math.abs(e.delta.x) > SIDEWAYS });
        }}
        onDragCancel={() => {
          setDragged(null);
          setMoving(null);
        }}
        onDragEnd={onDragEnd}
      >
        <div className="flex h-full w-full flex-col overflow-hidden">
          <header className="flex flex-wrap items-center gap-2 border-b border-border bg-[var(--bg-elevated)] px-4 py-2.5">
            <button type="button" className="btn-secondary" onClick={() => (dirty ? setConfirm("leave") : router.push(LIST_HREF))}>
              <ArrowLeft className="size-3.5" aria-hidden /> Journeys
            </button>
            {view ? (
              <h1 className="min-w-[160px] flex-1 truncate px-2 font-display text-[17px] font-bold">{name}</h1>
            ) : (
            <input
              aria-label="Journey name"
              value={name}
              maxLength={120}
              placeholder="Name this journey"
              onChange={(e) => change({ name: e.target.value }, "name")}
              className="min-w-[160px] flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1.5 font-display text-[17px] font-bold hover:border-border focus:border-[var(--accent)] focus:outline-none"
            />
            )}
            <span className={cn("rounded-full px-2.5 py-1 text-[12px] font-bold", state === "on" ? TONE.message : state === "paused" ? TONE.wait : TONE.action)}>{STATE_LABEL[state]}</span>
            {view ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><Eye className="size-3.5" aria-hidden /> Viewing only</span>
                {view.reportHref ? <Link href={view.reportHref} className="btn-secondary">Report</Link> : null}
                <Link href={view.editHref} className="btn-accent"><Pencil className="size-3.5" aria-hidden /> Edit</Link>
              </>
            ) : (
              <>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <button type="button" className="btn-secondary" onClick={undo} disabled={history.length === 0}>
                    <Undo2 className="size-3.5" aria-hidden /> Undo
                  </button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{history.length ? "Undo the last change" : "Nothing to undo yet"}</TooltipContent>
            </Tooltip>
            <button type="button" className="btn-secondary" onClick={() => setSelected("settings")}>
              <Settings2 className="size-3.5" aria-hidden /> Journey settings
            </button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => void save(false)}>
              <Save className="size-3.5" aria-hidden /> {status === "draft" ? "Save draft" : "Save changes"}
            </button>
            {status === "active" ? (
              <button type="button" className="btn-accent" disabled={busy} onClick={() => void pause()}>
                <Pause className="size-3.5" aria-hidden /> Pause
              </button>
            ) : (
              <button type="button" className="btn-accent" disabled={busy} onClick={askPublish}>
                <Play className="size-3.5" aria-hidden /> {status === "paused" ? "Switch on" : "Publish"}
              </button>
            )}
              </>
            )}
          </header>

          {error ? (
            <Alert variant="destructive" className="m-3 w-auto">
              <AlertTitle>Please fix this first</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="relative flex min-h-0 flex-1">
            {view ? null : (
            <nav aria-label="Things you can add" className="w-[220px] shrink-0 space-y-4 overflow-y-auto border-r border-border bg-[var(--bg-elevated)] p-3">
              <PaletteGroup title="Start when">
                {(Object.keys(START_OPTIONS) as StartType[]).map((t) => (
                  <PaletteItem key={t} id={`start:${t}`} data={{ start: t }} icon={START_OPTIONS[t].icon} tone="start" label={START_OPTIONS[t].label} help={START_OPTIONS[t].help} onClick={() => setStartType(t)} />
                ))}
              </PaletteGroup>
              {PALETTE_GROUPS.map((g) => (
                <PaletteGroup key={g.title} title={g.title}>
                  {g.kinds.map((k) => (
                    <PaletteItem key={k} id={`new:${k}`} data={{ kind: k }} icon={PALETTE[k].icon} tone={PALETTE[k].tone} label={PALETTE[k].label} help={PALETTE[k].help} onClick={() => addAtEnd(k)} />
                  ))}
                </PaletteGroup>
              ))}
              <p className="text-[11.5px] text-muted-foreground">Drag onto a “+”, or click a “+” on a line. Pull a card up or down to arrange it; drag it sideways onto a “+” to change the order.</p>
            </nav>
            )}

            <div className="relative min-w-0 flex-1">
              {config.steps.length === 0 && !view ? (
                <p className="pointer-events-none absolute inset-x-4 top-4 z-10 mx-auto w-fit max-w-[440px] rounded-lg border border-dashed border-border bg-[var(--bg-elevated)] px-4 py-2.5 text-center text-[13px] text-muted-foreground">
                  A blank sheet. Click <b>Start</b> to choose who it is for, then click the <b>+</b> or drag a card onto it.
                </p>
              ) : null}
              <div ref={scroller} className="h-full w-full overflow-auto bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-[length:18px_18px]">
                <div className="w-max" style={{ zoom }}>
                  <JourneyCanvas
                    steps={config.steps}
                    layout={layout}
                    size={size}
                    templates={templates}
                    startTitle={describeStart(config)}
                    startProblem={startProblem}
                    writesIn={start.type === "message"}
                    selected={selected}
                    dragging={!!(dragged?.kind || moving?.carrying)}
                    moving={moving}
                    readOnly={!!view}
                    onSelect={(id) => setSelected(id || null)}
                    onAdd={add}
                  />
                </div>
              </div>
              <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-lg border border-border bg-[var(--bg-elevated)] p-1 shadow-sm">
                <ZoomButton label="Zoom out" icon={Minus} onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.1) * 10) / 10))} />
                <span className="w-11 text-center text-[12px] tabular-nums">{Math.round(zoom * 100)}%</span>
                <ZoomButton label="Zoom in" icon={Plus} onClick={() => setZoom((z) => Math.min(1.5, Math.round((z + 0.1) * 10) / 10))} />
                <ZoomButton label="Fit to screen" icon={Maximize} onClick={fit} />
                {view || tidy ? null : (
                  <ZoomButton label="Tidy up: put the cards back in line" icon={LayoutGrid} onClick={() => change({ config: { ...config, layout: undefined } })} />
                )}
              </div>
            </div>

            {view ? (
              viewed || selected === "start" ? (
                <PanelShell title={viewed ? PALETTE[kindOf(viewed)].label : "Start when"} onClose={() => setSelected(null)}>
                  <p className="whitespace-pre-wrap break-words text-[13.5px]" dir="auto">{viewed ? cardText(viewed, templates) : describeStart(config)}</p>
                </PanelShell>
              ) : null
            ) : selected === "settings" ? (
              <SettingsPanel name={name} onName={(v) => change({ name: v }, "name")} config={config} set={set} connections={connections} onClose={() => setSelected(null)} />
            ) : selected === "start" ? (
              <StartPanel config={config} set={set} lists={lists} customFields={customFields} onImport={() => setAdding("import")} onAddContact={() => setAdding("one")} onClose={() => setSelected(null)} />
            ) : step ? (
              <StepPanel
                key={step.id}
                waiting={waitingProblems(config.steps, templates).get(step.id)}
                buttons={step.type === "buttons" ? buttonsBefore(config.steps, whereIs(config.steps, step.id)!, quickRepliesOf(templates)) : []}
                step={step}
                templates={templates}
                customFields={customFields}
                connectionId={config.connectionId}
                writesIn={start.type === "message"}
                onChange={(s) => change({ config: { ...config, steps: updateStep(config.steps, s) } }, s.id)}
                onDelete={() => setDeleting(step.id)}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </div>
        </div>

        <DragOverlay dropAnimation={null}>
          {draggedKind ? (
            <CardFace icon={PALETTE[draggedKind].icon} tone={PALETTE[draggedKind].tone} title={PALETTE[draggedKind].label} text="Drop on a “+”" className="cursor-grabbing opacity-90 shadow-lg" />
          ) : carried ? (
            <CardFace icon={PALETTE[kindOf(carried)].icon} tone={PALETTE[kindOf(carried)].tone} title={PALETTE[kindOf(carried)].label} text="Drop on a “+” to move it there" className="cursor-grabbing opacity-90 shadow-lg" />
          ) : dragged?.start ? (
            <CardFace icon={START_OPTIONS[dragged.start].icon} tone="start" title={START_OPTIONS[dragged.start].label} text="Let go anywhere" className="opacity-90 shadow-lg" />
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* Adding people refreshes the page's lists and date columns; the journey on screen stays as it is. */}
      <ImportDialog open={adding === "import"} onOpenChange={(o) => !o && setAdding(null)} onDone={() => router.refresh()} existingLists={lists.map((l) => l.tag)} />
      <AddDialog open={adding === "one"} onOpenChange={(o) => !o && setAdding(null)} onDone={() => router.refresh()} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this card?</AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const s = all.find((x) => x.id === deleting);
                const inside = s ? flattenJourney([s]).length - 1 : 0;
                return inside > 0 ? `This also removes the ${inside} card${inside === 1 ? "" : "s"} on its paths. ` : "";
              })()}
              You can bring it back with Undo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting) change({ config: { ...config, steps: removeStep(config.steps, deleting) } });
                setDeleting(null);
                setSelected(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirm === "publish"} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{status === "paused" ? "Switch this journey on?" : "Publish this journey?"}</AlertDialogTitle>
            <AlertDialogDescription>
              Starts when: {describeStart(config)}. It has {countSends(config.steps)} message{countSends(config.steps) === 1 ? "" : "s"}.
              {config.enrolExisting && start.type === "list" ? " Everyone already in the list starts right away." : ""} Meta bills each message to your
              WhatsApp account.{start.type === "message" ? " If you use the AI assistant on this number, it may answer the same message too." : ""} Customers who opted out never receive it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction onClick={() => void save(true)}>{status === "paused" ? "Switch on" : "Publish"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirm === "leave"} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>Your changes since the last save will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay here</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDirty(false);
                router.push(LIST_HREF);
              }}
            >
              Leave
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
}

function PaletteGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function PaletteItem({ id, data, icon: Icon, tone, label, help, onClick }: { id: string; data: Dragged; icon: LucideIcon; tone: Tone; label: string; help: string; onClick: () => void }) {
  const { setNodeRef, attributes, listeners } = useDraggable({ id, data });
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-palette={id}
      className="flex w-full cursor-grab touch-none items-center gap-2 rounded-[10px] border border-border bg-[var(--bg-elevated)] px-2 py-1.5 text-left text-[12.5px] font-semibold hover:border-[var(--accent)]"
      {...attributes}
      {...listeners}
      onClick={onClick}
    >
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-[8px]", TONE[tone])}>
        <Icon className="size-3.5" aria-hidden />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block">{label}</span>
        <span className="block text-[11px] font-normal text-muted-foreground">{help}</span>
      </span>
    </button>
  );
}

function ZoomButton({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="flex size-7 items-center justify-center rounded-md hover:bg-[var(--bg-hover)]">
      <Icon className="size-3.5" aria-hidden />
    </button>
  );
}

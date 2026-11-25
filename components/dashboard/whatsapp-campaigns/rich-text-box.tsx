"use client";

import { Bold, Braces, Italic, Smile, Strikethrough } from "lucide-react";
import { useRef } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { variableCount } from "@/lib/whatsapp-campaigns/template-schema";
import { toggleMarker } from "@/lib/whatsapp-campaigns/wa-format";
import { cn } from "@/lib/utils";

const EMOJI = [
  "😀", "😊", "😍", "🥳", "🎉", "🎁", "🔥", "⭐", "✨", "💥", "👍", "👋", "🙏", "💯", "❤️", "💙",
  "🛍️", "🛒", "🏷️", "💸", "💰", "🎟️", "⏰", "📅", "📍", "📞", "✅", "❗", "🆕", "🚚", "📦", "🍽️",
  "☕", "🍰", "🌟", "🌙", "🕌", "🏖️", "✈️", "🏠", "💼", "📣", "🔔", "🎯", "🧡", "💚", "😉", "🤝",
];

/**
 * The message box of a template: a text area with the WhatsApp formatting toolbar (bold, italic,
 * strikethrough, emoji) and an "Add variable" button that inserts the next {{n}}.
 */
export function RichTextBox({
  value,
  onChange,
  max,
  placeholder,
  invalid,
  rows = 6,
  id,
  allowVariables = true,
  onVariableAdded,
}: {
  value: string;
  onChange: (v: string) => void;
  max: number;
  placeholder?: string;
  invalid?: boolean;
  rows?: number;
  id?: string;
  allowVariables?: boolean;
  onVariableAdded?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const apply = (fn: (start: number, end: number) => { value: string; start: number; end: number }) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? start;
    const next = fn(start, end);
    onChange(next.value);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.start, next.end);
    });
  };

  const insert = (text: string) =>
    apply((s, e) => ({ value: value.slice(0, s) + text + value.slice(e), start: s + text.length, end: s + text.length }));

  const tools = [
    { label: "Bold", icon: Bold, run: () => apply((s, e) => toggleMarker(value, s, e, "*")) },
    { label: "Italic", icon: Italic, run: () => apply((s, e) => toggleMarker(value, s, e, "_")) },
    { label: "Strikethrough", icon: Strikethrough, run: () => apply((s, e) => toggleMarker(value, s, e, "~")) },
  ];

  return (
    <div className={cn("overflow-hidden rounded-xl border bg-[var(--bg-elevated)] transition-shadow focus-within:ring-2 focus-within:ring-[var(--accent)]/30", invalid ? "border-red-500" : "border-[var(--border)]")}>
      <div className="flex flex-wrap items-center gap-0.5 border-b border-[var(--border)] bg-[var(--bg-hover)]/50 px-2 py-1.5">
        {tools.map((t) => (
          <button
            key={t.label}
            type="button"
            title={t.label}
            aria-label={t.label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={t.run}
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--bg-hover)] hover:text-foreground"
          >
            <t.icon className="size-4" aria-hidden />
          </button>
        ))}
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              title="Emoji"
              aria-label="Emoji"
              onMouseDown={(e) => e.preventDefault()}
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--bg-hover)] hover:text-foreground"
            >
              <Smile className="size-4" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[272px] p-2">
            <div className="grid grid-cols-8 gap-0.5">
              {EMOJI.map((e) => (
                <button key={e} type="button" onClick={() => insert(e)} className="flex size-8 items-center justify-center rounded-md text-[18px] hover:bg-[var(--bg-hover)]">
                  {e}
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
        {allowVariables ? (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              insert(`{{${variableCount(value) + 1}}}`);
              onVariableAdded?.();
            }}
            className="ml-auto flex h-8 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] font-medium hover:bg-[var(--bg-hover)]"
          >
            <Braces className="size-3.5" aria-hidden /> Add variable
          </button>
        ) : null}
      </div>
      <textarea
        id={id}
        ref={ref}
        value={value}
        rows={rows}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="block w-full resize-y bg-transparent px-3.5 py-3 text-[14px] leading-relaxed outline-none placeholder:text-muted-foreground/70"
      />
      <div className="flex items-center justify-between border-t border-[var(--border)] px-3 py-1.5 text-[11.5px] text-muted-foreground">
        <span>
          Use *bold*, _italic_, ~strikethrough~{allowVariables ? ", and {{1}} for details that change per customer" : ""}
        </span>
        <span className={cn("tabular-nums", value.length > max && "font-semibold text-red-600")}>
          {value.length}/{max}
        </span>
      </div>
    </div>
  );
}

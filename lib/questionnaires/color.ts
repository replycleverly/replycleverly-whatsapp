/**
 * Colour helpers for the customer-facing form: the business picks a brand
 * colour, a form colour and a background, and text colours follow so the form
 * stays readable on any of them. Isomorphic.
 */

import { DEFAULT_LOOK, type FormLook } from "./definitions";

function channel(value: number): number {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance of a #RRGGBB colour, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  if (h.length !== 6) return 1;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function isDark(hex: string): boolean {
  return luminance(hex) < 0.35;
}

/** Black or white, whichever reads on top of `hex`. */
export function readableOn(hex: string): string {
  return luminance(hex) < 0.5 ? "#FFFFFF" : "#111827";
}

/**
 * CSS custom properties that re-theme the dashboard's own tokens inside the
 * form card, so every shadcn control picks up the business's colours.
 */
export function formThemeVars(look: FormLook): Record<string, string> {
  const dark = isDark(look.formColor);
  return {
    "--card": look.formColor,
    "--card-foreground": dark ? "#F9FAFB" : "#111827",
    "--foreground": dark ? "#F9FAFB" : "#111827",
    "--muted-foreground": dark ? "#CBD5E1" : "#4B5563",
    "--border": dark ? "rgba(255,255,255,0.22)" : "#E2E8F0",
    "--primary": look.accent,
    "--primary-foreground": readableOn(look.accent),
    "--ring": look.accent,
  };
}

/**
 * The approved design's own tokens for a form card: `--form` is the brand
 * colour, `--surface` the form colour, and on a dark form the text and line
 * colours flip to light ones.
 */
export function formCardVars(look: FormLook): Record<string, string> {
  const dark = isDark(look.formColor);
  return {
    "--form": look.accent,
    "--surface": look.formColor,
    "--ink": dark ? "#FFFFFF" : "#111827",
    "--body": dark ? "#E5E7EB" : "#374151",
    "--muted": dark ? "#CBD5E1" : "#4B5563",
    "--dim": dark ? "#94A3B8" : "#9CA3AF",
    "--line": dark ? "rgba(255,255,255,.22)" : "#E2E8F0",
    "--surface-2": dark ? "rgba(255,255,255,.08)" : "#F1F5F9",
    "--brand-soft": dark ? "rgba(255,255,255,.12)" : "rgba(26,53,216,.08)",
    "--detractor": "#DC2626",
    color: dark ? "#E5E7EB" : "#374151",
  };
}

/** True while the form colours are still the untouched defaults. */
export function hasDefaultColors(look: FormLook): boolean {
  return (
    look.formColor.toUpperCase() === DEFAULT_LOOK.formColor.toUpperCase() &&
    look.backgroundColor.toUpperCase() === DEFAULT_LOOK.backgroundColor.toUpperCase()
  );
}

/**
 * Inside the dashboard (builder and preview), a form still on the default
 * colours follows the dashboard theme, so it is dark in dark mode. A form the
 * business has coloured keeps exactly those colours. Customers always get
 * the saved colours: this is never used on the public page.
 */
export function editorCardVars(look: FormLook): Record<string, string> {
  return hasDefaultColors(look) ? { "--form": look.accent } : formCardVars(look);
}

/** Stage background for the same case; undefined lets the theme show. */
export function editorStageBackground(look: FormLook): string | undefined {
  return hasDefaultColors(look) ? undefined : look.backgroundColor;
}

/**
 * Fonts offered by the Appearance step's Font Family select, and the only
 * values the widget honours.
 *
 * `Inter` ships with the widget (the <link> in public/widget/frame.html) and
 * `system-ui` needs no download; every other family is fetched from Google
 * Fonts by the widget at runtime. frame.html keeps its OWN copy of the
 * downloadable families (`GOOGLE_FONT_FAMILIES`) because it is a static asset
 * with no bundler — keep the two lists in sync.
 *
 * Client-safe (no server-only imports).
 */

export const WIDGET_FONT_OPTIONS = [
  "Inter",
  "Open Sans",
  "Roboto",
  "Lato",
  "Poppins",
  "Montserrat",
  "Nunito",
  "Work Sans",
  "system-ui",
] as const;

export type WidgetFontOption = (typeof WIDGET_FONT_OPTIONS)[number];

export const DEFAULT_WIDGET_FONT: WidgetFontOption = "Inter";

export function isWidgetFont(value: unknown): value is WidgetFontOption {
  return (
    typeof value === "string" &&
    (WIDGET_FONT_OPTIONS as readonly string[]).includes(value)
  );
}

/**
 * Coerce a stored value to a supported font. Anything else (a family saved
 * before this list existed) would render as Inter in the widget anyway, so
 * surface it as Inter rather than letting it wedge the select — an unmatched
 * value would otherwise render blank and fail the save schema.
 */
export function normalizeWidgetFont(value: unknown): WidgetFontOption {
  return isWidgetFont(value) ? value : DEFAULT_WIDGET_FONT;
}

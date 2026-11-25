/**
 * Hex color rules shared by the Appearance form (inline field validation, in
 * `components/ai-agent/steps/color-field.tsx`) and the save schema
 * (`lib/ai-agent/schemas.ts`), so the UI never accepts a value the save would
 * reject.
 *
 * The widget honours 6-digit hex ONLY — `HEX_COLOR_PATTERN` in
 * widget/src/script.js and `color()` in public/widget/frame.html both fall
 * back to the theme default for anything else. Shorthand hex is expanded here
 * rather than rejected; everything else is invalid.
 *
 * Client-safe (no server-only imports) — do not add server dependencies here.
 */

const HEX_SHORTHAND_PATTERN = /^#[0-9a-fA-F]{3}$/;
const HEX_FULL_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** Fallback swatch for an optional color left blank ("follow the theme"). */
export const HEX_COLOR_PLACEHOLDER = "#f1f5f9";

/**
 * Literal used by the launcher colors to mean "no fill" — lets a tenant drop
 * the coloured circle behind a custom launcher icon image so only the image
 * shows. Kept separate from "" (which means "follow the theme/primary").
 */
export const TRANSPARENT_COLOR = "transparent";

/** True when a value is the `transparent` keyword (case-insensitive). */
export function isTransparentColor(value: string): boolean {
  return value.trim().toLowerCase() === TRANSPARENT_COLOR;
}

/** #abc → #aabbcc; any other value is returned unchanged for the caller to reject. */
export function expandShorthandHex(value: string): string {
  if (!HEX_SHORTHAND_PATTERN.test(value)) return value;
  return `#${value
    .slice(1)
    .split("")
    .map((char) => char + char)
    .join("")}`;
}

/**
 * Normalize to the 6-digit form the widget honours, or null when the value
 * isn't a hex color at all. An empty/blank value normalizes to "" — meaningful
 * for optional colors, where it means "follow the widget theme".
 */
export function normalizeHexColor(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const expanded = expandShorthandHex(trimmed);
  return HEX_FULL_PATTERN.test(expanded) ? expanded : null;
}

/** Empty counts as valid only for optional colors (`allowEmpty`). */
export function isValidHexColor(
  value: string,
  options?: { allowEmpty?: boolean },
): boolean {
  const normalized = normalizeHexColor(value);
  if (normalized === null) return false;
  return normalized === "" ? (options?.allowEmpty ?? false) : true;
}

/**
 * Field-named message — both the inline form error and the save action's toast
 * use it, and the save action surfaces only the first issue, so naming the
 * field matters (the Appearance step has four color inputs).
 */
export function hexColorMessage(label: string): string {
  return `${label} must be a hex color like #1a35d8.`;
}

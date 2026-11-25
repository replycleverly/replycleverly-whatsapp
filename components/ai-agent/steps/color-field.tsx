"use client";

import { useState } from "react";

import {
  HEX_COLOR_PLACEHOLDER,
  hexColorMessage,
  isTransparentColor,
  isValidHexColor,
  normalizeHexColor,
  TRANSPARENT_COLOR,
} from "@/lib/ai-agent/hex-color";

/** Checkerboard fill used as the swatch while a field is set to transparent. */
const TRANSPARENT_SWATCH =
  "repeating-conic-gradient(#b9c0cc 0% 25%, #ffffff 0% 50%) 50% / 10px 10px";

type ColorFieldProps = {
  /** Also used verbatim in the error message, so keep it matching the label. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  /**
   * Mirrors the save schema: optional colors accept "" ("follow the widget
   * theme"), required ones don't. Keep this in sync with the field's schema in
   * lib/ai-agent/schemas.ts so the form and the save agree.
   */
  optional?: boolean;
  /** Adds a Reset-to-blank button once a value is set (optional fields only). */
  resettable?: boolean;
  /** Swatch shown while the field is blank or mid-edit. */
  fallbackSwatch?: string;
  /**
   * Adds a "Transparent" toggle that stores the `transparent` keyword — used by
   * the launcher colors so a custom icon image can show without a coloured
   * fill. Keep in sync with `optionalLauncherColor` in lib/ai-agent/schemas.ts.
   */
  allowTransparent?: boolean;
  /**
   * Adds a "Reset" button that restores the field to this exact color (as
   * opposed to `resettable`, which clears it to blank). Used by the launcher
   * colors so one click returns them to their brand defaults.
   */
  resetTo?: string;
  hint?: string;
};

/**
 * Widget color input (swatch + hex text) with inline validation. The widget
 * honours 6-digit hex only, so a typo like "red" or "#f1f5f" would otherwise
 * save fine and then silently vanish at render — see lib/ai-agent/hex-color.ts.
 *
 * The error shows while the text input is NOT focused: typing a hex passes
 * through invalid prefixes, and a bad value loaded from a previous save must
 * still explain itself on arrival (it also blocks the step's Save button).
 */
export function ColorField({
  label,
  value,
  onChange,
  optional = false,
  resettable = false,
  fallbackSwatch = HEX_COLOR_PLACEHOLDER,
  allowTransparent = false,
  resetTo,
  hint,
}: ColorFieldProps) {
  const [isFocused, setIsFocused] = useState(false);
  const isTransparent = allowTransparent && isTransparentColor(value);
  const isValid =
    isTransparent || isValidHexColor(value, { allowEmpty: optional });
  const showError = !isFocused && !isValid;
  // The native picker only accepts 6-digit hex — feed it the normalized value
  // so shorthand still previews, and the fallback while the text is unusable.
  const swatchValue = normalizeHexColor(value) || fallbackSwatch;

  return (
    <div className="form-group">
      <label className="form-label">{label}</label>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {isTransparent ? (
          // A disabled checkerboard swatch — the native picker can't hold
          // "transparent", so show a stand-in until the toggle is turned off.
          <span
            aria-hidden
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: TRANSPARENT_SWATCH,
              flexShrink: 0,
            }}
          />
        ) : (
          <input
            type="color"
            value={swatchValue}
            onChange={(event) => onChange(event.target.value)}
            aria-label={`${label} picker`}
            style={{
              width: 34,
              height: 34,
              // Without this the flex row shrinks the swatch into a tall
              // rectangle to make room for the text input (the transparent
              // stand-in below sets it too — keep them in sync).
              flexShrink: 0,
              borderRadius: 8,
              border: "1px solid var(--border)",
              cursor: "pointer",
              padding: 2,
            }}
          />
        )}
        <input
          type="text"
          className="form-input"
          value={value}
          placeholder={optional ? "Theme default" : "#1a35d8"}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          readOnly={isTransparent}
          aria-invalid={showError}
          style={{
            fontFamily: "monospace",
            fontSize: 13,
            ...(isTransparent ? { color: "var(--text-muted)" } : null),
            ...(showError ? { borderColor: "var(--danger)" } : null),
          }}
        />
        {allowTransparent ? (
          <button
            type="button"
            className="biz-sel-btn"
            aria-pressed={isTransparent}
            onClick={() => onChange(isTransparent ? "" : TRANSPARENT_COLOR)}
            style={{
              whiteSpace: "nowrap",
              fontSize: 12,
              ...(isTransparent
                ? {
                    borderColor: "var(--accent)",
                    color: "var(--accent)",
                  }
                : null),
            }}
          >
            Transparent
          </button>
        ) : null}
        {resettable && value ? (
          <button
            type="button"
            className="biz-sel-btn"
            onClick={() => onChange("")}
            style={{ whiteSpace: "nowrap", fontSize: 12 }}
          >
            Reset
          </button>
        ) : null}
        {resetTo ? (
          <button
            type="button"
            className="biz-sel-btn"
            onClick={() => onChange(resetTo)}
            style={{ whiteSpace: "nowrap", fontSize: 12 }}
          >
            Reset
          </button>
        ) : null}
      </div>
      {hint ? (
        <div
          style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}
        >
          {hint}
        </div>
      ) : null}
      {showError ? (
        <div
          role="alert"
          style={{ fontSize: 12, color: "var(--danger)", marginTop: 6 }}
        >
          {hexColorMessage(label)}
        </div>
      ) : null}
    </div>
  );
}

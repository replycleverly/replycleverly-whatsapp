"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";

type TagInputProps = {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  /** Optional validator; return an error string to reject, or null to accept. */
  validate?: (value: string) => string | null;
  ariaLabel?: string;
  /** HTML input type, e.g. "email". */
  type?: string;
  /** Read-only: existing tags stay visible, but nothing can be added/removed. */
  disabled?: boolean;
  /**
   * Cap on how many tags can be added. Once reached the input and Add button
   * are disabled (removing a tag re-enables them); existing tags are never
   * truncated here, so an over-long stored list stays editable.
   */
  maxItems?: number;
  /** Message shown when `maxItems` is reached. */
  maxItemsMessage?: string;
};

export function TagInput({
  values,
  onChange,
  placeholder,
  validate,
  ariaLabel,
  type = "text",
  disabled = false,
  maxItems,
  maxItemsMessage,
}: TagInputProps) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const limitReached = maxItems !== undefined && values.length >= maxItems;
  const inputDisabled = disabled || limitReached;

  function addTag() {
    if (disabled) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    if (limitReached) {
      setError(maxItemsMessage ?? `You can add up to ${maxItems}.`);
      return;
    }

    if (validate) {
      const validationError = validate(trimmed);
      if (validationError) {
        setError(validationError);
        return;
      }
    }

    if (values.some((value) => value.toLowerCase() === trimmed.toLowerCase())) {
      setError("Already added.");
      return;
    }

    onChange([...values, trimmed]);
    setDraft("");
    setError(null);
  }

  function removeTag(index: number) {
    if (disabled) return;
    onChange(values.filter((_, i) => i !== index));
  }

  return (
    <div style={disabled ? { opacity: 0.55 } : undefined}>
      {values.length > 0 ? (
        <div className="cs-tags">
          {values.map((value, index) => (
            <span key={`${value}-${index}`} className="cs-tag">
              {value}
              <button
                type="button"
                onClick={() => removeTag(index)}
                disabled={disabled}
                aria-label={`Remove ${value}`}
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="cs-tag-add">
        <input
          className="form-input"
          style={{ fontSize: "13px" }}
          type={type}
          disabled={inputDisabled}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              addTag();
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
        />
        <button
          type="button"
          className="btn-primary"
          style={{ fontSize: "13px", whiteSpace: "nowrap" }}
          onClick={addTag}
          disabled={inputDisabled}
        >
          <Plus className="size-3.5" aria-hidden /> Add
        </button>
      </div>
      {error ? (
        <p className="mt-1.5 text-xs" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      ) : limitReached && !disabled ? (
        <p className="mt-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
          {maxItemsMessage ?? `You can add up to ${maxItems}.`}
        </p>
      ) : null}
    </div>
  );
}

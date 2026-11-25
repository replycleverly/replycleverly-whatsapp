import type { WhiteLabelConfig } from "@/lib/db/schema";

/** Defaults when a script has no white_label config saved yet. */
export const DEFAULT_WHITE_LABEL: WhiteLabelConfig = {
  enabled: true,
  brandName: "ReplyCleverly",
  logoUrl: null,
  disclaimer:
    "AI responses may not always be accurate. Please verify important information.",
};

/**
 * Normalize a raw chatbot_scripts.white_label jsonb value. An empty-string
 * disclaimer is a deliberate "hide" and is preserved; a missing key falls back
 * to the default text.
 */
export function readWhiteLabelConfig(value: unknown): WhiteLabelConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_WHITE_LABEL };
  }
  const v = value as Record<string, unknown>;
  return {
    enabled:
      typeof v.enabled === "boolean" ? v.enabled : DEFAULT_WHITE_LABEL.enabled,
    brandName:
      typeof v.brandName === "string" && v.brandName.trim().length > 0
        ? v.brandName
        : DEFAULT_WHITE_LABEL.brandName,
    logoUrl:
      typeof v.logoUrl === "string" && v.logoUrl.trim().length > 0
        ? v.logoUrl
        : null,
    disclaimer:
      typeof v.disclaimer === "string"
        ? v.disclaimer
        : DEFAULT_WHITE_LABEL.disclaimer,
  };
}

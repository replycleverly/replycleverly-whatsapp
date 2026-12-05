/**
 * A template's wording with its blanks ({{1}}, {{2}}) shown the way a customer would read them, for previews:
 * typed text as typed, a contact detail as [its name], a blank not chosen yet left as it is. PURE.
 */
import { BUILT_IN_FIELDS, type VariableMapping } from "./variables";

export function fillBlanks(text: string, mapping: VariableMapping): string {
  return text.replace(/\{\{\s*(\d+)\s*\}\}/g, (blank, n: string) => {
    const source = mapping[n];
    if (!source?.value?.trim()) return blank;
    if (source.type === "text") return source.value;
    return `[${(BUILT_IN_FIELDS.find((f) => f.key === source.value)?.label ?? source.value).toLowerCase()}]`;
  });
}

/**
 * A new question id. Browser and server both call this; ids only need to be
 * unique inside one questionnaire and match the pattern validation.ts accepts.
 */
export function newQuestionId(): string {
  const random =
    typeof globalThis.crypto !== "undefined" && "randomUUID" in globalThis.crypto
      ? globalThis.crypto.randomUUID().replace(/-/g, "")
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `q_${random.slice(0, 12)}`;
}

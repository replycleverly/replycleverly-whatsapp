/**
 * Refusal copy shared by the server (the enforcement) and the UI (the tooltip
 * on a disabled control), so a direct call and a greyed-out button give the
 * same answer. Isomorphic: no "server-only".
 */
export const MANAGE_DENIED_MESSAGE =
  "You do not have permission to manage questionnaires.";

export const VIEW_DENIED_MESSAGE =
  "You do not have permission to view questionnaires.";

import { z } from "zod";

/**
 * An agent's display name (user_profile.display_name).
 *
 * One name, used everywhere: the dashboard identifies the person by it and the
 * chat worker stamps it on every message they send, so it is also what the
 * customer reads. Shared by the rename dialog and renameAgentAction so a
 * blocked save and a direct call to the action give the same sentence.
 */
export const renameAgentSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Enter a name for this agent.")
    .max(80, "Name must be 80 characters or fewer."),
});

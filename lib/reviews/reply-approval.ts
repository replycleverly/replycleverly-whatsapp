import type { ReviewsConfig } from "@/lib/ai-setup/types";

/**
 * Decide whether a generated reply requires human approval before posting.
 *
 * Approval ONLY ever applies to AI-generated replies. Saved Replies post
 * directly and must never enter the approval queue, regardless of workflow.
 */
export function replyRequiresApproval(
  config: Pick<ReviewsConfig, "replyMode" | "approvalWorkflow">,
  rating: number | null,
): boolean {
  // Saved replies always post directly — never queued for approval.
  if (config.replyMode === "saved") return false;

  switch (config.approvalWorkflow) {
    case "auto":
      return false;
    case "all":
      return true;
    case "below3":
      return (rating ?? 0) < 3;
    default:
      return false;
  }
}

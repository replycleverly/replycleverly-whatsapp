import { toast } from "sonner";

import { publicQuestionnairePath } from "@/lib/questionnaires/definitions";

/** The full public URL of a questionnaire, on the host the agent is using. */
export function publicQuestionnaireUrl(token: string): string {
  return `${window.location.origin}${publicQuestionnairePath(token)}`;
}

export async function copyPublicLink(token: string) {
  try {
    await navigator.clipboard.writeText(publicQuestionnaireUrl(token));
    toast.success("Link copied.");
  } catch {
    toast.error("Couldn't copy the link. Open it and copy it from the address bar.");
  }
}

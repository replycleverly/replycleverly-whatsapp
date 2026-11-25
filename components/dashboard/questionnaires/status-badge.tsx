import { Badge } from "@/components/ui/badge";
import {
  STATUS_LABELS,
  type QuestionnaireStatus,
} from "@/lib/questionnaires/definitions";

export function QuestionnaireStatusBadge({
  status,
}: {
  status: QuestionnaireStatus;
}) {
  if (status === "published") {
    return (
      <Badge className="border-transparent bg-emerald-600/15 text-emerald-700 dark:text-emerald-400">
        {STATUS_LABELS.published}
      </Badge>
    );
  }
  return (
    <Badge variant={status === "draft" ? "outline" : "secondary"}>
      {STATUS_LABELS[status]}
    </Badge>
  );
}

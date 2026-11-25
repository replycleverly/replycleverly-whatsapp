import { redirect } from "next/navigation";
import { requireRoutePermission } from "@/lib/access/route-guard";

export default async function ConversationsPage() {
  await requireRoutePermission("/dashboard/conversations");

  return redirect("/dashboard/conversations/all");
}

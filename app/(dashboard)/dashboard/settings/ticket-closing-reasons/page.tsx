import { redirect } from "next/navigation";
import { requireRoutePermission } from "@/lib/access/route-guard";

/** Old URL — closing reasons now live on the Customer Service page. */
export default async function TicketClosingReasonsRedirect() {
  await requireRoutePermission("/dashboard/settings/ticket-closing-reasons");

  redirect("/dashboard/customer-service");
}

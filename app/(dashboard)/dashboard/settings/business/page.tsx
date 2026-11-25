import { redirect } from "next/navigation";
import { requireRoutePermission } from "@/lib/access/route-guard";

// The standalone Business settings page has been retired. Its business overview
// now lives on the Profile settings page, so any access to this route is
// permanently redirected there.
export default async function BusinessPage() {
  await requireRoutePermission("/dashboard/settings/business");

  redirect("/dashboard/settings/profile");
}

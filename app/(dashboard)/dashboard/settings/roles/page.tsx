import { redirect } from "next/navigation";

export default function RolesPage() {
  // The team screen lives at Settings → Members now; keep old links working.
  redirect("/dashboard/settings/members");
}

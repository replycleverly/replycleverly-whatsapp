import { getDashboardAuthSession } from "@/lib/auth/queries";
import { HelpCenterContent } from "@/components/dashboard/help-center/help-center-content";

export default async function HelpCenterPage() {
  const auth = await getDashboardAuthSession();

  return (
    <HelpCenterContent
      defaultName={auth?.displayName ?? ""}
      defaultEmail={auth?.email ?? ""}
    />
  );
}

import { AlertCircle } from "lucide-react";

import {
  SecurityPageContent,
  type AccountSecurityInfo,
} from "@/components/dashboard/security/security-page-content";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";
import { getProfilePageData } from "@/lib/profile/queries";

async function loadAccountSecurityInfo(): Promise<
  AccountSecurityInfo | { error: string }
> {
  const user = await getAuthUser();

  if (!user) {
    return { error: "You must be signed in to view security settings." };
  }

  let provider = user.app_metadata?.provider ?? null;
  let lastSignInAt = user.last_sign_in_at ?? null;
  const email = user.email ?? null;

  // Prefer the admin lookup for the most accurate auth metadata.
  try {
    const admin = createAdminClient();
    const { data: adminUser, error: adminError } =
      await admin.auth.admin.getUserById(user.id);
    if (!adminError && adminUser?.user) {
      provider = adminUser.user.app_metadata?.provider ?? provider;
      lastSignInAt = adminUser.user.last_sign_in_at ?? lastSignInAt;
    }
  } catch {
    // Fall back to the values from the session client above.
  }

  if (!email) {
    return { error: "Your account does not have an email address." };
  }

  // Self-service deletion is the org owner's alone — it takes the whole
  // organization with it. Everyone else is removed from Settings → Members.
  // React-cached; the dashboard layout already loaded this.
  const profile = await getProfilePageData();
  const canDeleteAccount = !("message" in profile) && profile.isOrgOwner;

  return {
    email,
    provider: provider ?? "email",
    lastSignInAt: lastSignInAt ?? null,
    canDeleteAccount,
  };
}

export default async function SecuritySettingsPage() {
  const info = await loadAccountSecurityInfo();

  if ("error" in info) {
    return (
      <div className="mx-auto w-full max-w-3xl">
        <Alert
          variant="destructive"
          className="rounded-[20px] border-destructive/30 bg-destructive/5"
        >
          <AlertCircle aria-hidden />
          <AlertTitle>Unable to load security settings</AlertTitle>
          <AlertDescription>{info.error}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return <SecurityPageContent info={info} />;
}

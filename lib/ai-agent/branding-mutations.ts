import "server-only";

import { isDbConfigured } from "@/lib/db";
import { isWhitelabelActiveForOrg } from "@/lib/plans/whitelabel";
import { uploadBrandingLogo } from "@/lib/storage/r2";
import { validateRequestedTeamId } from "@/lib/team/validation";

import type { AiAgentSaveResult } from "./types";

/**
 * Upload the powered-by brand logo to R2 and return its public URL. The URL
 * is persisted as chatbot_scripts.appearance.poweredByLogoUrl when the wizard
 * saves the Appearance step (saveAiAgentWidgetSettings).
 */
export async function uploadAiAgentBrandingLogo(
  teamId: string,
  formData: FormData,
): Promise<AiAgentSaveResult & { logoUrl?: string | null }> {
  if (!isDbConfigured()) {
    return { error: "Database is not configured." };
  }

  const teamScope = await validateRequestedTeamId(teamId);
  if (!teamScope.ok) {
    return {
      error: teamScope.error,
      denied: true,
    };
  }

  // Brand-logo customization is part of whitelabel — gate the upload the same
  // way the save action gates poweredBy* changes.
  const whitelabelActive = await isWhitelabelActiveForOrg(teamScope.orgId);
  if (!whitelabelActive) {
    return {
      error:
        "Whitelabel is required to customize branding. Add the whitelabel add-on or upgrade your plan.",
    };
  }

  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Select a logo file to upload." };
  }

  const uploadResult = await uploadBrandingLogo(teamId, file);
  if (!uploadResult.ok) {
    return { error: uploadResult.error };
  }

  return {
    success: "Logo uploaded successfully.",
    logoUrl: uploadResult.logoUrl,
  };
}

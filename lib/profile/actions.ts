"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth/user";

const DISPLAY_NAME_MIN = 1;
const DISPLAY_NAME_MAX = 80;
const PROFILE_PATH = "/dashboard/settings/profile";

export type UpdateDisplayNameState = {
  error?: string;
  success?: string;
};

function validateDisplayName(value: string): string | null {
  const trimmed = value.trim();

  if (trimmed.length < DISPLAY_NAME_MIN) {
    return "Display name is required.";
  }

  if (trimmed.length > DISPLAY_NAME_MAX) {
    return `Display name must be ${DISPLAY_NAME_MAX} characters or fewer.`;
  }

  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    return "Display name contains invalid characters.";
  }

  return null;
}

export async function updateDisplayName(
  _prevState: UpdateDisplayNameState,
  formData: FormData,
): Promise<UpdateDisplayNameState> {
  const rawDisplayName = formData.get("displayName");

  if (typeof rawDisplayName !== "string") {
    return { error: "Display name is required." };
  }

  const validationError = validateDisplayName(rawDisplayName);
  if (validationError) {
    return { error: validationError };
  }

  const displayName = rawDisplayName.trim();

  const user = await getAuthUser();

  if (!user) {
    return { error: "You must be signed in to update your profile." };
  }

  const admin = createAdminClient();

  const { data: profile, error: profileError } = await admin
    .from("user_profile")
    .select("id")
    .eq("is_active", true)
    .eq("id", user.id)
    .not("auth_id", "is", null)
    .maybeSingle<{ id: string }>();

  if (profileError || !profile) {
    return { error: "Unable to verify your profile." };
  }

  const { error: updateError } = await admin
    .from("user_profile")
    .update({
      display_name: displayName,
      updated_at: new Date().toISOString(),
    })
    .eq("id", profile.id);

  if (updateError) {
    return { error: "Failed to update display name. Please try again." };
  }

  revalidatePath(PROFILE_PATH);
  // The dashboard header reads the saved display name via
  // getDashboardAuthSession() in the (dashboard) layout segment. Revalidating
  // only the profile page leaves that layout-rendered header serving a stale
  // value (falling back to the email), so revalidate the whole dashboard
  // layout to make the saved display name show everywhere it is used.
  revalidatePath("/dashboard", "layout");

  return { success: "Display name updated successfully." };
}

const updateProfileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Full name is required.")
    .max(120, "Full name must be 120 characters or fewer."),
  mobile: z
    .string()
    .trim()
    .max(40, "Mobile number must be 40 characters or fewer."),
});

export type UpdateMyProfileInput = {
  displayName: string;
  mobile: string;
};

export type UpdateMyProfileResult = { success: string } | { error: string };

export async function updateMyProfileAction(
  input: UpdateMyProfileInput,
): Promise<UpdateMyProfileResult> {
  const parsed = updateProfileSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const { displayName, mobile } = parsed.data;

  const user = await getAuthUser();

  if (!user) {
    return { error: "You must be signed in to update your profile." };
  }

  const admin = createAdminClient();

  const { data: profile, error: profileError } = await admin
    .from("user_profile")
    .select("id")
    .eq("is_active", true)
    .eq("id", user.id)
    .not("auth_id", "is", null)
    .maybeSingle<{ id: string }>();

  if (profileError || !profile) {
    return { error: "Unable to verify your profile." };
  }

  const { error: updateProfileError } = await admin
    .from("user_profile")
    .update({
      display_name: displayName,
      mobile: mobile.length > 0 ? mobile : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", profile.id);

  if (updateProfileError) {
    return { error: "Failed to update your profile. Please try again." };
  }

  revalidatePath(PROFILE_PATH);
  revalidatePath("/dashboard", "layout");

  return { success: "Profile updated successfully." };
}

import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .optional()
    .or(z.literal(""))
    .transform((value) => {
      const trimmed = value?.trim() ?? "";
      return trimmed.length > 0 ? trimmed : null;
    });

export const updateOrganizationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Organization name is required.")
    .max(120, "Organization name must be 120 characters or fewer."),
  description: optionalText(2000),
});

export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

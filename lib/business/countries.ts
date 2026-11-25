import { COUNTRIES } from "@/lib/data/countries";

/**
 * Full country list for the business-details form, derived from the shared
 * comprehensive list in lib/data/countries.ts (ISO 3166-1 alpha-2 values).
 * "OTHER" stays for teams saved before the list was expanded.
 */
export const COUNTRY_OPTIONS = [
  ...COUNTRIES.map((country) => ({
    value: country.iso2,
    label: country.name,
  })),
  { value: "OTHER", label: "Other" },
] as const;

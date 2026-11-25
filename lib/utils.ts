import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// This check can be removed, it is just for tutorial purposes
// TEMPORARY: we are moving off Supabase services entirely; NEXT_PUBLIC_S_URL (preferred)
// and NEXT_PUBLIC_SUPABASE_URL_1 are the non-proxied service, with the old var as
// fallback for the time being.
export const hasEnvVars =
  (process.env.NEXT_PUBLIC_S_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL_1 ||
    process.env.NEXT_PUBLIC_SUPABASE_URL) &&
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

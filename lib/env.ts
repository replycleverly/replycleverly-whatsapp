/** True when the app is running in the development environment. */
export const isDev = process.env.NEXT_PUBLIC_ENV === "development";

/**
 * True only in the production environment. Everything that is not explicitly
 * production (development, staging/QA, preview, or an unset env) is treated as
 * non-production — used to point non-prod at the staging CDN/worker by default.
 */
export const isProduction = process.env.NEXT_PUBLIC_ENV === "production";

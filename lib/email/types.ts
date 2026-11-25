/**
 * Shared email types. Kept out of `config.ts` (which is `server-only`) and out
 * of `actions.ts` (a `"use server"` module, where a re-exported type is emitted
 * as a runtime export and throws) so client components can import them.
 */

/**
 * Outcome of the last "Send test email" run, stored in
 * `teams.email_config.smtpVerification` — alongside, NOT inside, the `smtp`
 * object, so it survives a settings save without widening the save payload.
 *
 * This is the only evidence we have that the credentials actually WORK — the
 * settings themselves only tell us the fields are filled in. It drives the
 * "verified" state in the integrations UI; it deliberately does NOT gate real
 * sending (a business that never pressed Test must still be able to email).
 */
export type SmtpVerification = {
  /** ISO timestamp of the last test send. */
  at: string;
  ok: boolean;
  /** Address the test was sent to (the tester's own account email). */
  to: string;
  /** SMTP error message when `ok` is false. Never contains the password. */
  error?: string;
};

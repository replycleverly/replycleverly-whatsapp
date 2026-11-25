/**
 * Copy for the platform-side knowledge switch
 * (`knowledge_document_chunks.is_admin_approved`, written by the admin app,
 * read-only here).
 *
 * Both strings live in one place because the same explanation has to appear
 * twice: on the disabled control in the Knowledge Base, and as the message a
 * server action returns when the same thing is attempted directly. Customer
 * language only — nothing here names a table, a column or a service.
 */

/** Short label for the row's status pill. */
export const ADMIN_DISABLED_LABEL = "Turned off by support";

/** The reason, shown in the tooltip AND returned by the server rejection. */
export const ADMIN_DISABLED_MESSAGE =
  "ReplyCleverly support has turned this item off, so it is not used to answer customers. Contact support if you think this is a mistake.";

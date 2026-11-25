import type { WaTemplateRow } from "@/lib/db/schema";

import { emptyTemplateForm, type WaTemplateForm } from "./template-schema";
import { formFromComponents } from "./template-status";

/**
 * A stored template as the wizard's form. Templates created in the wizard keep
 * their exact form; templates synced from Meta (or created elsewhere) have none,
 * so it is rebuilt from the Meta components. Kept out of the "use server" action
 * file on purpose: an exported server action is a public endpoint, and this takes
 * a whole row.
 */
export function toFormPayload(row: WaTemplateRow) {
  const stored = row.form as Partial<WaTemplateForm> | null;
  const hasForm = !!stored && typeof stored === "object" && typeof stored.body === "string";
  const form: WaTemplateForm = hasForm
    ? { ...emptyTemplateForm(), ...(stored as WaTemplateForm) }
    : formFromComponents({
        name: row.name,
        language: row.language,
        category: row.category,
        components: row.components,
      });
  return { form, status: row.status, connectionId: row.connectionId, onMeta: !!row.metaTemplateId };
}

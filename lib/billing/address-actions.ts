"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { getDashboardAuthSession } from "@/lib/auth/queries";
import { logAudit } from "@/lib/audit/log";
import { getDb, isDbConfigured } from "@/lib/db";
import { organizations } from "@/lib/db/schema";

type ActionResult = { ok: true } | { ok: false; error: string };

const MAX_LINE_LENGTH = 200;

/**
 * Countries whose cards SkipCash refuses without a full billing address
 * (Street/City/State/Country/PostalCode on create-payment). Mirrored in
 * components/dashboard/billing/billing-address.tsx for the form hint —
 * "use server" modules may only export async functions, so it can't live
 * here as a shared export.
 */
const ADDRESS_REQUIRED_COUNTRIES = new Set(["US", "GB", "CA"]);

export type BillingAddressInput = {
  /** Billing contact's full name — stored split into first/last. */
  name?: string;
  /** Company name shown on invoices (bill_to.organization). */
  company?: string;
  address1: string;
  address2?: string;
  city?: string;
  state?: string;
  /** ISO 3166-1 alpha-2, e.g. "US". Empty = not set. */
  country?: string;
  postalCode?: string;
};

/**
 * Save the org's billing address (Settings → Billing). The address lives on
 * `organizations`, is snapshotted into `invoices.bill_to` on every invoice
 * (lib/billing/invoices.ts), and is forwarded to SkipCash on create-payment —
 * where the full set is REQUIRED for US/UK/CA cards. Editing it here changes
 * future invoices only — never past ones.
 */
export async function updateBillingAddressAction(
  input: BillingAddressInput,
): Promise<ActionResult> {
  const auth = await getDashboardAuthSession();
  if (!auth?.orgId) {
    return { ok: false, error: "Select a business first." };
  }
  if (!isDbConfigured()) {
    return { ok: false, error: "Billing is not configured." };
  }

  const name = (input.name ?? "").trim();
  const company = (input.company ?? "").trim();
  const address1 = (input.address1 ?? "").trim();
  const address2 = (input.address2 ?? "").trim();
  const city = (input.city ?? "").trim();
  const state = (input.state ?? "").trim();
  const country = (input.country ?? "").trim().toUpperCase();
  const postalCode = (input.postalCode ?? "").trim();

  // SkipCash sends the contact as FirstName/LastName, so the single Name
  // field is stored split on the first space ("Jane A. Doe" → "Jane" +
  // "A. Doe"). An empty name leaves the stored contact untouched.
  const [firstName, ...restName] = name.split(/\s+/);
  const lastName = restName.join(" ");

  for (const line of [name, company, address1, address2, city, state, postalCode]) {
    if (line.length > MAX_LINE_LENGTH) {
      return {
        ok: false,
        error: `Address fields must be at most ${MAX_LINE_LENGTH} characters.`,
      };
    }
  }
  if (country && !/^[A-Z]{2}$/.test(country)) {
    return { ok: false, error: "Country must be a 2-letter country code." };
  }

  // SkipCash rejects US/UK/CA card payments without the full address — refuse
  // to save a partial one that would break this org's next checkout.
  if (ADDRESS_REQUIRED_COUNTRIES.has(country)) {
    if (!address1 || !city || !state || !postalCode) {
      return {
        ok: false,
        error:
          "For United States, United Kingdom, and Canada, the address line, city, state/province, and postal code are all required.",
      };
    }
  }

  await getDb()
    .update(organizations)
    .set({
      ...(name
        ? { billingFirstName: firstName, billingLastName: lastName || null }
        : {}),
      billingCompany: company || null,
      billingAddress1: address1 || null,
      billingAddress2: address2 || null,
      billingCity: city || null,
      billingState: state || null,
      billingCountry: country || null,
      billingPostalCode: postalCode || null,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, auth.orgId));

  const teamId =
    auth.teamState.initialSelectedTeamId ?? "";
  await logAudit({
    teamId,
    orgId: auth.orgId,
    actorId: auth.agentId,
    actorName: auth.displayName,
    action: "settings.billing_address.updated",
    label: "Billing address updated",
    category: "Settings",
    detail: [city, state, country].filter(Boolean).join(", ") || address1,
  });

  revalidatePath("/dashboard/settings/billing");
  return { ok: true };
}

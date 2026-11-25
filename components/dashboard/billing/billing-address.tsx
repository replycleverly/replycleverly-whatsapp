"use client";

import { useState } from "react";
import { Check, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { COUNTRIES } from "@/lib/data/countries";
import { updateBillingAddressAction } from "@/lib/billing/address-actions";

/**
 * Countries whose cards SkipCash refuses without a full billing address.
 * Mirrors ADDRESS_REQUIRED_COUNTRIES in lib/billing/address-actions.ts (a
 * "use server" module can only export async functions, so it can't be shared).
 */
const ADDRESS_REQUIRED_COUNTRIES = new Set(["US", "GB", "CA"]);

const NO_COUNTRY = "none";

/** Same field styling as the other dashboard forms (e.g. profile form). */
const fieldClassName =
  "h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20";

export type BillingAddressValue = {
  /** Billing contact's full name (stored as first + last). */
  name: string | null;
  /** Company name shown on invoices. */
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
};

/**
 * Invoice-address form for the Billing page. The address is stored on the
 * org, snapshotted onto every invoice issued from then on, and sent to
 * SkipCash with each hosted payment (required for US/UK/CA cards).
 */
export function BillingAddress({ initial }: { initial: BillingAddressValue }) {
  const [name, setName] = useState(initial.name ?? "");
  const [company, setCompany] = useState(initial.company ?? "");
  const [address1, setAddress1] = useState(initial.address1 ?? "");
  const [address2, setAddress2] = useState(initial.address2 ?? "");
  const [city, setCity] = useState(initial.city ?? "");
  const [state, setState] = useState(initial.state ?? "");
  const [country, setCountry] = useState(initial.country ?? NO_COUNTRY);
  const [postalCode, setPostalCode] = useState(initial.postalCode ?? "");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const fullAddressRequired = ADDRESS_REQUIRED_COUNTRIES.has(country);

  async function save() {
    setPending(true);
    setResult(null);
    try {
      const outcome = await updateBillingAddressAction({
        name,
        company,
        address1,
        address2,
        city,
        state,
        country: country === NO_COUNTRY ? "" : country,
        postalCode,
      });
      setResult(
        outcome.ok
          ? { ok: true, text: "Billing address saved." }
          : { ok: false, text: outcome.error },
      );
    } catch {
      setResult({
        ok: false,
        text: "Could not save the address. Please try again.",
      });
    }
    setPending(false);
  }

  return (
    <form
      className="flex max-w-xl flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="billing-name">Name</Label>
          <Input
            id="billing-name"
            value={name}
            maxLength={200}
            placeholder="Full name"
            onChange={(event) => setName(event.target.value)}
            className={fieldClassName}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="billing-company">Company Name</Label>
          <Input
            id="billing-company"
            value={company}
            maxLength={200}
            placeholder="Company shown on invoices"
            onChange={(event) => setCompany(event.target.value)}
            className={fieldClassName}
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="billing-address1">Address line 1</Label>
        <Input
          id="billing-address1"
          value={address1}
          maxLength={200}
          required={fullAddressRequired}
          placeholder="Street address, P.O. box"
          onChange={(event) => setAddress1(event.target.value)}
          className={fieldClassName}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="billing-address2">Address line 2 (optional)</Label>
        <Input
          id="billing-address2"
          value={address2}
          maxLength={200}
          placeholder="Apartment, suite, unit, building, floor"
          onChange={(event) => setAddress2(event.target.value)}
          className={fieldClassName}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="billing-city">City</Label>
          <Input
            id="billing-city"
            value={city}
            maxLength={200}
            required={fullAddressRequired}
            onChange={(event) => setCity(event.target.value)}
            className={fieldClassName}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="billing-state">State / Province</Label>
          <Input
            id="billing-state"
            value={state}
            maxLength={200}
            required={fullAddressRequired}
            onChange={(event) => setState(event.target.value)}
            className={fieldClassName}
          />
          {fullAddressRequired ? (
            <p className="text-xs text-muted-foreground">
              Use the 2-letter code (e.g. CA).
            </p>
          ) : null}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="billing-postal">Postal code</Label>
          <Input
            id="billing-postal"
            value={postalCode}
            maxLength={200}
            required={fullAddressRequired}
            onChange={(event) => setPostalCode(event.target.value)}
            className={fieldClassName}
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="billing-country">Country</Label>
        <Select value={country} onValueChange={setCountry}>
          <SelectTrigger
            id="billing-country"
            className={`${fieldClassName} w-full data-[size=default]:h-11`}
          >
            <SelectValue placeholder="Select a country" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_COUNTRY}>Not specified</SelectItem>
            {COUNTRIES.map((c) => (
              <SelectItem key={c.iso2} value={c.iso2}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {fullAddressRequired ? (
          <p className="text-xs text-muted-foreground">
            Cards issued in this country require the full billing address for
            payment to go through.
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        <Button
          type="submit"
          disabled={pending}
          className="w-fit rounded-[10px]"
        >
          {pending ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Saving…
            </>
          ) : (
            "Save address"
          )}
        </Button>
        {result ? (
          <span
            role="status"
            className={`flex items-center gap-1 text-sm ${
              result.ok ? "text-emerald-600" : "text-destructive"
            }`}
          >
            {result.ok ? <Check className="size-4" aria-hidden /> : null}
            {result.text}
          </span>
        ) : null}
      </div>
    </form>
  );
}

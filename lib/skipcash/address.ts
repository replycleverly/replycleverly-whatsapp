import "server-only";

/**
 * SkipCash billing-address normalization.
 *
 * SkipCash validates `State` as a subdivision CODE — "The length of 'State'
 * must be 2 characters or fewer" (HTTP 400 on create-payment). We store the
 * address as the customer typed it (invoices show the human form, e.g. "Doha"
 * or "California"), so the value has to be reduced to a code on the way out.
 *
 * Anything that resolves to a 2-letter code is sent; anything else is DROPPED
 * rather than truncated — a wrong code ("DO" for Doha) would be sent to the
 * card network as a real subdivision, while an absent one only matters for the
 * US/UK/CA cards SkipCash requires the full address for, and those resolve
 * through the tables below.
 */

/** US states + DC + inhabited territories, keyed by upper-cased name. */
const US_STATE_CODES: Record<string, string> = {
  ALABAMA: "AL",
  ALASKA: "AK",
  ARIZONA: "AZ",
  ARKANSAS: "AR",
  CALIFORNIA: "CA",
  COLORADO: "CO",
  CONNECTICUT: "CT",
  DELAWARE: "DE",
  FLORIDA: "FL",
  GEORGIA: "GA",
  HAWAII: "HI",
  IDAHO: "ID",
  ILLINOIS: "IL",
  INDIANA: "IN",
  IOWA: "IA",
  KANSAS: "KS",
  KENTUCKY: "KY",
  LOUISIANA: "LA",
  MAINE: "ME",
  MARYLAND: "MD",
  MASSACHUSETTS: "MA",
  MICHIGAN: "MI",
  MINNESOTA: "MN",
  MISSISSIPPI: "MS",
  MISSOURI: "MO",
  MONTANA: "MT",
  NEBRASKA: "NE",
  NEVADA: "NV",
  "NEW HAMPSHIRE": "NH",
  "NEW JERSEY": "NJ",
  "NEW MEXICO": "NM",
  "NEW YORK": "NY",
  "NORTH CAROLINA": "NC",
  "NORTH DAKOTA": "ND",
  OHIO: "OH",
  OKLAHOMA: "OK",
  OREGON: "OR",
  PENNSYLVANIA: "PA",
  "RHODE ISLAND": "RI",
  "SOUTH CAROLINA": "SC",
  "SOUTH DAKOTA": "SD",
  TENNESSEE: "TN",
  TEXAS: "TX",
  UTAH: "UT",
  VERMONT: "VT",
  VIRGINIA: "VA",
  WASHINGTON: "WA",
  "WEST VIRGINIA": "WV",
  WISCONSIN: "WI",
  WYOMING: "WY",
  "DISTRICT OF COLUMBIA": "DC",
  "WASHINGTON DC": "DC",
  "WASHINGTON, D.C.": "DC",
  "PUERTO RICO": "PR",
  GUAM: "GU",
  "AMERICAN SAMOA": "AS",
  "US VIRGIN ISLANDS": "VI",
  "U.S. VIRGIN ISLANDS": "VI",
  "NORTHERN MARIANA ISLANDS": "MP",
};

/** Canadian provinces and territories, keyed by upper-cased name. */
const CA_PROVINCE_CODES: Record<string, string> = {
  ALBERTA: "AB",
  "BRITISH COLUMBIA": "BC",
  MANITOBA: "MB",
  "NEW BRUNSWICK": "NB",
  "NEWFOUNDLAND AND LABRADOR": "NL",
  NEWFOUNDLAND: "NL",
  "NORTHWEST TERRITORIES": "NT",
  "NOVA SCOTIA": "NS",
  NUNAVUT: "NU",
  ONTARIO: "ON",
  "PRINCE EDWARD ISLAND": "PE",
  QUEBEC: "QC",
  QUÉBEC: "QC",
  SASKATCHEWAN: "SK",
  YUKON: "YT",
};

/**
 * The 2-letter subdivision code SkipCash will accept for `state`, or null when
 * the value can't be reduced to one (in which case the field is omitted).
 */
export function normalizeSkipCashState(
  state: string | null | undefined,
): string | null {
  const raw = (state ?? "").trim();
  if (!raw) return null;
  if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();

  // "US-CA", "CA-ON" (ISO 3166-2) and "N.Y." style entries.
  const iso = raw.match(/^[A-Za-z]{2}-([A-Za-z]{2})$/);
  if (iso) return iso[1].toUpperCase();

  const key = raw.replace(/\s+/g, " ").toUpperCase();
  const named = US_STATE_CODES[key] ?? CA_PROVINCE_CODES[key];
  if (named) return named;

  // Punctuated codes: "N.Y.", "D.C.".
  const bare = key.replace(/[.\s]/g, "");
  return /^[A-Z]{2}$/.test(bare) ? bare : null;
}

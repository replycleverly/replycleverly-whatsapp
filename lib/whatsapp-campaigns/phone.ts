/**
 * Phone numbers for WhatsApp. PURE (no imports) so the CSV importer, the
 * dashboard and the tests share one definition.
 *
 * WhatsApp addresses a person by their full international number. A number in
 * national format ("0551234567") cannot be guessed into the right country, so it
 * is rejected with a message that says how to fix it - UNLESS the person importing
 * says which country the bare numbers are from (`defaultDial`), exactly like the
 * "Numbers without a country code are from ..." option in other broadcast tools.
 */

export type PhoneResult =
  | { ok: true; e164: string; digits: string }
  | { ok: false; error: string };

/** Countries (calling codes) for the "numbers without a country code are from" choice. */
export const COUNTRY_DIAL_CODES: { name: string; dial: string }[] = [
  { name: "Afghanistan", dial: "93" },
  { name: "Albania", dial: "355" },
  { name: "Algeria", dial: "213" },
  { name: "Andorra", dial: "376" },
  { name: "Angola", dial: "244" },
  { name: "Argentina", dial: "54" },
  { name: "Armenia", dial: "374" },
  { name: "Australia", dial: "61" },
  { name: "Austria", dial: "43" },
  { name: "Azerbaijan", dial: "994" },
  { name: "Bahamas", dial: "1242" },
  { name: "Bahrain", dial: "973" },
  { name: "Bangladesh", dial: "880" },
  { name: "Barbados", dial: "1246" },
  { name: "Belarus", dial: "375" },
  { name: "Belgium", dial: "32" },
  { name: "Belize", dial: "501" },
  { name: "Benin", dial: "229" },
  { name: "Bhutan", dial: "975" },
  { name: "Bolivia", dial: "591" },
  { name: "Bosnia and Herzegovina", dial: "387" },
  { name: "Botswana", dial: "267" },
  { name: "Brazil", dial: "55" },
  { name: "Brunei", dial: "673" },
  { name: "Bulgaria", dial: "359" },
  { name: "Burkina Faso", dial: "226" },
  { name: "Burundi", dial: "257" },
  { name: "Cambodia", dial: "855" },
  { name: "Cameroon", dial: "237" },
  { name: "Cape Verde", dial: "238" },
  { name: "Central African Republic", dial: "236" },
  { name: "Chad", dial: "235" },
  { name: "Chile", dial: "56" },
  { name: "China", dial: "86" },
  { name: "Colombia", dial: "57" },
  { name: "Comoros", dial: "269" },
  { name: "Congo (Brazzaville)", dial: "242" },
  { name: "Congo (DR)", dial: "243" },
  { name: "Costa Rica", dial: "506" },
  { name: "Côte d'Ivoire", dial: "225" },
  { name: "Croatia", dial: "385" },
  { name: "Cuba", dial: "53" },
  { name: "Cyprus", dial: "357" },
  { name: "Czechia", dial: "420" },
  { name: "Denmark", dial: "45" },
  { name: "Djibouti", dial: "253" },
  { name: "Ecuador", dial: "593" },
  { name: "Egypt", dial: "20" },
  { name: "El Salvador", dial: "503" },
  { name: "Equatorial Guinea", dial: "240" },
  { name: "Eritrea", dial: "291" },
  { name: "Estonia", dial: "372" },
  { name: "Eswatini", dial: "268" },
  { name: "Ethiopia", dial: "251" },
  { name: "Fiji", dial: "679" },
  { name: "Finland", dial: "358" },
  { name: "France", dial: "33" },
  { name: "Gabon", dial: "241" },
  { name: "Gambia", dial: "220" },
  { name: "Georgia", dial: "995" },
  { name: "Germany", dial: "49" },
  { name: "Ghana", dial: "233" },
  { name: "Greece", dial: "30" },
  { name: "Guatemala", dial: "502" },
  { name: "Guinea", dial: "224" },
  { name: "Guinea-Bissau", dial: "245" },
  { name: "Guyana", dial: "592" },
  { name: "Haiti", dial: "509" },
  { name: "Honduras", dial: "504" },
  { name: "Hong Kong", dial: "852" },
  { name: "Hungary", dial: "36" },
  { name: "Iceland", dial: "354" },
  { name: "India", dial: "91" },
  { name: "Indonesia", dial: "62" },
  { name: "Iran", dial: "98" },
  { name: "Iraq", dial: "964" },
  { name: "Ireland", dial: "353" },
  { name: "Israel", dial: "972" },
  { name: "Italy", dial: "39" },
  { name: "Jamaica", dial: "1876" },
  { name: "Japan", dial: "81" },
  { name: "Jordan", dial: "962" },
  { name: "Kenya", dial: "254" },
  { name: "Kosovo", dial: "383" },
  { name: "Kuwait", dial: "965" },
  { name: "Kyrgyzstan", dial: "996" },
  { name: "Laos", dial: "856" },
  { name: "Latvia", dial: "371" },
  { name: "Lebanon", dial: "961" },
  { name: "Lesotho", dial: "266" },
  { name: "Liberia", dial: "231" },
  { name: "Libya", dial: "218" },
  { name: "Liechtenstein", dial: "423" },
  { name: "Lithuania", dial: "370" },
  { name: "Luxembourg", dial: "352" },
  { name: "Macau", dial: "853" },
  { name: "Madagascar", dial: "261" },
  { name: "Malawi", dial: "265" },
  { name: "Malaysia", dial: "60" },
  { name: "Maldives", dial: "960" },
  { name: "Mali", dial: "223" },
  { name: "Malta", dial: "356" },
  { name: "Mauritania", dial: "222" },
  { name: "Mauritius", dial: "230" },
  { name: "Mexico", dial: "52" },
  { name: "Moldova", dial: "373" },
  { name: "Monaco", dial: "377" },
  { name: "Mongolia", dial: "976" },
  { name: "Montenegro", dial: "382" },
  { name: "Morocco", dial: "212" },
  { name: "Mozambique", dial: "258" },
  { name: "Myanmar", dial: "95" },
  { name: "Namibia", dial: "264" },
  { name: "Nepal", dial: "977" },
  { name: "Netherlands", dial: "31" },
  { name: "New Zealand", dial: "64" },
  { name: "Nicaragua", dial: "505" },
  { name: "Niger", dial: "227" },
  { name: "Nigeria", dial: "234" },
  { name: "North Macedonia", dial: "389" },
  { name: "Norway", dial: "47" },
  { name: "Oman", dial: "968" },
  { name: "Pakistan", dial: "92" },
  { name: "Palestine", dial: "970" },
  { name: "Panama", dial: "507" },
  { name: "Papua New Guinea", dial: "675" },
  { name: "Paraguay", dial: "595" },
  { name: "Peru", dial: "51" },
  { name: "Philippines", dial: "63" },
  { name: "Poland", dial: "48" },
  { name: "Portugal", dial: "351" },
  { name: "Puerto Rico", dial: "1787" },
  { name: "Qatar", dial: "974" },
  { name: "Romania", dial: "40" },
  { name: "Russia / Kazakhstan", dial: "7" },
  { name: "Rwanda", dial: "250" },
  { name: "Saudi Arabia", dial: "966" },
  { name: "Senegal", dial: "221" },
  { name: "Serbia", dial: "381" },
  { name: "Seychelles", dial: "248" },
  { name: "Sierra Leone", dial: "232" },
  { name: "Singapore", dial: "65" },
  { name: "Slovakia", dial: "421" },
  { name: "Slovenia", dial: "386" },
  { name: "Somalia", dial: "252" },
  { name: "South Africa", dial: "27" },
  { name: "South Korea", dial: "82" },
  { name: "South Sudan", dial: "211" },
  { name: "Spain", dial: "34" },
  { name: "Sri Lanka", dial: "94" },
  { name: "Sudan", dial: "249" },
  { name: "Suriname", dial: "597" },
  { name: "Sweden", dial: "46" },
  { name: "Switzerland", dial: "41" },
  { name: "Syria", dial: "963" },
  { name: "Taiwan", dial: "886" },
  { name: "Tajikistan", dial: "992" },
  { name: "Tanzania", dial: "255" },
  { name: "Thailand", dial: "66" },
  { name: "Togo", dial: "228" },
  { name: "Trinidad and Tobago", dial: "1868" },
  { name: "Tunisia", dial: "216" },
  { name: "Turkey", dial: "90" },
  { name: "Turkmenistan", dial: "993" },
  { name: "Uganda", dial: "256" },
  { name: "Ukraine", dial: "380" },
  { name: "United Arab Emirates", dial: "971" },
  { name: "United Kingdom", dial: "44" },
  { name: "United States / Canada", dial: "1" },
  { name: "Uruguay", dial: "598" },
  { name: "Uzbekistan", dial: "998" },
  { name: "Venezuela", dial: "58" },
  { name: "Vietnam", dial: "84" },
  { name: "Yemen", dial: "967" },
  { name: "Zambia", dial: "260" },
  { name: "Zimbabwe", dial: "263" },
];

export function normalizePhone(
  raw: string | null | undefined,
  defaultDial?: string | null,
): PhoneResult {
  const input = (raw ?? "").trim();
  if (!input) return { ok: false, error: "The phone number is empty." };

  // Convert Arabic-Indic / Persian digits so numbers typed on an Arabic keyboard work.
  const ascii = input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

  const dial = (defaultDial ?? "").replace(/\D/g, "");
  let s = ascii.replace(/[\s\-().]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  else if (dial) {
    // The sender told us which country bare numbers are from. A number that already
    // begins with that country code (and is long enough to be complete) is left as it
    // is; otherwise the national leading zero is dropped and the code is added.
    if (/^\d+$/.test(s)) {
      const alreadyCoded = s.startsWith(dial) && s.length >= dial.length + 7;
      if (!alreadyCoded) s = `${dial}${s.replace(/^0+/, "")}`;
    }
  } else if (!/^[1-9]\d{9,14}$/.test(s)) {
    return {
      ok: false,
      error: `"${input}" is not in international format. Start with + and the country code, e.g. +97455123456 (or choose the country these numbers are from).`,
    };
  }

  if (!/^\d+$/.test(s)) {
    return { ok: false, error: `"${input}" contains characters that are not digits.` };
  }
  if (s.startsWith("0")) {
    return {
      ok: false,
      error: `"${input}" starts with 0 after the country code marker. Use the country code, e.g. +97455123456.`,
    };
  }
  if (s.length < 8 || s.length > 15) {
    return {
      ok: false,
      error: `"${input}" should have between 8 and 15 digits including the country code.`,
    };
  }
  return { ok: true, e164: `+${s}`, digits: s };
}

/** Digits-only form of whatever is stored, for comparing numbers; null if unusable. */
export function phoneKey(raw: string | null | undefined): string | null {
  const r = normalizePhone(raw);
  return r.ok ? r.digits : null;
}

/**
 * CSV parsing for the WhatsApp contacts import. PURE (no imports): the browser
 * previews the file with it and the server runs it again on the same text, so a
 * client that edits the preview can never smuggle in rows the server would not
 * have produced.
 */

export const MAX_IMPORT_ROWS = 10_000;

/** RFC-4180-style parser: quoted fields, doubled quotes, CRLF, BOM. */
export function parseCsv(input: string, delimiter?: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const delim = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts = [",", ";", "\t"].map(
    (d) => [d, firstLine.split(d).length - 1] as const,
  );
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

export type ImportRow = {
  /** 1-based line number in the file (header is line 1). */
  line: number;
  name: string | null;
  phone: string;
  email: string | null;
  tags: string[];
  /** Explicit opt-in column value; null when the file has none for this row. */
  optedIn: boolean | null;
  optInDate: string | null;
  optInSource: string | null;
  custom: Record<string, string>;
};

export type ParsedImport = {
  rows: ImportRow[];
  /** Problems that stop the whole file (no phone column, too many rows). */
  fileError: string | null;
  headers: string[];
  hasOptInColumn: boolean;
};

const ALIASES: Record<string, string[]> = {
  name: ["name", "full name", "fullname", "contact name", "customer name", "الاسم"],
  firstName: ["first name", "firstname", "first_name", "given name"],
  lastName: ["last name", "lastname", "last_name", "surname", "family name"],
  phone: [
    "phone", "phone number", "phone_number", "mobile", "mobile number",
    "whatsapp", "whatsapp number", "number", "tel", "telephone", "رقم الهاتف", "الجوال",
  ],
  email: ["email", "e-mail", "email address", "البريد الالكتروني"],
  tags: ["tags", "tag", "labels", "label", "segment", "group"],
  optedIn: [
    "opted_in", "opted in", "optin", "opt_in", "opt in", "consent",
    "whatsapp opt in", "marketing consent", "whatsapp_opt_in",
  ],
  optInDate: ["opt_in_date", "opted_in_at", "opt in date", "consent date", "consent_date"],
  optInSource: ["opt_in_source", "opt in source", "consent source", "consent_source", "source"],
};

function matchColumn(header: string): string | null {
  const h = header.trim().toLowerCase();
  for (const [key, names] of Object.entries(ALIASES)) {
    if (names.includes(h)) return key;
  }
  return null;
}

function parseBool(v: string): boolean | null {
  const s = v.trim().toLowerCase();
  if (["yes", "y", "true", "1", "opted in", "opted_in", "نعم"].includes(s)) return true;
  if (["no", "n", "false", "0", "opted out", "opted_out", "لا"].includes(s)) return false;
  return null;
}

export function parseContactsCsv(text: string): ParsedImport {
  const table = parseCsv(text);
  if (table.length === 0) {
    return { rows: [], fileError: "The file is empty.", headers: [], hasOptInColumn: false };
  }
  const headers = table[0].map((h) => h.trim());
  const cols = headers.map(matchColumn);
  if (!cols.includes("phone")) {
    return {
      rows: [],
      fileError:
        'The file needs a phone column. Name it "phone" (or "mobile" / "whatsapp") in the first row.',
      headers,
      hasOptInColumn: false,
    };
  }
  if (table.length - 1 > MAX_IMPORT_ROWS) {
    return {
      rows: [],
      fileError: `The file has more than ${MAX_IMPORT_ROWS.toLocaleString()} rows. Split it into smaller files.`,
      headers,
      hasOptInColumn: false,
    };
  }

  const rows: ImportRow[] = [];
  for (let r = 1; r < table.length; r++) {
    const cells = table[r];
    const row: ImportRow = {
      line: r + 1,
      name: null,
      phone: "",
      email: null,
      tags: [],
      optedIn: null,
      optInDate: null,
      optInSource: null,
      custom: {},
    };
    let first = "";
    let last = "";
    headers.forEach((header, i) => {
      const v = (cells[i] ?? "").trim();
      const key = cols[i];
      if (key === "name") row.name = v || null;
      else if (key === "firstName") first = v;
      else if (key === "lastName") last = v;
      else if (key === "phone") row.phone = v;
      else if (key === "email") row.email = v || null;
      else if (key === "tags")
        row.tags = v.split(/[;|,]/).map((t) => t.trim()).filter(Boolean);
      else if (key === "optedIn") row.optedIn = v ? parseBool(v) : null;
      else if (key === "optInDate") row.optInDate = v || null;
      else if (key === "optInSource") row.optInSource = v || null;
      else if (header && v) row.custom[header] = v;
    });
    if (!row.name && (first || last)) row.name = `${first} ${last}`.trim();
    // keep first/last available as custom fields for template variables
    if (first) row.custom.first_name = first;
    if (last) row.custom.last_name = last;
    rows.push(row);
  }
  return { rows, fileError: null, headers, hasOptInColumn: cols.includes("optedIn") };
}

/* ───────────────────────────── export ───────────────────────────── */

/**
 * Cells that a spreadsheet would run as a formula (=, +, -, @ at the start) are
 * prefixed with an apostrophe so a hostile contact name can't execute in Excel.
 * `plain` columns (phone numbers, ISO dates) are written as they are so an export
 * can be imported straight back.
 */
function csvCell(value: unknown, plain: boolean): string {
  let s = value == null ? "" : String(value);
  if (!plain && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Build CSV text. `plainColumns` = header names exempt from formula protection. */
export function formatCsv(
  headers: string[],
  rows: unknown[][],
  plainColumns: string[] = [],
): string {
  const plain = new Set(plainColumns);
  const lines = [headers.map((h) => csvCell(h, true)).join(",")];
  for (const r of rows) {
    lines.push(r.map((v, i) => csvCell(v, plain.has(headers[i]))).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Trim, drop empties/duplicates, cap length and count. */
export function cleanTagList(tags: string[] | undefined, max = 15): string[] {
  const out: string[] = [];
  for (const t of tags ?? []) {
    const v = t.trim().slice(0, 40);
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

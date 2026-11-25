import "server-only";

import { GEMINI_API_KEY, GEMINI_MODEL } from "@/lib/ai/providers";

/** Gemini takes the PDF inline (base64); keep well under its request cap. */
export const MAX_PDF_DATE_SCAN_BYTES = 10 * 1024 * 1024;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type PdfOfferDates = { startDate: string | null; endDate: string | null };

function validIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : value;
}

/**
 * Ask Gemini for the validity window printed in an offer PDF. Returns nulls when
 * the PDF states no dates (or AI isn't configured / the call fails) — callers
 * treat that as "leave the date fields for the user to fill".
 */
export async function extractOfferDatesFromPdf(
  bytes: Buffer,
  today: string,
): Promise<PdfOfferDates> {
  const none: PdfOfferDates = { startDate: null, endDate: null };
  const key = GEMINI_API_KEY();
  if (!key) return none;

  const prompt =
    "This PDF is a promotional offer, menu or flyer. Find the period during " +
    "which it is valid. Reply with JSON only: " +
    '{"startDate": "YYYY-MM-DD" | null, "endDate": "YYYY-MM-DD" | null}. ' +
    "Use null for any date the document does not state. A single day or a " +
    "weekday-only promotion (e.g. 'every Wednesday') with no calendar dates is " +
    `null/null. If a date has no year, assume the year that makes it the next ` +
    `occurrence on or after today (${today}). Do not guess.`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${key}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  inlineData: {
                    mimeType: "application/pdf",
                    data: bytes.toString("base64"),
                  },
                },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
      },
    );
    if (!res.ok) return none;
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("");
    if (!text) return none;
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const startDate = validIsoDate(parsed.startDate);
    const endDate = validIsoDate(parsed.endDate);
    // An inverted range is a misread — drop it rather than prefill nonsense.
    if (startDate && endDate && endDate < startDate) return none;
    return { startDate, endDate };
  } catch {
    return none;
  }
}

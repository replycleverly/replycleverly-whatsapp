import { NextResponse, type NextRequest } from "next/server";

import {
  getQuestionnaireExport,
  getQuestionnaireRow,
  isAccessError,
  resolveQuestionnaireAccess,
} from "@/lib/questionnaires/queries";
import { formatAnswer } from "@/lib/questionnaires/validation";

export const dynamic = "force-dynamic";

function refuse(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

function csvCell(value: string): string {
  // Neutralise spreadsheet formulas (=, +, -, @) typed by a respondent: this
  // file is opened in Excel/Sheets by the business, and an answer must never
  // run as a formula there.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * GET /api/questionnaires/<id>/export?team=<teamId>
 *
 * Every response (not a page) as CSV. Re-runs the same scope and permission
 * checks as the Responses page, since this URL is callable directly.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ questionnaireId: string }> },
) {
  const { questionnaireId } = await params;
  const teamId = request.nextUrl.searchParams.get("team") ?? "";
  if (!teamId) {
    return refuse(400, "Select a business from the switcher to export.");
  }

  const access = await resolveQuestionnaireAccess(teamId);
  if (isAccessError(access)) {
    return refuse(access.denied ? 403 : 500, access.message);
  }

  const row = await getQuestionnaireRow(access.teamId, questionnaireId);
  if (!row) {
    return refuse(404, "This questionnaire doesn't exist in the selected business.");
  }

  const { columns, responses } = await getQuestionnaireExport(row);

  const lines = [
    [
      "Submitted at",
      "Source",
      "Contact name",
      "Contact email",
      "Ticket",
      "Conversation ID",
      ...columns.map((q) => q.label),
    ]
      .map(csvCell)
      .join(","),
    ...responses.map((response) =>
      [
        response.submittedAt,
        response.personal ? response.source : "shared link",
        response.contactName ?? "",
        response.contactEmail ?? "",
        response.ticketReference ?? response.ticketId ?? "",
        response.conversationId ?? "",
        ...columns.map((q) => formatAnswer(q, response.answers[q.id])),
      ]
        .map(csvCell)
        .join(","),
    ),
  ];

  const slug =
    row.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "questionnaire";

  // BOM so Excel reads the file as UTF-8 (accents, Arabic, emoji).
  return new NextResponse(`\uFEFF${lines.join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${slug}-responses.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

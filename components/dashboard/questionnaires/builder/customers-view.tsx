"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { fetchQuestionnaireCustomers } from "@/lib/questionnaires/actions";
import {
  BAND_LABELS,
  bandOf,
  headlineQuestion,
  METRIC_INFO,
  SOURCE_LABELS,
  type Band,
} from "@/lib/questionnaires/analytics";
import { ratingLevels } from "@/lib/questionnaires/definitions";
import { collectAnswerKey } from "@/lib/questionnaires/settings";
import type {
  QuestionnaireCustomersPage,
  QuestionnaireDetail,
  QuestionnairePageError,
  QuestionnaireResponseRecord,
} from "@/lib/questionnaires/types";

import { PaginationFooter } from "../pagination-footer";

function contactValue(
  response: QuestionnaireResponseRecord,
  fieldId: string,
): string {
  const stored = response.answers[collectAnswerKey(fieldId)];
  if (typeof stored === "string" && stored) return stored;
  if (fieldId === "name") return response.contactName ?? "";
  if (fieldId === "email") return response.contactEmail ?? "";
  return "";
}

/**
 * The Customers tab: who answered, with the contact details the form asked for
 * (chosen in Settings → Information to collect), their score, and where the
 * answer came from. Paging, search and the score filter run on the server, so
 * only the visible page is ever loaded. Exports use the same data as the CSV
 * download.
 */
export function CustomersView({
  teamId,
  questionnaire: q,
}: {
  teamId: string;
  questionnaire: QuestionnaireDetail;
}) {
  const { settings, questions } = q;
  const [band, setBand] = useState<"all" | Band>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [pageNumber, setPageNumber] = useState(1);
  const [data, setData] = useState<QuestionnaireCustomersPage | QuestionnairePageError | null>(null);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  const fields = settings.collect.filter((field) => field.enabled);
  const headline = headlineQuestion(questions, settings.metric);
  const metric = settings.metric === "none" ? null : settings.metric;
  const levels = headline ? ratingLevels(headline) : 10;

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    const result = await fetchQuestionnaireCustomers(teamId, q.id, {
      page: pageNumber,
      search,
      band,
    });
    // A slower, older request must not overwrite a newer one.
    if (id !== requestId.current) return;
    setData(result);
    setLoading(false);
  }, [teamId, q.id, pageNumber, search, band]);

  useEffect(() => {
    void load();
  }, [load]);

  // Search runs on the server; debounce typing, and start from page one.
  useEffect(() => {
    const handle = setTimeout(() => {
      setSearch(searchInput.trim());
      setPageNumber(1);
    }, 300);
    return () => clearTimeout(handle);
  }, [searchInput]);

  const scoreOf = (response: QuestionnaireResponseRecord): number | null => {
    if (!headline) return null;
    const value = response.answers[headline.id];
    return typeof value === "number" ? value : null;
  };

  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if ("message" in data) {
    return (
      <div className="rep">
        <div className="card">
          <p className="hint">{data.message}</p>
        </div>
      </div>
    );
  }

  const rows = data.rows;
  const { overall, pagination } = data;

  if (overall === 0) {
    return (
      <div className="rep">
        <div className="card" style={{ textAlign: "center", padding: "36px 20px" }}>
          <h3 style={{ fontSize: 18 }}>No customers yet</h3>
          <p className="hint" style={{ maxWidth: 420, margin: "6px auto 0" }}>
            People appear here as they answer, with the details you chose to
            collect in Settings.
          </p>
        </div>
      </div>
    );
  }

  const labels = metric ? BAND_LABELS[metric] : null;
  const bandIndex: Record<Band, number> = { hi: 0, mid: 1, lo: 2 };
  const bandClass: Record<Band, string> = { hi: "promoter", mid: "passive", lo: "detractor" };

  return (
    <div className="rep">
      <div className="rhead">
        <h2>Customers</h2>
        <span className="note">{overall.toLocaleString()} responses</span>
        <span className="sp" />
        <Button asChild variant="outline">
          <a href={`/api/questionnaires/${q.id}/export?team=${encodeURIComponent(teamId)}`}>
            Export Excel
          </a>
        </Button>
        <Button type="button" variant="outline" onClick={() => window.print()}>
          Export PDF
        </Button>
      </div>

      <div className="card">
        <div className="toolbar">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={2}
            className="flex-wrap"
            value={band}
            onValueChange={(value) => {
              if (!value) return;
              setBand(value as "all" | Band);
              setPageNumber(1);
            }}
            aria-label="Filter by result"
          >
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            {labels &&
              (["hi", "mid", "lo"] as const).map((key) => (
                <ToggleGroupItem key={key} value={key}>
                  {labels[bandIndex[key]].replace(/ \(.*\)/, "")}
                </ToggleGroupItem>
              ))}
          </ToggleGroup>
          <span className="sp" />
          {fields.length > 0 && (
            <input
              type="text"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Filter by keyword"
              aria-label="Filter customers"
            />
          )}
        </div>

        <p className="hint" style={{ marginBottom: 10 }}>
          {fields.length > 0
            ? `Showing: ${fields.map((f) => f.label).join(", ")}. Change this in Settings, under Information to collect.`
            : "No contact details are collected. Turn some on in Settings, under Information to collect."}
        </p>

        <div className="tblwrap">
          <table>
            <thead>
              <tr>
                {fields.map((field) => (
                  <th key={field.id}>{field.label}</th>
                ))}
                {headline && metric && (
                  <>
                    <th>{METRIC_INFO[metric].name} score</th>
                    <th>Result</th>
                  </>
                )}
                <th>Source</th>
                <th>Ticket</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((response) => {
                const score = scoreOf(response);
                const key = metric && score !== null ? bandOf(metric, score, levels) : null;
                return (
                  <tr key={response.id}>
                    {fields.map((field) => (
                      <td key={field.id}>{contactValue(response, field.id) || "-"}</td>
                    ))}
                    {headline && metric && (
                      <>
                        <td className="num">
                          <b>{score ?? "-"}</b>
                        </td>
                        <td>
                          {key && labels ? (
                            <span className={`tpill ${bandClass[key]}`}>
                              {labels[bandIndex[key]].replace(/ \(.*\)/, "")}
                            </span>
                          ) : (
                            "-"
                          )}
                        </td>
                      </>
                    )}
                    <td>{SOURCE_LABELS[response.source]}</td>
                    <td>{response.ticketReference ?? "-"}</td>
                    <td>
                      {new Date(response.submittedAt).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={fields.length + (headline && metric ? 2 : 0) + 3}
                    style={{ textAlign: "center", color: "var(--muted)", padding: 24 }}
                  >
                    No customers match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {pagination.total > pagination.pageSize && (
          <PaginationFooter pagination={pagination} busy={loading} onPage={setPageNumber} />
        )}
      </div>
    </div>
  );
}

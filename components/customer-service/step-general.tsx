"use client";

import {
  type CustomerServiceConfig,
  type TicketPriorityKey,
  TICKET_CSAT_RATING_STYLES,
} from "@/lib/ai-setup/types";
import { formatSlaMinutes } from "@/lib/customer-service/sla";
import {
  RATING_STYLE_LABELS,
  ratingDisplay,
} from "@/lib/tickets/csat-display";
import { TicketCreationCard } from "@/components/customer-service/ticket-creation-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type StepGeneralProps = {
  teamId: string | null;
  value: CustomerServiceConfig["general"];
  onChange: (next: CustomerServiceConfig["general"]) => void;
  ticketConfig: CustomerServiceConfig["ticketConfig"];
  onTicketConfigChange: (next: CustomerServiceConfig["ticketConfig"]) => void;
};

const PRIORITY_META: Record<
  TicketPriorityKey,
  { label: string; pill: string }
> = {
  URGENT: { label: "Urgent", pill: "border border-[rgba(239,68,68,0.3)] bg-[rgba(239,68,68,0.12)] text-[#EF4444]" },
  HIGH: { label: "High", pill: "border border-[rgba(249,115,22,0.3)] bg-[rgba(249,115,22,0.12)] text-[#F97316]" },
  MEDIUM: { label: "Medium", pill: "border border-[rgba(234,179,8,0.3)] bg-[rgba(234,179,8,0.12)] text-[#EAB308]" },
  LOW: { label: "Low", pill: "border border-[rgba(59,130,246,0.3)] bg-[rgba(59,130,246,0.12)] text-[#60A5FA]" },
};

// Render order in the table matches the mockup (Urgent → Low).
const PRIORITY_ROW_ORDER: TicketPriorityKey[] = [
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
];

/** Clamp a raw number-input value to a non-negative whole number of minutes. */
function parseMinutes(raw: string): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function StepGeneral({
  teamId,
  value,
  onChange,
  ticketConfig,
  onTicketConfigChange,
}: StepGeneralProps) {
  const ticketCsat = ticketConfig.csat;
  return (
    <div className="cs-wiz-step-page active">
      <div className="biz-step-title">General Settings</div>
      <p className="biz-step-desc">
        Configure your response time targets for each priority level and how
        satisfaction is captured after a ticket is resolved. Post-chat
        satisfaction now lives in AI Agent → Data Collection.
      </p>

      <TicketCreationCard teamId={teamId} />

      {/* CARD 1: Priority & SLA Targets */}
      <div className="biz-card">
        <div className="biz-card-heading">
          <div className="biz-card-num">1</div>
          <div>
            <div className="biz-card-title">Priority &amp; SLA Targets</div>
            <div className="biz-card-sub">
              Target response and resolution times per priority level.
            </div>
          </div>
        </div>
        <table className="sla-table" style={{ marginTop: "14px" }}>
          <thead>
            <tr>
              <th>PRIORITY</th>
              <th>FIRST RESPONSE (MIN)</th>
              <th>RESOLUTION (MIN)</th>
            </tr>
          </thead>
          <tbody>
            {PRIORITY_ROW_ORDER.map((priority) => {
              const meta = PRIORITY_META[priority];
              const target = value.slaTargets[priority];
              return (
                <tr key={priority}>
                  <td>
                    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.pill}`}>
                      {meta.label}
                    </span>
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      aria-label={`${meta.label} first response target in minutes`}
                      value={target.firstResponseMinutes}
                      onChange={(event) =>
                        onChange({
                          ...value,
                          slaTargets: {
                            ...value.slaTargets,
                            [priority]: {
                              ...target,
                              firstResponseMinutes: parseMinutes(
                                event.target.value,
                              ),
                            },
                          },
                        })
                      }
                    />
                    <div className="sla-hint">
                      {formatSlaMinutes(target.firstResponseMinutes)}
                    </div>
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      aria-label={`${meta.label} resolution target in minutes`}
                      value={target.resolutionMinutes}
                      onChange={(event) =>
                        onChange({
                          ...value,
                          slaTargets: {
                            ...value.slaTargets,
                            [priority]: {
                              ...target,
                              resolutionMinutes: parseMinutes(
                                event.target.value,
                              ),
                            },
                          },
                        })
                      }
                    />
                    <div className="sla-hint">
                      {formatSlaMinutes(target.resolutionMinutes)}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* CARD 2: Ticket CSAT (email) */}
      <div className="biz-card" style={{ marginTop: "14px" }}>
        <div className="biz-card-heading">
          <div className="biz-card-num">2</div>
          <div>
            <div className="biz-card-title">
              Post-resolution CSAT — Tickets (email)
            </div>
            <div className="biz-card-sub">
              When a ticket is first marked resolved or closed, email the
              customer a 1–5 rating request. Sent once per ticket over your
              business&rsquo;s SMTP.
            </div>
          </div>
        </div>

        <div
          style={{
            marginTop: "16px",
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: "12px",
            padding: "4px 16px",
          }}
        >
          <div className="biz-toggle-row" style={{ borderBottom: "none" }}>
            <div>
              <div
                style={{
                  fontSize: "13px",
                  fontWeight: 600,
                  color: "var(--text-primary)",
                }}
              >
                Email a CSAT request when a ticket is resolved
              </div>
              <div
                style={{
                  fontSize: "13.5px",
                  color: "var(--text-muted)",
                  marginTop: "2px",
                }}
              >
                Requires the customer&rsquo;s email and configured SMTP. Five
                rating buttons (1–5) are added to the email automatically.
              </div>
            </div>
            <label className="rc-toggle">
              <input
                type="checkbox"
                checked={ticketCsat.enabled}
                onChange={(event) =>
                  onTicketConfigChange({
                    ...ticketConfig,
                    csat: { ...ticketCsat, enabled: event.target.checked },
                  })
                }
              />
              <span className="rc-toggle-slider" />
            </label>
          </div>
        </div>

        <div className="form-group" style={{ marginTop: "16px" }}>
          <label className="form-label">Email subject</label>
          <input
            type="text"
            className="form-input"
            value={ticketCsat.emailSubject}
            disabled={!ticketCsat.enabled}
            onChange={(event) =>
              onTicketConfigChange({
                ...ticketConfig,
                csat: { ...ticketCsat, emailSubject: event.target.value },
              })
            }
          />
        </div>

        <div className="form-group" style={{ marginTop: "16px", marginBottom: 0 }}>
          <label className="form-label">Email message</label>
          <textarea
            className="form-input"
            rows={5}
            value={ticketCsat.emailBody}
            disabled={!ticketCsat.enabled}
            onChange={(event) =>
              onTicketConfigChange({
                ...ticketConfig,
                csat: { ...ticketCsat, emailBody: event.target.value },
              })
            }
          />
          <div
            style={{
              marginTop: "8px",
              fontSize: "13px",
              color: "var(--text-muted)",
              lineHeight: 1.5,
            }}
          >
            Variables:{" "}
            <code>{"{ticket_id}"}</code> <code>{"{customer_name}"}</code>{" "}
            <code>{"{support_team_name}"}</code>. The rating buttons are appended
            below your message — don&rsquo;t add them yourself.
          </div>
        </div>

        <div className="form-group" style={{ marginTop: "16px", marginBottom: 0 }}>
          <label className="form-label">Rating style</label>
          <Select
            value={ticketCsat.ratingStyle}
            disabled={!ticketCsat.enabled}
            onValueChange={(v) =>
              onTicketConfigChange({
                ...ticketConfig,
                csat: {
                  ...ticketCsat,
                  ratingStyle: v as typeof ticketCsat.ratingStyle,
                },
              })
            }
          >
            <SelectTrigger className="form-input">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TICKET_CSAT_RATING_STYLES.map((style) => (
                <SelectItem key={style} value={style}>
                  {RATING_STYLE_LABELS[style]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div
            style={{
              marginTop: "10px",
              display: "flex",
              gap: "8px",
              flexWrap: "wrap",
              fontSize: "20px",
            }}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <span
                key={n}
                aria-hidden
                style={{
                  minWidth: "34px",
                  padding: "4px 8px",
                  border: "1px solid var(--border)",
                  borderRadius: "8px",
                  textAlign: "center",
                }}
              >
                {ratingDisplay(ticketCsat.ratingStyle, n)}
              </span>
            ))}
          </div>
          <div
            style={{
              marginTop: "8px",
              fontSize: "13px",
              color: "var(--text-muted)",
              lineHeight: 1.5,
            }}
          >
            How the 1–5 options appear in the email and the confirmation page.
            The score saved to reports is always a number 1–5.
          </div>
        </div>
      </div>
    </div>
  );
}

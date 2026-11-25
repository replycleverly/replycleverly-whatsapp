"use client";

import {
  Mail,
  MessageSquareWarning,
  Phone,
  Plus,
  Trash2,
  User,
} from "lucide-react";
import type { CSSProperties, ComponentType } from "react";

import { ClosingReasonsSection } from "@/components/dashboard/tickets-settings/closing-reasons-section";
import { TicketNumberingSection } from "@/components/dashboard/tickets-settings/ticket-numbering-section";
import {
  TICKET_FIELD_TYPES,
  type CustomerServiceConfig,
  type TicketFieldDefinition,
} from "@/lib/ai-setup/types";
import { ticketFieldTypeLabel } from "@/lib/customer-service/ticket-fields";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type StepTicketFieldsProps = {
  value: CustomerServiceConfig["ticketFields"];
  onChange: (next: CustomerServiceConfig["ticketFields"]) => void;
  teamId: string;
};

/** Presentation only — the fields themselves come from `value.standard`. */
const STANDARD_FIELD_ICONS: Record<
  string,
  {
    Icon: ComponentType<{ className?: string; style?: CSSProperties }>;
    color: string;
  }
> = {
  name: { Icon: User, color: "var(--accent)" },
  email: { Icon: Mail, color: "#5C8DEE" },
  phone: { Icon: Phone, color: "#22C55E" },
  complaint: { Icon: MessageSquareWarning, color: "#F97316" },
};

export function StepTicketFields({
  value,
  onChange,
  teamId,
}: StepTicketFieldsProps) {
  function updateAdditional(
    key: string,
    patch: Partial<TicketFieldDefinition>,
  ) {
    onChange({
      ...value,
      additional: value.additional.map((field) =>
        field.key === key ? { ...field, ...patch } : field,
      ),
    });
  }

  function addAdditional() {
    onChange({
      ...value,
      additional: [
        ...value.additional,
        { key: crypto.randomUUID(), label: "", type: "text", required: false },
      ],
    });
  }

  function removeAdditional(key: string) {
    onChange({
      ...value,
      additional: value.additional.filter((field) => field.key !== key),
    });
  }

  return (
    <div className="cs-wiz-step-page active">
      <div className="biz-step-title">Tickets</div>
      <p className="biz-step-desc">
        Configure what information the AI collects to build a ticket, how tickets
        are numbered, and the reasons agents can pick when closing one.
      </p>

      {/* CARD 1: Standard Fields */}
      <div className="biz-card" style={{ marginBottom: "14px" }}>
        <div className="biz-card-heading">
          <div className="biz-card-num">1</div>
          <div>
            <div className="biz-card-title">Standard Fields</div>
            <div className="biz-card-sub">
              These are always collected and form the core of every ticket.
            </div>
          </div>
        </div>
        <div
          style={{
            marginTop: "14px",
            display: "flex",
            flexDirection: "column",
            gap: "6px",
          }}
        >
          {value.standard.map((field) => {
            const { Icon, color } = STANDARD_FIELD_ICONS[field.key] ?? {
              Icon: MessageSquareWarning,
              color: "var(--text-muted)",
            };
            return (
            <div
              key={field.key}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "9px 12px",
                background: "var(--bg-input)",
                border: "1px solid var(--border)",
                borderRadius: "8px",
              }}
            >
              <div className="flex items-center gap-2">
                <Icon className="size-[13px]" style={{ color }} />
                <span
                  style={{
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "var(--text-primary)",
                  }}
                >
                  {field.label}
                </span>
                <span
                  style={{
                    fontSize: "10.5px",
                    color: "var(--text-muted)",
                    border: "1px solid var(--border)",
                    padding: "1px 7px",
                    borderRadius: "100px",
                  }}
                >
                  {ticketFieldTypeLabel(field.type)}
                </span>
              </div>
              <span
                style={{
                  fontSize: "10.5px",
                  background: "var(--accent-soft)",
                  color: "var(--accent)",
                  padding: "2px 8px",
                  borderRadius: "100px",
                  fontWeight: 600,
                }}
              >
                Always collected
              </span>
            </div>
            );
          })}
        </div>
      </div>

      {/* CARD 2: Additional Fields */}
      <div className="biz-card">
        <div className="biz-card-heading">
          <div className="biz-card-num">2</div>
          <div>
            <div className="biz-card-title">Additional Fields</div>
            <div className="biz-card-sub">
              Extra details carried on every ticket. Give each one a label and a
              data type, and mark whether it must be filled in.
            </div>
          </div>
        </div>

        <div style={{ marginTop: "14px" }}>
          {value.additional.length === 0 ? (
            <div
              style={{
                fontSize: "13px",
                color: "var(--text-muted)",
                padding: "8px 0",
              }}
            >
              No additional fields yet. Click &ldquo;Add Field&rdquo; below.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {value.additional.map((field) => (
                <div
                  key={field.key}
                  style={{
                    background: "var(--bg-panel)",
                    border: "1px solid var(--border)",
                    borderRadius: "10px",
                    padding: "14px 16px",
                  }}
                >
                  {/* One row on desktop; stacks once there is no room for it. */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div
                      className="form-group min-w-0 flex-1"
                      style={{ margin: 0, maxWidth: "none" }}
                    >
                      <label className="cs-form-label">Field Label</label>
                      <input
                        className="form-input"
                        style={{ width: "100%" }}
                        value={field.label}
                        placeholder="e.g. Order Number"
                        onChange={(event) =>
                          updateAdditional(field.key, {
                            label: event.target.value,
                          })
                        }
                      />
                    </div>
                    <div
                      className="form-group w-full sm:w-[150px] sm:shrink-0"
                      style={{ margin: 0, maxWidth: "none" }}
                    >
                      <label className="cs-form-label">Data Type</label>
                      <Select
                        value={field.type}
                        onValueChange={(v) =>
                          updateAdditional(field.key, {
                            type: v as TicketFieldDefinition["type"],
                          })
                        }
                      >
                        <SelectTrigger
                          className="form-input w-full"
                          aria-label="Field data type"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TICKET_FIELD_TYPES.map((type) => (
                            <SelectItem key={type} value={type}>
                              {ticketFieldTypeLabel(type)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {/* Bottom padding centres these against the inputs, which
                        sit lower because of their labels. */}
                    <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-start sm:pb-[9px]">
                      <label
                        className="flex items-center gap-2 whitespace-nowrap"
                        style={{
                          fontSize: "13px",
                          color: "var(--text-body)",
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={field.required}
                          onChange={(event) =>
                            updateAdditional(field.key, {
                              required: event.target.checked,
                            })
                          }
                          style={{
                            width: "16px",
                            height: "16px",
                            accentColor: "var(--accent)",
                          }}
                          aria-label="Field required"
                        />
                        Required
                      </label>
                      <button
                        type="button"
                        className="btn-secondary shrink-0"
                        style={{ padding: "9px 11px" }}
                        onClick={() => removeAdditional(field.key)}
                        aria-label="Remove field"
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className="btn-secondary"
          style={{ marginTop: "10px", fontSize: "12.5px" }}
          onClick={addAdditional}
        >
          <Plus className="size-3" aria-hidden /> Add Field
        </button>
      </div>

      {/* Ticket numbering and closing reasons — each saves on its own. */}
      <div className="flex flex-col gap-8" style={{ marginTop: "14px" }}>
        <TicketNumberingSection teamId={teamId} />
        <ClosingReasonsSection teamId={teamId} />
      </div>
    </div>
  );
}

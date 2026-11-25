"use client";

import { Info, Plus, Trash2 } from "lucide-react";

import type {
  CustomEmailTemplate,
  CustomerServiceConfig,
} from "@/lib/ai-setup/types";
import { EMAIL_TEMPLATE_VARIABLES } from "@/lib/customer-service/types";

type EmailTemplates = CustomerServiceConfig["emailTemplates"];
type TemplateKey = "ticketCreated" | "ticketResolved" | "couldNotReach";
type Template = EmailTemplates[TemplateKey];

type StepEmailTemplatesProps = {
  value: EmailTemplates;
  onChange: (next: EmailTemplates) => void;
};

const TEMPLATES: {
  key: TemplateKey;
  num: number;
  title: string;
  description: string;
}[] = [
  {
    key: "ticketCreated",
    num: 1,
    title: "Ticket Created",
    description:
      "When enabled, the customer is emailed their ticket number as soon as a ticket is created (e.g. when no agent is available). Turn off to create the ticket without sending the customer an email.",
  },
  {
    key: "ticketResolved",
    num: 2,
    title: "Ticket Resolved",
    description: "Selectable when you close a ticket as resolved",
  },
  {
    key: "couldNotReach",
    num: 3,
    title: "Could Not Reach Customer",
    description: "Selectable when you close a ticket you couldn’t reach the customer on",
  },
];

export function StepEmailTemplates({
  value,
  onChange,
}: StepEmailTemplatesProps) {
  function updateTemplate(key: TemplateKey, patch: Partial<Template>) {
    onChange({ ...value, [key]: { ...value[key], ...patch } });
  }

  function addCustomTemplate() {
    onChange({
      ...value,
      customTemplates: [
        ...value.customTemplates,
        { name: "", subject: "", body: "", enabled: true },
      ],
    });
  }

  function updateCustomTemplate(
    index: number,
    patch: Partial<CustomEmailTemplate>,
  ) {
    onChange({
      ...value,
      customTemplates: value.customTemplates.map((tpl, i) =>
        i === index ? { ...tpl, ...patch } : tpl,
      ),
    });
  }

  function removeCustomTemplate(index: number) {
    onChange({
      ...value,
      customTemplates: value.customTemplates.filter((_, i) => i !== index),
    });
  }

  return (
    <div className="cs-wiz-step-page active">
      <div className="biz-step-title">Email Templates</div>
      <p className="biz-step-desc">
        Customize the emails sent to customers when their ticket is created,
        resolved, or when you couldn&rsquo;t reach them. Add your own templates
        too.
      </p>

      <div>
        {TEMPLATES.map(({ key, num, title, description }) => {
          const template = value[key];
          return (
            <div
              key={key}
              className="biz-card"
              style={{ marginBottom: "12px" }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                  marginBottom: "6px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    minWidth: 0,
                    flex: 1,
                  }}
                >
                  <span
                    style={{
                      flex: "none",
                      width: "22px",
                      height: "22px",
                      borderRadius: "50%",
                      background: "var(--accent-soft)",
                      border: "1.5px solid var(--accent)",
                      color: "var(--accent)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "11px",
                      fontWeight: 700,
                    }}
                  >
                    {num}
                  </span>
                  <span
                    style={{
                      fontSize: "13.5px",
                      fontWeight: 600,
                      color: "var(--text-primary)",
                    }}
                  >
                    {title}
                  </span>
                </div>
                <label
                  style={{
                    flex: "none",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    cursor: "pointer",
                    fontSize: "12px",
                    color: "var(--text-medium)",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={template.enabled}
                    onChange={(event) =>
                      updateTemplate(key, { enabled: event.target.checked })
                    }
                    style={{
                      accentColor: "var(--accent)",
                      width: "14px",
                      height: "14px",
                    }}
                    aria-label={`Enable ${title} email`}
                  />{" "}
                  Enabled
                </label>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "5px",
                  fontSize: "11px",
                  color: "var(--text-dim)",
                  margin: "0 0 10px 30px",
                }}
              >
                <Info className="size-[11px]" aria-hidden /> {description}
              </div>

              <div style={{ marginBottom: "10px" }}>
                <label className="cs-form-label">Subject</label>
                <input
                  className="form-input"
                  style={{ width: "100%" }}
                  value={template.subject}
                  disabled={!template.enabled}
                  onChange={(event) =>
                    updateTemplate(key, { subject: event.target.value })
                  }
                />
              </div>

              <div>
                <label className="cs-form-label">Body</label>
                <textarea
                  className="form-input"
                  rows={6}
                  style={{
                    width: "100%",
                    resize: "vertical",
                    lineHeight: 1.6,
                  }}
                  value={template.body}
                  disabled={!template.enabled}
                  onChange={(event) =>
                    updateTemplate(key, { body: event.target.value })
                  }
                />
              </div>
            </div>
          );
        })}

        {value.customTemplates.map((tpl, index) => (
          <div
            key={index}
            className="biz-card"
            style={{ marginBottom: "12px" }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "10px",
                marginBottom: "10px",
              }}
            >
              <div className="form-group" style={{ flex: 1, margin: 0 }}>
                <label className="cs-form-label">Template Name</label>
                <input
                  className="form-input"
                  style={{ width: "100%" }}
                  value={tpl.name}
                  placeholder="e.g. Escalated to Team"
                  onChange={(event) =>
                    updateCustomTemplate(index, { name: event.target.value })
                  }
                />
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{ marginTop: "29px", padding: "9px 11px" }}
                onClick={() => removeCustomTemplate(index)}
                aria-label="Remove template"
              >
                <Trash2 className="size-3.5" aria-hidden />
              </button>
            </div>
            <div style={{ marginBottom: "10px" }}>
              <label className="cs-form-label">Subject</label>
              <input
                className="form-input"
                style={{ width: "100%" }}
                value={tpl.subject}
                onChange={(event) =>
                  updateCustomTemplate(index, { subject: event.target.value })
                }
              />
            </div>
            <div>
              <label className="cs-form-label">Body</label>
              <textarea
                className="form-input"
                rows={6}
                style={{ width: "100%", resize: "vertical", lineHeight: 1.6 }}
                value={tpl.body}
                onChange={(event) =>
                  updateCustomTemplate(index, { body: event.target.value })
                }
              />
            </div>
          </div>
        ))}
      </div>

      <button
        type="button"
        className="btn-secondary"
        style={{ fontSize: "12.5px", marginBottom: "6px" }}
        onClick={addCustomTemplate}
      >
        <Plus className="size-3" aria-hidden /> Add Custom Email Template
      </button>

      <div
        style={{
          margin: "8px 0 4px",
          fontSize: "11px",
          color: "var(--text-muted)",
        }}
      >
        Available variables:{" "}
        {EMAIL_TEMPLATE_VARIABLES.map((variable) => (
          <code
            key={variable}
            style={{
              background: "var(--bg-input)",
              padding: "1px 5px",
              borderRadius: "4px",
              color: "var(--accent)",
              marginRight: "4px",
            }}
          >
            {variable}
          </code>
        ))}
      </div>
    </div>
  );
}

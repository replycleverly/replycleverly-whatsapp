"use client";

import { ArrowRight, Bell, Bot, Lock, MailWarning, Route, Ticket } from "lucide-react";
import Link from "next/link";

import { TagInput } from "@/components/customer-service/tag-input";
import type { CustomerServiceConfig } from "@/lib/ai-setup/types";
import { MAX_TRIGGER_WORDS } from "@/lib/customer-service/types";

type StepTriggersAlertsProps = {
  value: CustomerServiceConfig["triggersAlerts"];
  onChange: (next: CustomerServiceConfig["triggersAlerts"]) => void;
  /**
   * Team alert emails are sent over the business's OWN SMTP. Without it the
   * email-alert toggle and the recipient list are read-only. The stored
   * preference is kept, but the UI stops pretending mail can go out.
   */
  smtpConfigured: boolean;
};

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function StepTriggersAlerts({
  value,
  onChange,
  smtpConfigured,
}: StepTriggersAlertsProps) {
  const emailAlertsLocked = !smtpConfigured;
  const atWordLimit = value.triggerWords.length >= MAX_TRIGGER_WORDS;
  const showRecipientsHint =
    smtpConfigured &&
    value.emailAlertsEnabled &&
    value.alertRecipients.length === 0;

  return (
    <div className="cs-wiz-step-page active">
      <div className="biz-step-title">Triggers &amp; Alerts</div>
      <p className="biz-step-desc">
        Decide when the AI should raise a support ticket, and how your team is
        alerted the moment it happens.
      </p>

      {/* Lifecycle banner */}
      <div
        style={{
          background: "var(--accent-softest)",
          border: "1px solid var(--accent-border)",
          borderRadius: "12px",
          padding: "14px 18px",
          marginBottom: "18px",
          display: "flex",
          gap: "12px",
          alignItems: "flex-start",
        }}
      >
        <Route
          className="size-[18px] shrink-0"
          style={{ color: "var(--accent)", marginTop: "2px" }}
          aria-hidden
        />
        <div>
          <div
            style={{
              fontSize: "13.5px",
              fontWeight: 700,
              color: "var(--text-primary)",
              fontFamily: "'Bricolage Grotesque', sans-serif",
              marginBottom: "4px",
            }}
          >
            How a ticket works
          </div>
          <div
            style={{
              fontSize: "13px",
              color: "var(--text-body)",
              lineHeight: 1.6,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "7px",
            }}
          >
            <span className="inline-flex items-center gap-[5px]">
              <Bot className="size-[13px]" style={{ color: "var(--accent)" }} aria-hidden />{" "}
              AI detects a trigger
            </span>
            <ArrowRight className="size-3" style={{ color: "var(--text-dim)" }} aria-hidden />
            <span className="inline-flex items-center gap-[5px]">
              <Bell className="size-[13px]" style={{ color: "var(--accent)" }} aria-hidden />{" "}
              Your team is alerted
            </span>
            <ArrowRight className="size-3" style={{ color: "var(--text-dim)" }} aria-hidden />
            <span className="inline-flex items-center gap-[5px]">
              <Ticket className="size-[13px]" style={{ color: "var(--accent)" }} aria-hidden />{" "}
              Ticket if nobody picks it up
            </span>
            <ArrowRight className="size-3" style={{ color: "var(--text-dim)" }} aria-hidden />
            <span className="inline-flex items-center gap-[5px]">
              <Lock className="size-[13px]" style={{ color: "#22C55E" }} aria-hidden />{" "}
              Only a human can close it
            </span>
          </div>
        </div>
      </div>

      {/* CARD 1: When to raise a ticket */}
      <div className="biz-card" style={{ marginBottom: "14px" }}>
        <div className="biz-card-heading">
          <div className="biz-card-num">1</div>
          <div>
            <div className="biz-card-title">When to Hand Over to a Human</div>
            <div className="biz-card-sub">
              These conditions take the conversation off the AI and put it in
              front of your team, with a ticket as the safety net.
            </div>
          </div>
        </div>

        {/* Trigger words */}
        <div style={{ marginTop: "16px" }}>
          <label
            className="form-label"
            style={{
              display: "flex",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: "10px",
            }}
          >
            <span>Trigger Words &amp; Phrases</span>
            <span
              style={{
                fontSize: "12px",
                fontWeight: 600,
                color: atWordLimit ? "var(--accent)" : "var(--text-muted)",
              }}
            >
              {value.triggerWords.length} / {MAX_TRIGGER_WORDS}
            </span>
          </label>
          <div
            style={{
              fontSize: "13px",
              color: "var(--text-muted)",
              marginBottom: "10px",
              lineHeight: 1.5,
            }}
          >
            If a customer&rsquo;s message contains any of these, the AI stops
            answering and the chat goes straight to your available agents. A
            ticket is raised automatically if nobody is available, or if nobody
            picks it up in time. Add up to {MAX_TRIGGER_WORDS}{" "}
            words or phrases &mdash; the ones that matter most to your business.
          </div>
          <TagInput
            values={value.triggerWords}
            onChange={(triggerWords) => onChange({ ...value, triggerWords })}
            placeholder="e.g. refund, cancel, lawyer, complaint…"
            ariaLabel="Add a trigger word"
            maxItems={MAX_TRIGGER_WORDS}
            maxItemsMessage={`You've added the maximum of ${MAX_TRIGGER_WORDS} trigger words. Remove one to add another.`}
          />
        </div>

        {/* Behaviour detection (triggersAlerts.frustrationEscalation). Read by
            the chat worker, which passes the trigger words above to the intent
            engine as TOPICS — so paraphrases escalate too. These always raise a
            ticket immediately and route to a person, whatever the AI Agent's
            "When No Information is Available" fallback is set to. */}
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
                Detect complaints and frustration
              </div>
              <div
                style={{
                  fontSize: "13.5px",
                  color: "var(--text-muted)",
                  marginTop: "2px",
                }}
              >
                Reads what the customer means, not just the words above &mdash;
                so &ldquo;I will complain&rdquo;, threats to involve a lawyer or
                the authorities, and repeated anger are caught even when your
                list doesn&rsquo;t match. These always raise a ticket straight
                away and put the chat in front of a person.
              </div>
            </div>
            <label className="rc-toggle">
              <input
                type="checkbox"
                checked={value.frustrationEscalation}
                onChange={(event) =>
                  onChange({
                    ...value,
                    frustrationEscalation: event.target.checked,
                  })
                }
              />
              <span className="rc-toggle-slider" />
            </label>
          </div>
        </div>

        {/* Wait-timeout path to a ticket. The window itself
            (agent_runtime_config.agent_assignment_timeout_minutes, default 10)
            isn't editable here yet, so this is explanatory copy only. */}
        <p
          style={{
            marginTop: "16px",
            fontSize: "13px",
            color: "var(--text-muted)",
            lineHeight: 1.6,
          }}
        >
          The same happens when a customer simply asks for a person: they wait in
          your queue, and if no agent picks up their chat in time (about ten
          minutes) a ticket is raised, so their request is never left waiting.
        </p>
      </div>

      {/* CARD 2: Instant alerts */}
      <div className="biz-card">
        <div className="biz-card-heading">
          <div className="biz-card-num">2</div>
          <div>
            <div className="biz-card-title">Instant Alerts</div>
            <div className="biz-card-sub">
              Get notified the moment a ticket is raised so a human can step in
              quickly.
            </div>
          </div>
        </div>

        {emailAlertsLocked ? (
          <div
            style={{
              marginTop: "16px",
              background: "rgba(245, 158, 11, 0.1)",
              border: "1px solid rgba(245, 158, 11, 0.35)",
              borderRadius: "12px",
              padding: "12px 16px",
              display: "flex",
              gap: "10px",
              alignItems: "flex-start",
            }}
          >
            <MailWarning
              className="size-[18px] shrink-0"
              style={{ color: "#F59E0B", marginTop: "1px" }}
              aria-hidden
            />
            <div
              style={{
                fontSize: "13px",
                color: "var(--text-body)",
                lineHeight: 1.6,
              }}
            >
              <span
                style={{ fontWeight: 600, color: "var(--text-primary)" }}
              >
                Email alerts need your SMTP.
              </span>{" "}
              Team alerts are sent from your own mail server, and this business
              has none configured yet, so the email options below are turned
              off. Set it up in{" "}
              <Link
                href="/dashboard/settings/integrations"
                style={{
                  color: "var(--accent)",
                  fontWeight: 600,
                  textDecoration: "underline",
                }}
              >
                Settings → Integrations → Email (SMTP)
              </Link>
              , then come back here. Dashboard notifications work either way.
            </div>
          </div>
        ) : null}

        <div
          style={{
            marginTop: "16px",
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: "12px",
            padding: "4px 16px",
          }}
        >
          {/* Email alert */}
          <div
            className="biz-toggle-row"
            style={emailAlertsLocked ? { opacity: 0.55 } : undefined}
          >
            <div>
              <div
                style={{
                  fontSize: "13px",
                  fontWeight: 600,
                  color: "var(--text-primary)",
                }}
              >
                Email my team
              </div>
              <div
                style={{
                  fontSize: "13.5px",
                  color: "var(--text-muted)",
                  marginTop: "2px",
                }}
              >
                {emailAlertsLocked
                  ? "Unavailable until SMTP is configured for this business."
                  : "Send an instant email alert to the people below whenever a new ticket is created."}
              </div>
            </div>
            <label className="rc-toggle">
              <input
                type="checkbox"
                checked={value.emailAlertsEnabled && !emailAlertsLocked}
                disabled={emailAlertsLocked}
                onChange={(event) =>
                  onChange({
                    ...value,
                    emailAlertsEnabled: event.target.checked,
                  })
                }
              />
              <span className="rc-toggle-slider" />
            </label>
          </div>
          {/* Dashboard notification */}
          <div className="biz-toggle-row" style={{ borderBottom: "none" }}>
            <div>
              <div
                style={{
                  fontSize: "13px",
                  fontWeight: 600,
                  color: "var(--text-primary)",
                }}
              >
                Show a dashboard notification
              </div>
              <div
                style={{
                  fontSize: "13.5px",
                  color: "var(--text-muted)",
                  marginTop: "2px",
                }}
              >
                Pop a notification in the bell menu and badge it, so it&rsquo;s
                visible the second you log in.
              </div>
            </div>
            <label className="rc-toggle">
              <input
                type="checkbox"
                checked={value.dashboardAlertsEnabled}
                onChange={(event) =>
                  onChange({
                    ...value,
                    dashboardAlertsEnabled: event.target.checked,
                  })
                }
              />
              <span className="rc-toggle-slider" />
            </label>
          </div>
        </div>
      </div>

      {/* CARD 3: Alert Recipients */}
      <div className="biz-card">
        <div className="biz-card-heading">
          <div className="biz-card-num">3</div>
          <div>
            <div className="biz-card-title">Alert Recipients</div>
            <div className="biz-card-sub">
              {emailAlertsLocked
                ? "Available once SMTP is configured. Team alerts are sent from your own mail server."
                : "The email addresses that receive the instant alert when a ticket is raised. Add everyone who should be notified."}
            </div>
          </div>
        </div>
        <div style={{ marginTop: "16px" }}>
          <label className="form-label">
            Email Addresses{" "}
            {emailAlertsLocked ? null : (
              <span style={{ color: "var(--danger)" }}>*</span>
            )}
          </label>
          <TagInput
            values={value.alertRecipients}
            onChange={(alertRecipients) =>
              onChange({ ...value, alertRecipients })
            }
            placeholder="e.g. support@yourcompany.com"
            ariaLabel="Add an alert recipient email"
            type="email"
            disabled={emailAlertsLocked}
            validate={(email) =>
              isValidEmail(email) ? null : "Enter a valid email address."
            }
          />
          {showRecipientsHint ? (
            <p
              className="mt-2 text-xs"
              style={{ color: "var(--danger)", lineHeight: 1.5 }}
            >
              Email alerts are on but there is nobody to send them to. Add at
              least one address, or turn &ldquo;Email my team&rdquo; off.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

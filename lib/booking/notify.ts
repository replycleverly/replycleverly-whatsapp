import "server-only";

import { sql } from "drizzle-orm";

import { getDb, isDbConfigured } from "@/lib/db";
import { alerts } from "@/lib/db/schema";
import { recordEmailDelivery, type EmailKind } from "@/lib/email/deliveries";
import { sendTeamEmail } from "@/lib/email/send";

/**
 * When a customer books, moves or cancels in chat:
 *   - the BUSINESS is told by a dashboard alert (Alerts page + bell);
 *   - the CUSTOMER gets a confirmation email at the address they gave (the
 *     booking's patient email, else their contact's), sent through the
 *     business's OWN SMTP so it comes from the business's domain.
 * No SMTP configured, or no customer email → the email is not sent, and the
 * delivery log says why (the Bookings page shows it).
 *
 * The chat and Booking API paths raise both. A booking a teammate makes,
 * moves or cancels in the dashboard sends the customer email only
 * (`alert: false`): the teammate already knows, but the customer still needs
 * to be told.
 *
 * Runs AFTER the response (next/server `after`) and never throws: the booking
 * is already committed, and a notification failure must never reach the
 * customer as a failed booking. Each half fails on its own — an alert that
 * could not be written does not stop the email, and vice versa.
 */

export type BookingEvent = "confirmed" | "rescheduled" | "cancelled";

type AppointmentDetails = {
  teamName: string;
  /** Where the customer's confirmation goes: the booking's email, else the contact's. */
  customerEmail: string | null;
  resourceName: string;
  specialty: string | null;
  timezone: string;
  startsAt: Date;
  patientName: string | null;
  patientPhone: string | null;
  patientEmail: string | null;
  conversationId: string | null;
  contactId: string | null;
};

const EMAIL_KIND: Record<BookingEvent, EmailKind> = {
  confirmed: "booking_confirmed",
  rescheduled: "booking_rescheduled",
  cancelled: "booking_cancelled",
};

const ALERT_TYPE = {
  confirmed: "BOOKING_CONFIRMED",
  rescheduled: "BOOKING_RESCHEDULED",
  cancelled: "BOOKING_CANCELLED",
} as const;

async function loadAppointment(
  teamId: string,
  appointmentId: string,
): Promise<AppointmentDetails | null> {
  const db = getDb();
  // Raw column references: the query aliases every table, and a Drizzle column
  // renders as "appointments"."…", which Postgres rejects against an alias.
  const rows = (await db.execute(sql`
    select lower(a.slot) as starts_at, a.patient_name, a.patient_phone, a.patient_email,
           a.conversation_id, a.contact_id,
           r.display_name as resource_name, r.specialty, c.timezone,
           t.name as team_name,
           coalesce(nullif(trim(a.patient_email), ''),
                    (select nullif(trim(ct.email), '') from contacts ct where ct.id = a.contact_id)) as customer_email
    from appointments a
    join appointment_calendars c on c.id = a.calendar_id
    join appointment_resources r on r.id = c.resource_id
    join teams t on t.id = a.team_id
    where a.id = ${appointmentId} and a.team_id = ${teamId}
    limit 1
  `)) as unknown as Array<Record<string, unknown>>;

  const row = rows[0];
  if (!row) return null;
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  return {
    teamName: text(row.team_name) ?? "your business",
    customerEmail: text(row.customer_email),
    resourceName: text(row.resource_name) ?? "your team",
    specialty: text(row.specialty),
    timezone: text(row.timezone) ?? "UTC",
    startsAt: new Date(String(row.starts_at)),
    patientName: text(row.patient_name),
    patientPhone: text(row.patient_phone),
    patientEmail: text(row.patient_email),
    conversationId: text(row.conversation_id),
    contactId: text(row.contact_id),
  };
}

/** "Thu 24 Sep, 10:00 AM" on the calendar's own clock — what the customer was shown. */
function formatSlot(date: Date, timeZone: string): string {
  const safeZone = (() => {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone });
      return timeZone;
    } catch {
      return "UTC";
    }
  })();
  // Assembled from parts: en-GB writes September as "Sept", en-US puts the
  // month first. The chat shows "Sun 27 Sep, 1:00 PM" and so must this.
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: safeZone, ...options }).format(
      date,
    );
  const time = part({ hour: "numeric", minute: "2-digit" });
  return `${part({ weekday: "short" })} ${part({ day: "numeric" })} ${part({ month: "short" })}, ${time}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function describe(
  event: BookingEvent,
  details: AppointmentDetails,
  previous: AppointmentDetails | null,
) {
  const customer = details.patientName ?? "A customer";
  const withWhom = details.specialty
    ? `${details.resourceName} (${details.specialty})`
    : details.resourceName;
  const when = formatSlot(details.startsAt, details.timezone);
  const from = previous
    ? formatSlot(previous.startsAt, previous.timezone)
    : null;

  switch (event) {
    case "confirmed":
      return {
        title: `New booking: ${customer}, ${when}`,
        headline: `${customer} booked ${when} with ${withWhom}.`,
      };
    case "rescheduled":
      return {
        title: `Booking moved: ${customer}, ${from ? `${from} → ` : ""}${when}`,
        headline: `${customer} moved their booking with ${withWhom}${from ? ` from ${from}` : ""} to ${when}.`,
      };
    case "cancelled":
      return {
        title: `Booking cancelled: ${customer}, ${when}`,
        headline: `${customer} cancelled their booking on ${when} with ${withWhom}.`,
      };
  }
}

function contactLines(details: AppointmentDetails): string[] {
  return [
    details.patientName ? `Name: ${details.patientName}` : null,
    details.patientPhone ? `Phone: ${details.patientPhone}` : null,
    details.patientEmail ? `Email: ${details.patientEmail}` : null,
  ].filter((line): line is string => line !== null);
}

/**
 * The email the CUSTOMER receives, written to them and signed by the business
 * (it is sent from the business's own address). Says only what the chat
 * already told them — the time, who with, and the business.
 */
function buildCustomerEmail(
  event: BookingEvent,
  details: AppointmentDetails,
  previous: AppointmentDetails | null,
) {
  const business = details.teamName;
  const withWhom = details.specialty
    ? `${details.resourceName} (${details.specialty})`
    : details.resourceName;
  const when = formatSlot(details.startsAt, details.timezone);
  const from = previous
    ? formatSlot(previous.startsAt, previous.timezone)
    : null;
  const greeting = details.patientName ? `Hi ${details.patientName},` : "Hi,";

  const content = {
    confirmed: {
      subject: `Your booking with ${business} is confirmed: ${when}`,
      lead: "Your booking is confirmed.",
      closing:
        "See you then! If you need to change or cancel it, just message us in the chat on our website.",
    },
    rescheduled: {
      subject: `Your booking with ${business} has moved to ${when}`,
      lead: from
        ? `Your booking has been moved from ${from}.`
        : "Your booking has been moved.",
      closing:
        "See you then! If you need to change it again, just message us in the chat on our website.",
    },
    cancelled: {
      subject: `Your booking with ${business} on ${when} is cancelled`,
      lead: "Your booking has been cancelled.",
      closing:
        "If you'd like to book another time, just message us in the chat on our website.",
    },
  }[event];

  const facts: Array<[string, string]> = [
    ["When", when],
    ["With", withWhom],
    ...(details.patientName
      ? ([["Name", details.patientName]] as Array<[string, string]>)
      : []),
    ...(details.patientPhone
      ? ([["Phone", details.patientPhone]] as Array<[string, string]>)
      : []),
  ];

  const text = [
    greeting,
    "",
    content.lead,
    "",
    ...facts.map(([label, value]) => `${label}: ${value}`),
    "",
    content.closing,
    "",
    business,
  ].join("\n");

  const struck = event === "cancelled" ? "text-decoration:line-through;" : "";
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a;line-height:1.5">
<p style="margin:0 0 12px">${escapeHtml(greeting)}</p>
<p style="font-size:16px;margin:0 0 16px">${escapeHtml(content.lead)}</p>
<table style="border-collapse:collapse;margin:0 0 16px">${facts
    .map(
      ([label, value]) =>
        `<tr><td style="padding:2px 16px 2px 0;color:#64748b">${escapeHtml(label)}</td><td style="padding:2px 0;${label === "When" ? struck : ""}">${escapeHtml(value)}</td></tr>`,
    )
    .join("")}</table>
<p style="margin:0 0 16px;color:#475569">${escapeHtml(content.closing)}</p>
<p style="margin:0">${escapeHtml(business)}</p>
</body></html>`;

  return { subject: content.subject, text, html };
}

/** The dashboard alert half. Logs and swallows its own failure. */
async function raiseAlert(
  input: {
    teamId: string;
    appointmentId: string;
    event: BookingEvent;
    previousAppointmentId?: string | null;
  },
  details: AppointmentDetails,
  previous: AppointmentDetails | null,
): Promise<void> {
  const { title, headline } = describe(input.event, details, previous);
  const lines = contactLines(details);

  try {
    await getDb()
      .insert(alerts)
      .values({
        teamId: input.teamId,
        type: ALERT_TYPE[input.event],
        severity: input.event === "cancelled" ? "WARNING" : "INFO",
        title,
        body: [headline, ...lines].join("\n"),
        conversationId: details.conversationId,
        contactId: details.contactId,
        metadata: {
          from: "booking",
          appointmentId: input.appointmentId,
          ...(input.previousAppointmentId
            ? { previousAppointmentId: input.previousAppointmentId }
            : {}),
        },
      });
  } catch (error) {
    console.error("[booking-notify] alert insert failed", { ...input, error });
  }
}

/**
 * Raise the alert and send the email for one booking event.
 *
 * @param appointmentId the booking as it stands now (for a move: the NEW row)
 * @param previousAppointmentId for a move: the row that was moved away from
 * @param alert false to skip the dashboard alert and send only the email
 */
export async function notifyBookingEvent(input: {
  teamId: string;
  appointmentId: string;
  event: BookingEvent;
  previousAppointmentId?: string | null;
  alert?: boolean;
}): Promise<void> {
  if (!isDbConfigured()) return;

  let details: AppointmentDetails | null;
  let previous: AppointmentDetails | null = null;
  try {
    details = await loadAppointment(input.teamId, input.appointmentId);
    if (input.previousAppointmentId) {
      previous = await loadAppointment(
        input.teamId,
        input.previousAppointmentId,
      );
    }
  } catch (error) {
    console.error("[booking-notify] load failed", { ...input, error });
    return;
  }
  if (!details) {
    console.warn("[booking-notify] appointment not found", input);
    return;
  }

  if (input.alert !== false) {
    await raiseAlert(input, details, previous);
  }

  const email = buildCustomerEmail(input.event, details, previous);
  const context = {
    kind: EMAIL_KIND[input.event],
    conversationId: details.conversationId,
    appointmentId: input.appointmentId,
  };
  if (!details.customerEmail) {
    // Never reaches sendTeamEmail, so record the miss here or it is invisible.
    await recordEmailDelivery({
      teamId: input.teamId,
      status: "not_sent",
      subject: email.subject,
      error: "The customer did not give an email address.",
      context,
    });
    return;
  }
  await sendTeamEmail(
    input.teamId,
    { to: details.customerEmail, ...email },
    context,
  );
}

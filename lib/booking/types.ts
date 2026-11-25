import type {
  AppointmentBookedBy,
  AppointmentOrigin,
  AppointmentStatus,
  CalendarProvider,
} from "@/lib/db/booking-schema";

export type {
  AppointmentBookedBy,
  AppointmentOrigin,
  AppointmentStatus,
  CalendarProvider,
};

/** A bookable entity (a doctor) together with its calendar, if it has one. */
export type BookableResource = {
  id: string;
  displayName: string;
  specialty: string | null;
  description: string | null;
  /** Temporary switch: false = not taking new bookings right now. */
  isActive: boolean;
  /** Soft-deleted rows never reach the UI; the flag is carried for clarity. */
  isDeleted: boolean;
  deletedAt: string | null;
  createdAt: string;
  calendar: ResourceCalendar | null;
  /**
   * Appointments still ahead of this person (hold or confirmed, not yet
   * finished). Deleting a resource cascades to its calendar and then to every
   * appointment on it, so this is the number of promises a delete would
   * destroy — shown in the confirmation and enforced server-side.
   */
  upcomingAppointments: number;
};

export type ResourceCalendar = {
  id: string;
  timezone: string;
  provider: CalendarProvider;
  externalRef: string | null;
  slotMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  isActive: boolean;
  /** Recurring weekly windows, ordered by weekday then start time. */
  rules: AvailabilityRule[];
  /**
   * One-off blocks subtracted from those windows — leave, holidays, a closed
   * afternoon. Only periods that have not fully passed are loaded; old ones
   * stay in the table as a record but would only clutter the editor.
   */
  exceptions: AvailabilityException[];
};

/** A specific span this person is unavailable, whatever the weekly rules say. */
export type AvailabilityException = {
  id: string;
  /** ISO instants — a real span of time, unlike a wall-clock weekly rule. */
  startsAt: string;
  endsAt: string;
  reason: string | null;
  /**
   * Bookings already sitting inside this block. Blocking time does NOT cancel
   * them — it only stops new ones — so the UI has to say how many are affected.
   */
  conflictingAppointments: number;
};

export type AvailabilityRule = {
  id: string;
  weekday: number;
  /** "09:00" — local wall clock in the calendar's timezone. */
  startTime: string;
  endTime: string;
  isActive: boolean;
};

/** One appointment as the dashboard renders it. All instants are ISO strings. */
export type AppointmentRecord = {
  id: string;
  calendarId: string;
  resourceId: string;
  resourceName: string;
  resourceSpecialty: string | null;
  timezone: string;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus;
  bookedBy: AppointmentBookedBy;
  origin: AppointmentOrigin;
  holdExpiresAt: string | null;
  patientName: string | null;
  patientEmail: string | null;
  patientPhone: string | null;
  notes: string | null;
  contactId: string | null;
  conversationId: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  /**
   * The owner-notification email for the latest chat event on this booking
   * (booked / moved / cancelled) — whether it went out through the business's
   * SMTP. null when no email was due (e.g. booked by a teammate).
   */
  emailNotice?: BookingEmailNotice | null;
};

export type BookingEmailNotice = {
  kind: "booking_confirmed" | "booking_rescheduled" | "booking_cancelled";
  status: "sent" | "failed" | "not_sent";
  recipient: string | null;
  error: string | null;
  at: string;
};

/** A free slot offered to a customer or to the manual-booking dialog. */
export type AvailableSlot = {
  calendarId: string;
  resourceId: string;
  /** ISO instant — the authoritative identity of the slot. */
  startsAt: string;
  endsAt: string;
};

/**
 * Why a booking is refused. `reason` is customer-language prose that the UI
 * shows and the server action returns verbatim, so a direct call to the action
 * gets exactly the same answer as the disabled button's tooltip. `code` is for
 * logs and for deciding which remedy link to render — never shown as-is.
 */
export type BookingBlockCode =
  | "plan_not_included"
  | "platform_disabled"
  | "team_disabled"
  | "no_resource"
  | "resource_inactive"
  | "no_calendar"
  | "calendar_inactive"
  | "outside_availability"
  | "too_soon"
  | "too_far"
  | "slot_taken"
  | "unavailable";

export type BookingEligibility =
  | { allowed: true }
  | { allowed: false; reason: string; code: BookingBlockCode };

export type BookingViewKey = "today" | "upcoming" | "attention" | "all";

export type BookingPageData = {
  teamId: string;
  teamName: string;
  view: BookingViewKey;
  /** The requested page of the view — never the whole view. */
  appointments: AppointmentRecord[];
  pagination: {
    /** 1-based; clamped server-side to the last page. */
    page: number;
    pageSize: number;
    /** Rows in the whole view. */
    total: number;
  };
  resources: BookableResource[];
  canManage: boolean;
  /** Whether this business may take NEW bookings right now, and why not. */
  gate: BookingEligibility;
  /**
   * This business's own switch (`teams.is_booking_enabled`), surfaced so the
   * Booking page can toggle it in place. Distinct from `gate.allowed`, which is
   * the COMBINED verdict — the platform switch can be off while this is on, and
   * the two need different copy.
   */
  isBookingEnabled: boolean;
  /** The platform switch. False means this business's own toggle cannot help. */
  platformEnabled: boolean;
  /** Whether the plan includes booking, and the lowest plan that does. */
  plan: BookingPlanAccess;
  /** Count for the Needs Attention badge. */
  attentionCount: number;
};

export type BookingPageError = {
  message: string;
  denied?: boolean;
};

export type AppointmentsSettingsData = {
  teamId: string;
  teamName: string;
  resources: BookableResource[];
  canManage: boolean;
  isBookingEnabled: boolean;
  /** False when the platform switch is off — the business switch cannot help. */
  platformEnabled: boolean;
  /** Whether the plan includes booking, and the lowest plan that does. */
  plan: BookingPlanAccess;
};

/** Plan entitlement for booking (features.smartBooking), for upgrade copy. */
export type BookingPlanAccess = {
  included: boolean;
  /** Title-cased lowest plan that includes booking, e.g. "Growth". */
  minPlanLabel: string;
};

export type BookingMutationResult = {
  error?: string;
  success?: string;
  appointment?: AppointmentRecord;
  resource?: BookableResource;
};

export type ResourceInput = {
  displayName: string;
  specialty?: string | null;
  description?: string | null;
  isActive?: boolean;
};

export type CalendarInput = {
  timezone: string;
  slotMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  isActive?: boolean;
};

export type AvailabilityRuleInput = {
  weekday: number;
  startTime: string;
  endTime: string;
};

export type ExceptionInput = {
  /** "2026-10-03" — a local date in the calendar's timezone, inclusive. */
  startDate: string;
  /** "2026-10-07" — inclusive, so a single day is start === end. */
  endDate: string;
  reason?: string | null;
};

/** The editable customer side of an existing booking. */
export type AppointmentDetailsInput = {
  patientName: string;
  patientEmail?: string | null;
  patientPhone?: string | null;
  notes?: string | null;
};

export type ManualBookingInput = {
  resourceId: string;
  /** ISO instant taken from an offered slot, never composed by hand. */
  startsAt: string;
  patientName: string;
  patientEmail?: string | null;
  patientPhone?: string | null;
  notes?: string | null;
};

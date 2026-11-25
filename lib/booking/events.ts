import "server-only";

import type { DbTransaction } from "@/lib/db";
import {
  appointmentEvents,
  type AppointmentEventType,
} from "@/lib/db/booking-schema";

/**
 * Who performed a booking action, as the Booking reports attribute it.
 *
 *   ai    — the AI assistant, on a customer's say-so in chat
 *   agent — a teammate in the dashboard; `userId` is their user_profile.id
 *   api   — an external system through the public API; `apiKeyId` is its key
 */
export type BookingActor =
  | { type: "ai" }
  | { type: "agent"; userId: string }
  | { type: "api"; apiKeyId?: string | null };

export const AI_ACTOR: BookingActor = { type: "ai" };

/**
 * Append one row to `appointment_events`, inside the caller's transaction so
 * the report can never count an action that rolled back.
 *
 * The insert runs in its own SAVEPOINT and any failure is logged and
 * swallowed: a report row is never worth failing a customer's booking (and a
 * build that ships before the table exists must keep booking).
 */
export async function recordAppointmentEvent(
  tx: DbTransaction,
  input: {
    teamId: string;
    appointmentId: string;
    calendarId: string;
    eventType: AppointmentEventType;
    actor: BookingActor;
    previousAppointmentId?: string | null;
    occurredAt?: Date;
  },
): Promise<void> {
  const { actor } = input;
  try {
    await tx.transaction(async (savepoint) => {
      await savepoint.insert(appointmentEvents).values({
        teamId: input.teamId,
        appointmentId: input.appointmentId,
        calendarId: input.calendarId,
        eventType: input.eventType,
        actorType: actor.type,
        actorUserId: actor.type === "agent" ? actor.userId : null,
        apiKeyId: actor.type === "api" ? (actor.apiKeyId ?? null) : null,
        previousAppointmentId: input.previousAppointmentId ?? null,
        ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}),
      });
    });
  } catch (error) {
    console.error("[booking] appointment event insert failed", {
      teamId: input.teamId,
      appointmentId: input.appointmentId,
      eventType: input.eventType,
      error,
    });
  }
}

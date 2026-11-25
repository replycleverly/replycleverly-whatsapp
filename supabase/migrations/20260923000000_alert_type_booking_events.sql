-- Adds the booking events to alert_type_enum.
--
-- A booking made, moved or cancelled by a customer in chat now raises a
-- dashboard alert (and an email to the business owner), written by
-- lib/booking/notify.ts from the chat booking endpoints:
--   BOOKING_CONFIRMED   — a customer confirmed a new booking
--   BOOKING_RESCHEDULED — a customer moved a booking to another time
--   BOOKING_CANCELLED   — a customer cancelled a booking
--
-- DEPLOY ORDERING: this lands BEFORE the dashboard build that writes these
-- values. Writing a value the type does not yet have is a 22P02 at runtime —
-- the notifier swallows it (the booking itself is never affected), but the
-- alert is lost. Old builds are unaffected: they never write the new values,
-- and the Alerts page renders an unknown type under the Bell icon.
--
-- Idempotent via IF NOT EXISTS. ALTER TYPE ... ADD VALUE is permitted inside
-- a transaction on PG 12+ (the CLI wraps every migration in one) as long as
-- the new value is not USED in the same transaction — this file only adds it.

alter type public.alert_type_enum add value if not exists 'BOOKING_CONFIRMED';
alter type public.alert_type_enum add value if not exists 'BOOKING_RESCHEDULED';
alter type public.alert_type_enum add value if not exists 'BOOKING_CANCELLED';

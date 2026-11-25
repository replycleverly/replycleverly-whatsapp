# rc-booking-holds

Releases expired appointment holds. Cloudflare Cron Trigger every 15 minutes →
`POST /api/cron/booking-holds` on the dashboard, looped until a batch comes back
short.

## What a hold is

When the AI offers a time and a visitor picks it, the slot is written
`appointments.status = 'hold'` with a short expiry, so a second visitor cannot
take it while the first is still deciding. Confirming promotes it; abandoning
leaves it.

Abandonment is common — the tab closes, the phone rings, nobody answers "shall I
confirm?" — and it is the *absence* of a request, so no ordinary code path ever
comes back to clean up.

## This is a backstop, not the mechanism

**Booking works correctly whether or not this worker ever runs.** That is
deliberate, and worth understanding before anyone shortens the schedule or
treats a failed run as an incident:

- **Reads ignore a lapsed hold.** `computeAvailableSlots` excludes `hold` rows
  past their expiry, so an abandoned hold stops removing a slot from what the AI
  offers the moment it lapses — no write required.
- **Writes clear it.** `holdSlot` and `createManualBooking` cancel expired holds
  on that calendar in the *same transaction* as the insert.

The second one exists because the `appointments_no_overlap` exclusion constraint
cannot skip expired rows itself: an index predicate must be `IMMUTABLE`, and
`now()` is not. Postgres refuses the time-aware version outright:

```
exclude ... where (status = 'confirmed'
                   or (status = 'hold' and hold_expires_at > now()))
ERROR: functions in index predicate must be marked IMMUTABLE
```

So the staleness has to be *written* away — and it is written away on the paths
that care, rather than only here.

What is left for this worker: calendars nobody is booking against, whose lapsed
holds sit as rows until something touches them and show as phantom holds in the
dashboard and in reporting. Cosmetic tidying.

The original design had this worker as the only release mechanism. It was
changed precisely because a scheduler is configuration that can silently not
exist, and the failure mode — every abandoned chat parking a slot forever, with
nothing explaining why — was far too severe to hang on a cron being set up
correctly.

## Behaviour

- Batches of 500, looping until a run releases fewer than it asked for.
- 60s wall-clock budget; leftovers roll to the next firing.
- Cancels rather than deletes, keeping the record that somebody nearly booked.
  `cancelled` is excluded from the exclusion constraint, so the slot is
  immediately bookable again.
- At-least-once firing is harmless: the `UPDATE` matches only rows that are
  still `hold` and already past expiry, so a duplicate run matches nothing.
- A non-2xx or `ok: false` throws, marking the invocation failed in
  observability. Nothing is lost — the holds stay expired-but-unreleased, the
  booking paths keep ignoring them, and the next firing retries.

## Config

| | |
|---|---|
| `APP_URL` | non-secret var, per env block in `wrangler.jsonc` |
| `CRON_SECRET` | secret, pushed by the deploy workflow; must match the dashboard's |

No database credential and no API key: this worker calls one endpoint, which
owns the Postgres connection and does all the work.

## Deploy

```bash
npm run deploy:staging      # or: Actions → Deploy booking holds → staging
npm run deploy:production
```

Production also deploys on any push to `master` touching this directory.

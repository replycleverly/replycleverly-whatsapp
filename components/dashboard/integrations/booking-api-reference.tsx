import Link from "next/link";
import { CalendarClock } from "lucide-react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/**
 * How to use the public booking API (`app/api/v1/bookings/*`). Static
 * reference only — keep it in step with those route handlers and with the
 * status map in `app/api/v1/bookings/_shared.ts`.
 */

type Field = { name: string; required?: boolean; description: string };

type Endpoint = {
  id: string;
  method: "GET" | "POST";
  path: string;
  summary: string;
  description: string;
  fields?: { label: string; items: Field[] };
  example: (base: string) => string;
  returns: string;
};

const ENDPOINTS: Endpoint[] = [
  {
    id: "availability",
    method: "GET",
    path: "/api/v1/bookings/availability",
    summary: "List open times",
    description:
      "The times each bookable resource can take right now. Your booking rules (notice period, how far ahead, working hours) are already applied, so any time returned here can be booked.",
    fields: {
      label: "Query parameters",
      items: [
        { name: "resourceId", description: "Only this resource (uuid). Leave out for every resource." },
        { name: "specialty", description: "Only resources in this category." },
        { name: "days", description: "How many days ahead to look. Default 14, maximum 60." },
        { name: "limit", description: "Times per resource. Default 10, maximum 50." },
      ],
    },
    example: (base) =>
      `curl "${base}/api/v1/bookings/availability?days=7" \\
  -H "Authorization: Bearer $RC_API_KEY"`,
    returns: `{ "ok": true, "resources": [ { "resourceId", "name", "specialty", "timezone", "slots": [ { "startsAt", "endsAt" } ] } ] }`,
  },
  {
    id: "book",
    method: "POST",
    path: "/api/v1/bookings",
    summary: "Book an appointment",
    description:
      "Books a time returned by availability. The booking is confirmed straight away and the usual booking emails and alerts go out.",
    fields: {
      label: "JSON body",
      items: [
        { name: "resourceId", required: true, description: "The resource to book (uuid, from availability)." },
        { name: "startsAt", required: true, description: "A startsAt value exactly as availability returned it." },
        { name: "patientName", required: true, description: "The customer's name." },
        { name: "patientPhone", description: "Phone number. A phone or an email is required." },
        { name: "patientEmail", description: "Email address. A phone or an email is required." },
        { name: "notes", description: "Anything the business should know (up to 2000 characters)." },
      ],
    },
    example: (base) =>
      `curl -X POST "${base}/api/v1/bookings" \\
  -H "Authorization: Bearer $RC_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "resourceId": "<resourceId>",
    "startsAt": "2026-10-01T09:00:00.000Z",
    "patientName": "Sara Ali",
    "patientPhone": "+97455512345"
  }'`,
    returns: `201 { "ok": true, "booking": { "id", "status": "confirmed", "resourceId", "resourceName", "startsAt", "endsAt", "timezone" } }`,
  },
  {
    id: "lookup",
    method: "GET",
    path: "/api/v1/bookings",
    summary: "Find a customer's bookings",
    description:
      "The customer's upcoming confirmed bookings, matched by the phone or email they booked with. Use it to find the id to cancel or move.",
    fields: {
      label: "Query parameters (one is required)",
      items: [
        { name: "phone", description: "The phone number the booking was made with." },
        { name: "email", description: "The email address the booking was made with." },
      ],
    },
    example: (base) =>
      `curl "${base}/api/v1/bookings?email=sara@example.com" \\
  -H "Authorization: Bearer $RC_API_KEY"`,
    returns: `{ "ok": true, "bookings": [ { "id", "status", "resourceId", "resourceName", "specialty", "startsAt", "endsAt", "timezone", "patientName" } ] }`,
  },
  {
    id: "cancel",
    method: "POST",
    path: "/api/v1/bookings/{id}/cancel",
    summary: "Cancel a booking",
    description:
      "Cancels a booking. This still works while booking is switched off, so a customer can always give a time back.",
    example: (base) =>
      `curl -X POST "${base}/api/v1/bookings/<bookingId>/cancel" \\
  -H "Authorization: Bearer $RC_API_KEY"`,
    returns: `{ "ok": true, "booking": { "id", "status": "cancelled" } }`,
  },
  {
    id: "reschedule",
    method: "POST",
    path: "/api/v1/bookings/{id}/reschedule",
    summary: "Move a booking",
    description:
      "Moves a booking to another time with the same resource. Get the new time from availability with that resourceId. The old booking is cancelled and a new one is created with a NEW id. If the move is refused, the original booking is left as it was.",
    fields: {
      label: "JSON body",
      items: [
        { name: "startsAt", required: true, description: "The new time, exactly as availability returned it." },
      ],
    },
    example: (base) =>
      `curl -X POST "${base}/api/v1/bookings/<bookingId>/reschedule" \\
  -H "Authorization: Bearer $RC_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "startsAt": "2026-10-02T11:30:00.000Z" }'`,
    returns: `{ "ok": true, "previousBookingId", "booking": { "id", "status": "confirmed", "resourceName", "startsAt", "endsAt", "timezone" } }`,
  },
];

const ERRORS: { status: string; codes: string; meaning: string }[] = [
  { status: "400", codes: "—", meaning: "A required field is missing or badly formatted. The error message names it." },
  { status: "401", codes: "—", meaning: "The API key is missing, wrong or revoked." },
  { status: "403", codes: "team_disabled", meaning: "This business has booking switched off." },
  { status: "404", codes: "not_found, no_resource, resource_inactive, no_calendar, calendar_inactive", meaning: "The booking or resource doesn't exist, isn't taking bookings, or has no schedule." },
  { status: "409", codes: "slot_taken", meaning: "Someone else just took that time. Fetch availability again." },
  { status: "422", codes: "outside_availability, too_soon, too_far", meaning: "The time isn't one that was offered, is inside the notice period, or is too far ahead." },
  { status: "503", codes: "platform_disabled, unavailable", meaning: "Booking is paused for maintenance, or temporarily unavailable. Try again later." },
];

function Code({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-border bg-muted/50 p-3 text-xs leading-relaxed">
      <code>{children}</code>
    </pre>
  );
}

export function BookingApiReference({
  baseUrl,
  teamName,
}: {
  baseUrl: string;
  teamName: string | null;
}) {
  return (
    <Card id="booking-api">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="h-4 w-4" /> Booking API
        </CardTitle>
        <CardDescription>
          Let your website, app or booking system check open times and book,
          cancel or move appointments. It follows the same rules as bookings
          made in chat.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <div className="space-y-2">
          <p className="font-medium">Before you start</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>
              In{" "}
              <Link
                href="/dashboard/settings/appointments"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Settings → Appointments
              </Link>
              , add at least one resource, give it a schedule, and turn on{" "}
              <span className="font-medium text-foreground">Take bookings</span>.
            </li>
            <li>
              Generate an API key above. A key belongs to one business
              {teamName ? (
                <>
                  {" "}
                  — keys made here book into{" "}
                  <span className="font-medium text-foreground">{teamName}</span>
                </>
              ) : null}
              . To take bookings for another business, switch to it and make a
              key there.
            </li>
            <li>
              Send the key with every request as{" "}
              <code>Authorization: Bearer &lt;key&gt;</code> (or an{" "}
              <code>x-api-key</code> header). Keep it on your server — anyone
              with the key can book and cancel.
            </li>
          </ol>
        </div>

        <div className="space-y-2">
          <p className="font-medium">How a booking flows</p>
          <p className="text-muted-foreground">
            Ask for <span className="font-medium text-foreground">availability</span>,
            let the customer pick a time, then <span className="font-medium text-foreground">book</span>{" "}
            it by sending that time back unchanged. Times are ISO 8601 in UTC;
            each resource&apos;s <code>timezone</code> is included so you can
            show them in local time. Cancel and move only work on bookings made
            in ReplyCleverly, not on events synced from a connected calendar.
          </p>
        </div>

        <Accordion type="multiple" className="rounded-lg border border-border px-3">
          {ENDPOINTS.map((endpoint) => (
            <AccordionItem key={endpoint.id} value={endpoint.id}>
              <AccordionTrigger className="gap-3">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono">
                    {endpoint.method}
                  </Badge>
                  <code className="break-all text-xs">{endpoint.path}</code>
                  <span className="text-muted-foreground">{endpoint.summary}</span>
                </span>
              </AccordionTrigger>
              <AccordionContent className="space-y-3">
                <p className="text-muted-foreground">{endpoint.description}</p>
                {endpoint.fields && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium">{endpoint.fields.label}</p>
                    <ul className="space-y-1">
                      {endpoint.fields.items.map((field) => (
                        <li key={field.name} className="text-muted-foreground">
                          <code className="text-foreground">{field.name}</code>
                          {field.required && (
                            <span className="ml-1 text-xs font-medium text-foreground">
                              (required)
                            </span>
                          )}{" "}
                          — {field.description}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="space-y-1">
                  <p className="text-xs font-medium">Example</p>
                  <Code>{endpoint.example(baseUrl)}</Code>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium">Returns</p>
                  <Code>{endpoint.returns}</Code>
                </div>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>

        <div className="space-y-2">
          <p className="font-medium">When a request is refused</p>
          <p className="text-muted-foreground">
            Refusals come back as{" "}
            <code>{`{ "ok": false, "error": "…", "code": "…" }`}</code>. The{" "}
            <code>error</code> is a sentence you can show your customer; branch
            on <code>code</code> or the HTTP status.
          </p>
          <div className="rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">Status</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead>Meaning</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ERRORS.map((row) => (
                  <TableRow key={row.status}>
                    <TableCell className="font-mono text-xs">{row.status}</TableCell>
                    <TableCell className="whitespace-normal font-mono text-xs">
                      {row.codes}
                    </TableCell>
                    <TableCell className="whitespace-normal text-muted-foreground">
                      {row.meaning}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

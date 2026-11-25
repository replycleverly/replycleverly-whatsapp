import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/**
 * What a developer needs to receive our webhooks: headers, body, every event's
 * payload, signature verification and delivery rules. Static reference only —
 * keep it in step with:
 *   - lib/integrations/webhook-send.ts and workers/rc-webhook-consumer/src/index.ts
 *     (headers, timeout, retries, redirects),
 *   - lib/integrations/dispatch.ts (the body envelope),
 *   - the dispatchWebhookEventByTeam call sites (each event's `data`):
 *     workers/rc-widget-websocket/utils/channel-ingest.ts and src/chat-room.ts,
 *     lib/tickets/actions.ts, lib/ai/escalation.ts, lib/reviews/webhook-events.ts,
 *     app/api/v1/reviews/route.ts.
 */

type Header = { name: string; value: string };

const HEADERS: Header[] = [
  { name: "Content-Type", value: "application/json" },
  {
    name: "X-RC-Signature",
    value:
      "Hex HMAC-SHA256 of the raw request body, keyed with your signing secret. No prefix. See “Verify the signature”.",
  },
  { name: "X-RC-Event", value: "The event name, e.g. lead.created." },
  {
    name: "X-RC-Event-Id",
    value:
      "Same as id in the body. Stays the same across every retry and replay — de-duplicate on it.",
  },
  {
    name: "X-RC-Attempt",
    value: "1 for the first try, then 2, 3… on each retry.",
  },
];

type Field = { name: string; description: string };

type EventDoc = {
  event: string;
  when: string;
  fields: Field[];
  example: string;
};

const EVENTS: EventDoc[] = [
  {
    event: "conversation.created",
    when: "A customer's first message starts a new conversation, on any channel (website chat, Instagram, WhatsApp…).",
    fields: [
      { name: "conversationId", description: "The conversation (uuid)." },
      { name: "contactId", description: "The customer's contact (uuid), or null until their details are on file." },
      { name: "channel", description: "Where it came from, e.g. web, instagram, facebook, whatsapp." },
    ],
    example: `{
  "conversationId": "0197b1a2-4c3e-7d21-9a55-3f1c2b8e6d10",
  "contactId": null,
  "channel": "web"
}`,
  },
  {
    event: "message.received",
    when: "A customer sends a message. Replies from the AI or your agents don't fire it.",
    fields: [
      { name: "conversationId", description: "The conversation (uuid)." },
      { name: "contactId", description: "The customer's contact (uuid), or null until their details are on file." },
      { name: "channel", description: "Where it came from, e.g. web, instagram, facebook, whatsapp." },
      { name: "content", description: "The message text. Can be empty when the customer sent only a file." },
    ],
    example: `{
  "conversationId": "0197b1a2-4c3e-7d21-9a55-3f1c2b8e6d10",
  "contactId": "0197b1a2-9e07-7a44-8c12-6d0b5f3a9e21",
  "channel": "instagram",
  "content": "Hi, is the blue one still in stock?"
}`,
  },
  {
    event: "lead.created",
    when: "A new contact is created — the customer shared their details, or was identified by your site.",
    fields: [
      { name: "contactId", description: "The new contact (uuid)." },
      { name: "conversationId", description: "The conversation it came from (uuid)." },
      { name: "channel", description: "Where it came from, e.g. web, instagram, whatsapp." },
      { name: "name", description: "Name, or null." },
      { name: "email", description: "Email, or null." },
      { name: "phone", description: "Phone number, or null." },
    ],
    example: `{
  "contactId": "0197b1a2-9e07-7a44-8c12-6d0b5f3a9e21",
  "conversationId": "0197b1a2-4c3e-7d21-9a55-3f1c2b8e6d10",
  "channel": "web",
  "name": "Layla Hassan",
  "email": "layla@example.com",
  "phone": null
}`,
  },
  {
    event: "ticket.created",
    when: "A ticket is opened — by an agent, or by the AI when it hands a chat over.",
    fields: [
      { name: "ticketId", description: "The ticket (uuid)." },
      { name: "reference", description: "The human-friendly reference shown in the dashboard." },
      { name: "subject", description: "The ticket subject." },
      { name: "status", description: "Always OPEN when created." },
      { name: "priority", description: "e.g. LOW, MEDIUM, HIGH." },
      { name: "source", description: "How it was opened, e.g. manual or ai_escalation." },
      { name: "contactId", description: "The customer's contact (uuid), or null." },
      { name: "conversationId", description: "The linked conversation (uuid), or null." },
    ],
    example: `{
  "ticketId": "0197b1a3-1b6a-7f08-b3c4-2e9d7a4c5f60",
  "reference": "TKT-1042",
  "subject": "Refund for order #8841",
  "status": "OPEN",
  "priority": "HIGH",
  "source": "ai_escalation",
  "contactId": "0197b1a2-9e07-7a44-8c12-6d0b5f3a9e21",
  "conversationId": "0197b1a2-4c3e-7d21-9a55-3f1c2b8e6d10"
}`,
  },
  {
    event: "ticket.updated",
    when: "A ticket changes. Only the fields that changed are included, next to ticketId.",
    fields: [
      { name: "ticketId", description: "The ticket (uuid). Always present." },
      { name: "status", description: "The new status, when it changed." },
      { name: "priority", description: "The new priority, when it changed." },
      { name: "assignedAgentId", description: "The new assignee (uuid) or null when unassigned, when it changed." },
      { name: "subject", description: "The new subject, when it changed." },
      { name: "closingReason", description: "Why it was closed, present when the ticket is closed with a reason." },
    ],
    example: `{
  "ticketId": "0197b1a3-1b6a-7f08-b3c4-2e9d7a4c5f60",
  "status": "CLOSED",
  "closingReason": "Refund issued"
}`,
  },
  {
    event: "review.received",
    when: "A new customer review arrives, from a connected source or the reviews API. Updates to an existing review don't fire it again.",
    fields: [
      { name: "reviewId", description: "The review (uuid)." },
      { name: "externalId", description: "The source's own id for the review, or null." },
      { name: "source", description: "Where it was posted." },
      { name: "rating", description: "Star rating, or null." },
      { name: "authorName", description: "The reviewer's name, or null." },
      { name: "title", description: "Review title, or null." },
      { name: "body", description: "Review text, or null." },
      { name: "reviewUrl", description: "Link to the review, or null." },
      { name: "reviewedAt", description: "When it was posted (ISO 8601), or null." },
    ],
    example: `{
  "reviewId": "0197b1a4-77c2-7e19-a0b8-5c1d9f2e3a74",
  "externalId": "ChdDSUhNMG9nS0VJQ0FnSUM",
  "source": "google",
  "rating": 4,
  "authorName": "Omar K.",
  "title": null,
  "body": "Friendly staff and quick service.",
  "reviewUrl": "https://maps.google.com/?cid=123456789",
  "reviewedAt": "2026-10-12T09:41:00.000Z"
}`,
  },
];

const ENVELOPE = `{
  "id": "0197b1a5-2d40-7c63-8e1f-9a3b6c0d4e52",
  "event": "message.received",
  "teamId": "0197a0f1-5b2c-7a90-bd34-1c8e6f2a7d03",
  "data": { …the event's payload, see below… },
  "sentAt": "2026-10-14T08:30:12.481Z"
}`;

const VERIFY_NODE = `import crypto from "node:crypto";
import express from "express";

const app = express();

// Verify against the RAW bytes — parse JSON only after the signature checks out.
app.post(
  "/webhooks/replycleverly",
  express.raw({ type: "application/json" }),
  (req, res) => {
    const expected = crypto
      .createHmac("sha256", process.env.RC_WEBHOOK_SECRET) // the full secret, whsec_… included
      .update(req.body)
      .digest("hex");
    const received = req.get("X-RC-Signature") ?? "";
    const valid =
      received.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
    if (!valid) return res.status(401).end();

    const webhook = JSON.parse(req.body.toString("utf8"));
    // 1. Already handled webhook.id? Then just reply 200.
    // 2. Otherwise switch on webhook.event and use webhook.data.
    res.status(200).end(); // answer fast; do slow work after replying
  },
);`;

const VERIFY_PYTHON = `import hashlib
import hmac
import os

from flask import Flask, abort, request

app = Flask(__name__)

@app.post("/webhooks/replycleverly")
def replycleverly_webhook():
    raw = request.get_data()  # the raw bytes, before any JSON parsing
    expected = hmac.new(
        os.environ["RC_WEBHOOK_SECRET"].encode(),  # the full secret, whsec_… included
        raw,
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, request.headers.get("X-RC-Signature", "")):
        abort(401)

    webhook = request.get_json()
    # 1. Already handled webhook["id"]? Then just reply 200.
    # 2. Otherwise branch on webhook["event"] and use webhook["data"].
    return "", 200`;

function Code({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-border bg-muted/50 p-3 text-xs leading-relaxed">
      <code>{children}</code>
    </pre>
  );
}

export function WebhookReference() {
  return (
    <div className="space-y-2 text-sm">
      <p className="font-medium">Developer reference</p>
      <Accordion
        type="multiple"
        className="rounded-lg border border-border px-3"
      >
        <AccordionItem value="request">
          <AccordionTrigger>Request, headers and body</AccordionTrigger>
          <AccordionContent className="space-y-3">
            <p className="text-muted-foreground">
              Every event is a <code>POST</code> to your URL with a JSON body.
              Reply with any <code>2xx</code> within 10 seconds to confirm it.
            </p>
            <div className="rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-40">Header</TableHead>
                    <TableHead>Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {HEADERS.map((header) => (
                    <TableRow key={header.name}>
                      <TableCell className="font-mono text-xs">
                        {header.name}
                      </TableCell>
                      <TableCell className="whitespace-normal text-muted-foreground">
                        {header.value}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-medium">Body (the same shape for every event)</p>
              <Code>{ENVELOPE}</Code>
            </div>
            <ul className="space-y-1 text-muted-foreground">
              <li>
                <code className="text-foreground">id</code> — unique per event.
                The key for de-duplication.
              </li>
              <li>
                <code className="text-foreground">event</code> — the event name.
              </li>
              <li>
                <code className="text-foreground">teamId</code> — the business
                the event belongs to.
              </li>
              <li>
                <code className="text-foreground">data</code> — the
                event-specific payload, listed under “Events and payloads”.
              </li>
              <li>
                <code className="text-foreground">sentAt</code> — when the
                event happened (ISO 8601, UTC). A retry or replay keeps the
                original value.
              </li>
            </ul>
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="verify">
          <AccordionTrigger>Verify the signature</AccordionTrigger>
          <AccordionContent className="space-y-3">
            <p className="text-muted-foreground">
              Anyone who knows your URL can post to it, so check every request.
              Compute an HMAC-SHA256 of the <em>raw</em> request body with your
              signing secret (the whole value, including the{" "}
              <code>whsec_</code> prefix) and compare its hex digest to{" "}
              <code>X-RC-Signature</code> with a constant-time comparison.
              Don&apos;t re-serialize the JSON first — one changed byte changes
              the signature. The secret is shown once when you add the webhook
              or rotate it.
            </p>
            <div className="space-y-1">
              <p className="text-xs font-medium">Node.js (Express)</p>
              <Code>{VERIFY_NODE}</Code>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-medium">Python (Flask)</p>
              <Code>{VERIFY_PYTHON}</Code>
            </div>
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="events">
          <AccordionTrigger>Events and payloads</AccordionTrigger>
          <AccordionContent className="space-y-3">
            <p className="text-muted-foreground">
              Each event&apos;s <code>data</code> is below. Fields marked “or
              null” are always present, just empty. The Test button sends a{" "}
              <code>test.ping</code> event with{" "}
              <code>{`{ "message": "Hello from ReplyCleverly" }`}</code> and a
              null <code>teamId</code>.
            </p>
            <Accordion type="multiple" className="rounded-lg border border-border px-3">
              {EVENTS.map((doc) => (
                <AccordionItem key={doc.event} value={doc.event}>
                  <AccordionTrigger className="gap-3">
                    <Badge variant="outline" className="font-mono">
                      {doc.event}
                    </Badge>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-3">
                    <p className="text-muted-foreground">{doc.when}</p>
                    <ul className="space-y-1">
                      {doc.fields.map((field) => (
                        <li key={field.name} className="text-muted-foreground">
                          <code className="text-foreground">{field.name}</code> —{" "}
                          {field.description}
                        </li>
                      ))}
                    </ul>
                    <div className="space-y-1">
                      <p className="text-xs font-medium">
                        Example <code>data</code>
                      </p>
                      <Code>{doc.example}</Code>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="delivery">
          <AccordionTrigger>Delivery, retries and requirements</AccordionTrigger>
          <AccordionContent className="space-y-3 text-muted-foreground">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <span className="font-medium text-foreground">Confirm with a 2xx.</span>{" "}
                Answer within 10 seconds. Anything else — an error status, a
                timeout, a redirect — counts as a failure. Redirects are not
                followed, so give us the final URL.
              </li>
              <li>
                <span className="font-medium text-foreground">Retries.</span>{" "}
                A failed delivery is retried up to 6 times, about 1, 2, 4, 8,
                16 and 32 minutes apart (roughly an hour in all). If it still
                fails it is listed under the webhook as failed, and you can{" "}
                <span className="font-medium text-foreground">Replay</span> it
                from the delivery log.
              </li>
              <li>
                <span className="font-medium text-foreground">At-least-once.</span>{" "}
                The same event can arrive more than once. Store the{" "}
                <code>id</code> of each event you handle and skip repeats.
              </li>
              <li>
                <span className="font-medium text-foreground">Order isn&apos;t guaranteed.</span>{" "}
                Retries can land after newer events; use <code>sentAt</code> if
                order matters to you.
              </li>
              <li>
                <span className="font-medium text-foreground">Replays keep their age.</span>{" "}
                A replayed delivery has its original <code>sentAt</code> and{" "}
                <code>id</code>, so de-duplicate on <code>id</code> rather than
                rejecting old timestamps, or replays will be refused.
              </li>
              <li>
                <span className="font-medium text-foreground">Your URL.</span>{" "}
                It must be <code>https://</code> on a public host. Private or
                internal addresses (localhost, 10.x, 192.168.x, *.internal…),
                addresses with a username or password, and ports below 1024
                other than 443 are refused. A query string is fine.
              </li>
              <li>
                <span className="font-medium text-foreground">Scope.</span>{" "}
                A webhook only receives events from the business it was created
                in, and only the events you ticked.
              </li>
            </ul>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}

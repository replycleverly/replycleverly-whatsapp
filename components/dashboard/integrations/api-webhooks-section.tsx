"use client";

import { useState, useTransition } from "react";
import { Check, Copy, KeyRound, RefreshCw, Webhook } from "lucide-react";

import {
  createApiKeyAction,
  createWebhookAction,
  deleteWebhookAction,
  replayWebhookDeliveryAction,
  revokeApiKeyAction,
  rotateWebhookSecretAction,
  testWebhookAction,
  toggleWebhookAction,
} from "@/lib/integrations/api-actions";
import type { ApiSettings } from "@/lib/integrations/api-config";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { UpgradeNotice, type PlanLock } from "./plan-lock";
import { ExternalApiConnections } from "./external-api-connections";
import { WebhookReference } from "./webhook-reference";

const EVENTS = [
  "conversation.created",
  "message.received",
  "lead.created",
  "ticket.created",
  "ticket.updated",
  "review.received",
];

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

type Notice = { kind: "success" | "error"; text: string } | null;

/** Pending confirmation for a disruptive action (delete/rotate/disable). */
type ConfirmState = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  action: () => void;
} | null;

/** Inline feedback rendered next to the form that produced it. */
function NoticeBanner({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <div
      role={notice.kind === "error" ? "alert" : "status"}
      className={
        notice.kind === "error"
          ? "rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300"
          : "rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300"
      }
    >
      {notice.text}
    </div>
  );
}

export function ApiWebhooksSection({
  settings,
  apiLock,
  webhooksLock,
}: {
  settings: ApiSettings;
  apiLock: PlanLock;
  webhooksLock: PlanLock;
}) {
  // One transition per card so a pending action only disables its own card's
  // buttons — clicking "Add webhook" must not disable "Add connection", etc.
  const [keyPending, startKeyTransition] = useTransition();
  const [hookPending, startHookTransition] = useTransition();
  // One notice per card so feedback shows up next to the form you used.
  const [keyNotice, setKeyNotice] = useState<Notice>(null);
  const [hookNotice, setHookNotice] = useState<Notice>(null);

  // API key creation
  const [keyName, setKeyName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Webhook creation / secret rotation. The secret is shown once in a dialog.
  const [hookUrl, setHookUrl] = useState("");
  const [hookEvents, setHookEvents] = useState<string[]>([]);
  const [secretDialog, setSecretDialog] = useState<{
    secret: string;
    context: "created" | "rotated";
  } | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);

  // Disruptive actions (delete / rotate / disable) confirm first.
  const [confirm, setConfirm] = useState<ConfirmState>(null);

  function run(
    fn: () => Promise<{ ok: boolean; error?: string }>,
    setNotice: (n: Notice) => void,
    start: (cb: () => void) => void,
    msg?: string,
  ) {
    setNotice(null);
    start(async () => {
      const res = await fn();
      setNotice(
        res.ok
          ? { kind: "success", text: msg ?? "Done." }
          : { kind: "error", text: res.error ?? "Something went wrong." },
      );
    });
  }

  function createKey() {
    setKeyNotice(null);
    setNewKey(null);
    startKeyTransition(async () => {
      const res = await createApiKeyAction(keyName);
      if (res.ok) {
        setNewKey(res.key);
        setKeyName("");
      } else {
        setKeyNotice({
          kind: "error",
          text: res.error ?? "Could not create the key.",
        });
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* API keys */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="h-4 w-4" /> API keys
          </CardTitle>
          <CardDescription>
            Use the ReplyCleverly API from your own systems. Authenticate with{" "}
            <code>Authorization: Bearer &lt;key&gt;</code>. Base endpoint:{" "}
            <code>/api/v1/me</code>. Appointments: <code>/api/v1/bookings</code>{" "}
            —{" "}
            <a
              href="#booking-api"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              see the Booking API guide
            </a>
            .
            {settings.teamName ? (
              <>
                {" "}
                Keys here act for{" "}
                <span className="font-medium text-foreground">
                  {settings.teamName}
                </span>{" "}
                only.
              </>
            ) : null}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* One active key per org — the form only shows when none is live.
              (The settings loader only returns non-revoked keys.) */}
          {settings.apiKeys.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              {settings.teamName
                ? `${settings.teamName} has an active API key.`
                : "This business has an active API key."}{" "}
              Revoke it below to generate a new one.
            </p>
          ) : apiLock.locked ? (
            <UpgradeNotice
              title="API access is not included in your plan"
              body="Use the ReplyCleverly API from your own systems. Upgrade to generate API keys."
              minPlanLabel={apiLock.minPlanLabel}
            />
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <input
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="Key name (e.g. Zapier)"
                className={`${inputCls} max-w-xs`}
              />
              <button
                onClick={createKey}
                disabled={keyPending}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                Generate key
              </button>
            </div>
          )}

          <NoticeBanner notice={keyNotice} />

          {newKey && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
              <p className="mb-1 text-xs font-semibold text-amber-800 dark:text-amber-200">
                Copy this key now — you won&apos;t be able to see it again.
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 break-all rounded border border-border bg-background px-2 py-1 text-xs">
                  {newKey}
                </code>
                <button
                  aria-label="Copy key"
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(newKey);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="flex items-center gap-1 rounded border border-amber-300 px-2 py-1 text-xs font-medium text-amber-800 dark:border-amber-500/40 dark:text-amber-200"
                >
                  {copied ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          )}

          {settings.apiKeys.length > 0 && (
            <div className="divide-y divide-border rounded-lg border border-border">
              {settings.apiKeys.map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <div>
                    <span className="font-medium">{k.name}</span>{" "}
                    <code className="text-xs text-muted-foreground">
                      {k.masked}
                    </code>
                  </div>
                  <button
                    aria-label="Revoke key"
                    type="button"
                    onClick={() =>
                      setConfirm({
                        title: "Revoke API key?",
                        description: `"${k.name}" will stop authenticating immediately. This cannot be undone.`,
                        confirmLabel: "Revoke key",
                        destructive: true,
                        action: () =>
                          run(
                            () => revokeApiKeyAction(k.id),
                            setKeyNotice,
                            startKeyTransition,
                            "Key revoked.",
                          ),
                      })
                    }
                    disabled={keyPending}
                    className="rounded border border-border px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10 disabled:opacity-50"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Webhooks */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Webhook className="h-4 w-4" /> Webhooks
          </CardTitle>
          <CardDescription>
            Get a real-time POST to your URL when events happen. Payloads are
            signed with HMAC-SHA256 in the <code>X-RC-Signature</code> header.
            Delivery is at-least-once, so de-duplicate on the <code>id</code> in
            the body. Failed deliveries are retried for about an hour, then
            listed under the webhook so you can replay them.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {webhooksLock.locked ? (
            <UpgradeNotice
              title="Webhooks are not included in your plan"
              body="Send real-time events to your own systems. Upgrade to add webhooks."
              minPlanLabel={webhooksLock.minPlanLabel}
            />
          ) : (
            <>
              <input
                value={hookUrl}
                onChange={(e) => setHookUrl(e.target.value)}
                placeholder="https://your-app.com/webhooks/replycleverly"
                className={inputCls}
              />
              <div className="flex flex-wrap gap-2">
                {EVENTS.map((ev) => {
                  const on = hookEvents.includes(ev);
                  return (
                    <button
                      key={ev}
                      onClick={() =>
                        setHookEvents((s) =>
                          on ? s.filter((x) => x !== ev) : [...s, ev],
                        )
                      }
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        on
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {ev}
                    </button>
                  );
                })}
              </div>
              <button
                onClick={() => {
                  setHookNotice(null);
                  startHookTransition(async () => {
                    const res = await createWebhookAction(hookUrl, hookEvents);
                    if (res.ok) {
                      setSecretCopied(false);
                      setSecretDialog({
                        secret: res.secret,
                        context: "created",
                      });
                      setHookUrl("");
                      setHookEvents([]);
                      setHookNotice({
                        kind: "success",
                        text: "Webhook added.",
                      });
                    } else {
                      setHookNotice({
                        kind: "error",
                        text: res.error ?? "Could not add the webhook.",
                      });
                    }
                  });
                }}
                disabled={hookPending}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                Add webhook
              </button>
            </>
          )}

          <NoticeBanner notice={hookNotice} />

          {settings.webhooks.length > 0 && (
            <div className="divide-y divide-border rounded-lg border border-border">
              {settings.webhooks.map((w) => (
                <div key={w.id} className="px-3 py-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="break-all font-medium">{w.url}</span>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        onClick={() =>
                          run(
                            () => testWebhookAction(w.id),
                            setHookNotice,
                            startHookTransition,
                            "Test delivered — endpoint returned 2xx.",
                          )
                        }
                        disabled={hookPending}
                        className="rounded border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                      >
                        Test
                      </button>
                      <button
                        onClick={() =>
                          setConfirm({
                            title: "Rotate signing secret?",
                            description: `The current secret for ${w.url} stops validating the moment you rotate. Update your endpoint with the new secret right after.`,
                            confirmLabel: "Rotate secret",
                            action: () => {
                              setHookNotice(null);
                              startHookTransition(async () => {
                                const res = await rotateWebhookSecretAction(
                                  w.id,
                                );
                                if (res.ok) {
                                  setSecretCopied(false);
                                  setSecretDialog({
                                    secret: res.secret,
                                    context: "rotated",
                                  });
                                } else {
                                  setHookNotice({
                                    kind: "error",
                                    text:
                                      res.error ??
                                      "Could not rotate the secret.",
                                  });
                                }
                              });
                            },
                          })
                        }
                        disabled={hookPending}
                        className="flex items-center gap-1 rounded border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Rotate secret
                      </button>
                      <button
                        onClick={() => {
                          const toggle = () =>
                            run(
                              () => toggleWebhookAction(w.id, !w.isActive),
                              setHookNotice,
                              startHookTransition,
                              w.isActive
                                ? "Webhook disabled."
                                : "Webhook enabled.",
                            );
                          // Enabling is harmless — only disabling confirms.
                          if (!w.isActive) {
                            toggle();
                            return;
                          }
                          setConfirm({
                            title: "Disable webhook?",
                            description: `Event deliveries to ${w.url} will stop until you enable it again. Events fired while disabled are not replayed.`,
                            confirmLabel: "Disable",
                            action: toggle,
                          });
                        }}
                        disabled={hookPending}
                        className="rounded border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                      >
                        {w.isActive ? "Disable" : "Enable"}
                      </button>
                      <button
                        onClick={() =>
                          setConfirm({
                            title: "Delete webhook?",
                            description: `${w.url} will be removed and its signing secret invalidated. This cannot be undone.`,
                            confirmLabel: "Delete webhook",
                            destructive: true,
                            action: () =>
                              run(
                                () => deleteWebhookAction(w.id),
                                setHookNotice,
                                startHookTransition,
                                "Webhook deleted.",
                              ),
                          })
                        }
                        disabled={hookPending}
                        className="rounded border border-border px-2 py-1 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {w.events.join(", ") || "no events"} ·{" "}
                    <code>{w.secretMasked}</code> ·{" "}
                    {w.isActive ? "active" : "disabled"}
                    {w.lastStatus != null && ` · last: ${w.lastStatus}`}
                    {w.failedCount > 0 && (
                      <span className="ml-1 font-medium text-red-600 dark:text-red-400">
                        · {w.failedCount} failed
                      </span>
                    )}
                  </div>
                  {w.deliveries.length > 0 && (
                    <details className="mt-2 text-xs" open={w.failedCount > 0}>
                      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                        Delivery log
                      </summary>
                      <ul className="mt-1 divide-y divide-border rounded border border-border">
                        {w.deliveries.map((d) => (
                          <li
                            key={d.id}
                            className="flex items-center justify-between gap-2 px-2 py-1.5"
                          >
                            <span className="min-w-0">
                              <span className="font-medium">{d.event}</span>{" "}
                              <span
                                className={
                                  d.status === "failed"
                                    ? "text-red-600 dark:text-red-400"
                                    : d.status === "retrying"
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-muted-foreground"
                                }
                              >
                                {d.status}
                              </span>
                              <span className="text-muted-foreground">
                                {" · "}
                                {d.attempts} attempt
                                {d.attempts === 1 ? "" : "s"}
                                {d.lastHttpStatus != null &&
                                  ` · ${d.lastHttpStatus}`}
                                {" · "}
                                {new Date(d.updatedAt).toLocaleString()}
                              </span>
                              {d.lastError && d.status !== "delivered" && (
                                <span className="block text-muted-foreground">
                                  {d.lastError}
                                </span>
                              )}
                            </span>
                            {d.status === "failed" && (
                              // A disabled button emits no pointer events, so the
                              // reason lives on the wrapper.
                              <span
                                className="shrink-0"
                                title={
                                  w.isActive
                                    ? undefined
                                    : "Enable the webhook to replay."
                                }
                              >
                                <button
                                  onClick={() =>
                                    run(
                                      () => replayWebhookDeliveryAction(d.id),
                                      setHookNotice,
                                      startHookTransition,
                                      "Replay queued.",
                                    )
                                  }
                                  disabled={hookPending || !w.isActive}
                                  className="rounded border border-border px-2 py-1 hover:bg-muted disabled:opacity-50"
                                >
                                  Replay
                                </button>
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              ))}
            </div>
          )}

          <WebhookReference />
        </CardContent>
      </Card>

      {/* Confirmation for disruptive actions (delete / rotate / disable). */}
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription className="break-all">
              {confirm?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                confirm?.action();
                setConfirm(null);
              }}
              className={
                confirm?.destructive
                  ? "bg-red-600 text-white hover:bg-red-700"
                  : undefined
              }
            >
              {confirm?.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Signing secret — shown exactly once after create/rotate. */}
      <Dialog
        open={secretDialog !== null}
        onOpenChange={(open) => {
          if (!open) setSecretDialog(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {secretDialog?.context === "rotated"
                ? "New signing secret"
                : "Webhook signing secret"}
            </DialogTitle>
            <DialogDescription>
              {secretDialog?.context === "rotated"
                ? "The previous secret stopped working the moment you rotated. "
                : ""}
              Verify the <code>X-RC-Signature</code> header with this secret
              (HMAC-SHA256 of the raw request body). Copy it now — it won&apos;t
              be shown again; only the last four characters stay visible in the
              list.
            </DialogDescription>
          </DialogHeader>
          {secretDialog && (
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all rounded-lg border border-border bg-muted px-3 py-2 text-xs">
                {secretDialog.secret}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(secretDialog.secret);
                  setSecretCopied(true);
                  setTimeout(() => setSecretCopied(false), 1500);
                }}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-muted"
              >
                {secretCopied ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {secretCopied ? "Copied" : "Copy"}
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ExternalApiConnections
        connections={settings.connections}
        lock={apiLock}
      />
    </div>
  );
}

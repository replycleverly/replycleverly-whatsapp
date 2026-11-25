"use client";

import { AlertCircle, CheckCircle2, Mail, Send } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  UpgradeBadge,
  resolvePlanLock,
  UpgradeNote,
} from "@/components/dashboard/integrations/plan-lock";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import {
  loadSmtpConfigAction,
  saveSmtpConfigAction,
  sendTestEmailAction,
} from "@/lib/email/actions";
import type { SmtpVerification } from "@/lib/email/types";
import type { PlanAccess } from "@/lib/plans/entitlements";

type SmtpFormState = {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
};

/** "today at 14:02" / "12 Mar 2026" — short, human, no relative-time library. */
function formatTestedAt(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "recently";
  const isToday = at.toDateString() === new Date().toDateString();
  return isToday
    ? `today at ${at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`
    : `on ${at.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
}

function emptyForm(): SmtpFormState {
  return {
    enabled: false,
    host: "",
    port: 587,
    secure: false,
    username: "",
    password: "",
    fromName: "",
    fromEmail: "",
  };
}

export function SmtpSection({
  initialConfigured = false,
  plan,
}: {
  /** Server-resolved SMTP status, used until the client load completes. */
  initialConfigured?: boolean;
  /** Resolved plan access, used to gate SMTP behind the email entitlement. */
  plan: PlanAccess;
}) {
  const { selectedTeamId, isOrgLevel } = useSelectedTeam();
  const teamId = selectedTeamId;
  const lock = resolvePlanLock(plan, "email");

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<SmtpFormState>(emptyForm());
  /** Last SAVED state, so we can tell whether the form has unsaved edits. */
  const [saved, setSaved] = useState<SmtpFormState>(emptyForm());
  const [hasPassword, setHasPassword] = useState(false);
  const [configured, setConfigured] = useState(initialConfigured);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The signed-in user's own address — where a test email lands. */
  const [testRecipient, setTestRecipient] = useState("");
  const [verification, setVerification] = useState<SmtpVerification | null>(
    null,
  );

  const load = useCallback(async (activeTeamId: string) => {
    setIsLoading(true);
    setLoadError(null);
    const result = await loadSmtpConfigAction(activeTeamId).catch(
      (error: unknown) => ({
        ok: false as const,
        error:
          error instanceof Error
            ? error.message
            : "Could not load SMTP settings.",
      }),
    );
    // Always clears the flag — a rejected action used to leave the card stuck
    // in its disabled loading state with no message.
    setIsLoading(false);
    if (!result.ok) {
      setLoadError(result.error);
      return;
    }
    const s = result.smtp;
    const next: SmtpFormState = {
      enabled: s.enabled,
      host: s.host,
      port: s.port,
      secure: s.secure,
      username: s.username,
      password: "",
      fromName: s.fromName,
      fromEmail: s.fromEmail,
    };
    setForm(next);
    setSaved(next);
    setHasPassword(s.hasPassword);
    setConfigured(Boolean(s.enabled && s.host && s.fromEmail));
    setTestRecipient(result.testRecipient);
    setVerification(result.verification);
  }, []);

  useEffect(() => {
    if (!teamId) return;
    void load(teamId);
  }, [teamId, load]);

  function update<K extends keyof SmtpFormState>(
    key: K,
    value: SmtpFormState[K],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  /** Unsaved edits in the dialog. A typed password always counts as a change. */
  const isDirty = useMemo(
    () =>
      form.password.length > 0 ||
      form.enabled !== saved.enabled ||
      form.host.trim() !== saved.host ||
      form.port !== saved.port ||
      form.secure !== saved.secure ||
      form.username.trim() !== saved.username ||
      form.fromName.trim() !== saved.fromName ||
      form.fromEmail.trim() !== saved.fromEmail,
    [form, saved],
  );

  /**
   * Why a test can't run right now, or null when it can. The test uses the
   * team's SAVED settings, so incomplete ones would only produce an SMTP error
   * the owner can't act on.
   */
  const testBlockedReason = useMemo(() => {
    if (!form.enabled) return "Turn on email sending to send a test.";
    if (!form.host.trim()) return "Add your SMTP host to send a test.";
    if (!form.fromEmail.trim()) return "Add a From address to send a test.";
    if (!testRecipient)
      return "We couldn't resolve your account email address.";
    return null;
  }, [form.enabled, form.host, form.fromEmail, testRecipient]);

  /**
   * Card status light. "Connected" (the badge) means email WILL be sent — that
   * is settings-only. The light adds whether those settings have actually
   * delivered a message: green = verified by a test, amber = configured but
   * untested or last test failed, grey = off/incomplete.
   */
  const statusDot = useMemo(() => {
    if (!configured)
      return { label: "Not connected", color: "#cbd5e1", glow: undefined };
    if (verification?.ok)
      return {
        label: "Connected — test email delivered",
        color: "#22c55e",
        glow: "0 0 0 3px rgba(34,197,94,0.18)",
      };
    return {
      label: verification
        ? "Connected — last test email failed"
        : "Connected — not tested yet",
      color: "#f59e0b",
      glow: "0 0 0 3px rgba(245,158,11,0.18)",
    };
  }, [configured, verification]);

  /** Save the form; returns true when the settings were persisted. */
  async function persist(): Promise<boolean> {
    if (!teamId) return false;
    const payload: SmtpFormState = {
      enabled: form.enabled,
      host: form.host.trim(),
      port: form.port,
      secure: form.secure,
      username: form.username.trim(),
      // Empty password means "keep the saved one".
      password: form.password,
      fromName: form.fromName.trim(),
      fromEmail: form.fromEmail.trim(),
    };
    setIsSaving(true);
    const result = await saveSmtpConfigAction(teamId, payload);
    setIsSaving(false);
    if ("error" in result) {
      toast.error(result.error);
      return false;
    }
    toast.success(result.success);
    // New clean baseline: the password field is cleared because the submitted
    // one is now stored, and a blank field means "keep it".
    setForm((current) => ({ ...current, password: "" }));
    setSaved({ ...payload, password: "" });
    setHasPassword(hasPassword || payload.password.length > 0);
    setConfigured(
      Boolean(payload.enabled && payload.host && payload.fromEmail),
    );
    return true;
  }

  async function handleSave() {
    if (!(await persist())) return;
    setOpen(false);
    if (teamId) await load(teamId);
  }

  /**
   * Send a test email. The action tests what is STORED, so unsaved edits are
   * saved first — otherwise the owner would be testing settings they can see
   * on screen but that the server has never received.
   */
  async function handleTest() {
    if (!teamId || testBlockedReason) return;
    if (isDirty && !(await persist())) return;

    setIsTesting(true);
    const result = await sendTestEmailAction(teamId);
    setIsTesting(false);
    setVerification(result.verification);
    if (!result.ok) {
      toast.error("Test email failed. See the details in the dialog.");
      return;
    }
    toast.success(`Test email sent to ${result.to}.`);
    // Re-read so the card reflects settings saved as part of this test.
    await load(teamId);
  }

  return (
    <Card className="dashboard-card">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
          <Mail className="size-5 text-[var(--accent)]" aria-hidden />
          Email / SMTP
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          1 provider
        </CardDescription>
      </CardHeader>
      <CardContent>
        {lock.locked ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex flex-col gap-3 rounded-[14px] border border-border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    Per-business SMTP
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Send email replies from your own SMTP server.
                  </p>
                </div>
                <UpgradeBadge />
              </div>
              <div className="mt-auto flex flex-col gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled
                  className="w-full rounded-[10px] border-border"
                >
                  Configure
                </Button>
                <UpgradeNote minPlanLabel={lock.minPlanLabel} />
              </div>
            </div>
          </div>
        ) : !teamId ? (
          <p className="text-sm text-muted-foreground">
            {isOrgLevel
              ? "Select a business from the header to configure SMTP."
              : "Your team context could not be resolved."}
          </p>
        ) : loadError ? (
          <p className="text-sm text-[var(--danger)]">{loadError}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="relative flex flex-col gap-3 rounded-[14px] border border-border bg-card p-4">
              <span
                title={statusDot.label}
                aria-label={statusDot.label}
                className="absolute right-3 top-3 inline-block size-2.5 rounded-full"
                style={{
                  background: statusDot.color,
                  boxShadow: statusDot.glow,
                }}
              />
              <div className="flex items-start justify-between gap-3 pr-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    Per-business SMTP
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Send email replies from your own SMTP server.
                  </p>
                </div>
                {configured ? (
                  <Badge className="rounded-[8px] border-transparent bg-[var(--accent-soft)] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]">
                    Connected
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground"
                  >
                    Not connected
                  </Badge>
                )}
              </div>
              {configured ? (
                <p className="text-xs text-muted-foreground">
                  {verification?.ok
                    ? `Test email delivered ${formatTestedAt(verification.at)}.`
                    : verification
                      ? `Last test failed ${formatTestedAt(verification.at)}. Open Manage to retry.`
                      : "These settings have not been tested yet — send a test email to confirm they work."}
                </p>
              ) : null}
              <div className="mt-auto">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isLoading}
                  onClick={() => setOpen(true)}
                  className="w-full rounded-[10px] border-border"
                >
                  {configured ? "Manage" : "Configure"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </CardContent>

      <Dialog open={open && !lock.locked} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Per-business SMTP</DialogTitle>
            <DialogDescription>
              Customer emails (such as ticket-close messages) are sent using
              your own SMTP server. If SMTP is disabled, no customer email is
              sent.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-2">
            <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  Enable email sending
                </p>
                <p className="text-xs text-muted-foreground">
                  Turn on to send customer emails via this SMTP server.
                </p>
              </div>
              <Switch
                checked={form.enabled}
                onCheckedChange={(v) => update("enabled", v)}
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="smtp-host">Host</Label>
                <Input
                  id="smtp-host"
                  value={form.host}
                  onChange={(e) => update("host", e.target.value)}
                  placeholder="smtp.example.com"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="smtp-port">Port</Label>
                <Input
                  id="smtp-port"
                  type="number"
                  value={form.port}
                  onChange={(e) =>
                    update("port", Number.parseInt(e.target.value, 10) || 0)
                  }
                  placeholder="587"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  Use SSL/TLS
                </p>
                <p className="text-xs text-muted-foreground">
                  Enable for implicit TLS (typically port 465).
                </p>
              </div>
              <Switch
                checked={form.secure}
                onCheckedChange={(v) => update("secure", v)}
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="smtp-username">Username</Label>
              <Input
                id="smtp-username"
                value={form.username}
                onChange={(e) => update("username", e.target.value)}
                placeholder="user@example.com"
                autoComplete="off"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="smtp-password">Password</Label>
              <Input
                id="smtp-password"
                type="password"
                value={form.password}
                onChange={(e) => update("password", e.target.value)}
                placeholder={
                  hasPassword
                    ? "•••••••• (saved — leave blank to keep)"
                    : "SMTP password"
                }
                autoComplete="new-password"
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="smtp-from-name">From Name</Label>
                <Input
                  id="smtp-from-name"
                  value={form.fromName}
                  onChange={(e) => update("fromName", e.target.value)}
                  placeholder="Acme Support"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="smtp-from-email">From Email</Label>
                <Input
                  id="smtp-from-email"
                  type="email"
                  value={form.fromEmail}
                  onChange={(e) => update("fromEmail", e.target.value)}
                  placeholder="support@example.com"
                />
              </div>
            </div>
          </div>

          {/* Test panel: says who receives the mail, what the button will do,
              and keeps the last outcome visible (SMTP errors are too long and
              too important to live in a toast that disappears). */}
          <div className="rounded-[10px] border border-border p-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  Send yourself a test email
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {testBlockedReason ? (
                    testBlockedReason
                  ) : (
                    <>
                      We&apos;ll send a real message to{" "}
                      <span className="font-medium text-foreground">
                        {testRecipient}
                      </span>{" "}
                      — your account address — using these SMTP settings.
                      {isDirty ? " Your changes are saved first." : ""}
                    </>
                  )}
                </p>
              </div>
              <Button
                variant="outline"
                onClick={handleTest}
                disabled={isTesting || isSaving || Boolean(testBlockedReason)}
                className="shrink-0 rounded-[10px] border-border"
              >
                <Send className="mr-2 size-4" aria-hidden />
                {isTesting
                  ? "Sending…"
                  : isDirty
                    ? "Save & send test"
                    : "Send test email"}
              </Button>
            </div>

            {verification ? (
              <div
                className={`mt-3 flex items-start gap-2 rounded-[8px] p-2.5 text-xs ${
                  verification.ok
                    ? "bg-[var(--accent-soft)] text-foreground"
                    : "bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] text-foreground"
                }`}
              >
                {verification.ok ? (
                  <CheckCircle2
                    className="mt-0.5 size-4 shrink-0 text-[var(--accent)]"
                    aria-hidden
                  />
                ) : (
                  <AlertCircle
                    className="mt-0.5 size-4 shrink-0 text-[var(--danger)]"
                    aria-hidden
                  />
                )}
                <div className="min-w-0">
                  {verification.ok ? (
                    <p>
                      Test email delivered to{" "}
                      <span className="font-medium">{verification.to}</span>{" "}
                      {formatTestedAt(verification.at)}. Check your inbox — and
                      your spam folder if it isn&apos;t there.
                    </p>
                  ) : (
                    <>
                      <p className="font-medium">
                        Test email failed {formatTestedAt(verification.at)}.
                      </p>
                      {verification.error ? (
                        <p className="mt-0.5 break-words text-muted-foreground">
                          {verification.error}
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setOpen(false)}
                className="rounded-[10px] border-border"
              >
                Cancel
              </Button>
              <Button
                onClick={handleSave}
                disabled={isSaving}
                className="rounded-[10px]"
              >
                {isSaving ? "Saving…" : "Save"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

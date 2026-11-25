"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { deleteMyAccountAction } from "@/lib/account/actions";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TwoFactorAuthCard } from "@/components/dashboard/security/two-factor-auth-card";
import { createClient } from "@/lib/supabase/client";
import { mfaChallengeUrl } from "@/lib/auth/constants";

export type AccountSecurityInfo = {
  email: string;
  provider: string;
  lastSignInAt: string | null;
  /**
   * True only for the ORGANIZATION OWNER. Deleting an account here retires the
   * whole org — teams, billing, every member's access — so it is the owner's
   * to do and nobody else's. Members are removed BY the org from Settings →
   * Members, where rank rules apply and the removal is attributable. The
   * server enforces this independently (lib/account/actions.ts); this only
   * decides whether the card is worth showing.
   */
  canDeleteAccount: boolean;
};

const MIN_PASSWORD_LENGTH = 8;

/** Where the 2FA step-up returns to when it is triggered from this page. */
const SECURITY_SETTINGS_PATH = "/dashboard/settings/security";

function formatDateTime(value: string | null): string {
  if (!value) return "Not available";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not available";
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground sm:col-start-1">
        {label}
      </dt>
      <dd className="min-w-0 text-sm font-medium text-foreground sm:col-start-2">
        {children}
      </dd>
    </>
  );
}

function ChangePasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleSubmit = useCallback(
    (event: React.SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      setError(null);

      if (password.length < MIN_PASSWORD_LENGTH) {
        setError(
          `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
        );
        return;
      }
      if (password !== confirm) {
        setError("Passwords do not match.");
        return;
      }

      startTransition(async () => {
        const supabase = createClient();
        const { error: updateError } = await supabase.auth.updateUser({
          password,
        });

        if (updateError) {
          // The session never cleared the user's second factor (an aal1
          // session cannot change a password). Send them through the step-up
          // and back here rather than showing a raw Auth API error.
          if (updateError.code === "insufficient_aal") {
            router.push(mfaChallengeUrl(SECURITY_SETTINGS_PATH));
            return;
          }

          setError(updateError.message || "Unable to update your password.");
          return;
        }

        toast.success("Password updated.");
        setPassword("");
        setConfirm("");
      });
    },
    [password, confirm, router],
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error ? (
        <Alert
          variant="destructive"
          className="rounded-[10px] border-destructive/30 bg-destructive/5"
        >
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="new-password" className="text-foreground">
          New password
        </Label>
        <Input
          id="new-password"
          name="new-password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="At least 8 characters"
          autoComplete="new-password"
          disabled={isPending}
          className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="confirm-password" className="text-foreground">
          Confirm new password
        </Label>
        <Input
          id="confirm-password"
          name="confirm-password"
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          placeholder="Re-enter your new password"
          autoComplete="new-password"
          disabled={isPending}
          className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
        />
      </div>

      <Button
        type="submit"
        disabled={isPending}
        className="h-11 rounded-[10px] dashboard-btn-primary"
      >
        {isPending ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Updating…
          </>
        ) : (
          "Update password"
        )}
      </Button>
    </form>
  );
}

function DeleteAccountCard({ email }: { email: string }) {
  const router = useRouter();
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const canDelete =
    confirmation.trim().toUpperCase() === "DELETE" ||
    confirmation.trim().toLowerCase() === email.toLowerCase();

  const handleDelete = useCallback(() => {
    setError(null);

    if (!canDelete) {
      setError('Please type "DELETE" or your email to confirm.');
      return;
    }

    startTransition(async () => {
      const result = await deleteMyAccountAction(confirmation);

      if ("error" in result) {
        setError(result.error);
        toast.error(result.error);
        return;
      }

      toast.success("Your account has been deleted.");

      // Sign the user out client-side, then redirect to the login page.
      try {
        const supabase = createClient();
        await supabase.auth.signOut();
      } catch {
        // Ignore — the auth user is already deleted server-side.
      }
      router.push("/auth/login");
    });
  }, [canDelete, confirmation, router]);

  return (
    <Card className="dashboard-card border-destructive/40">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 font-display text-lg font-bold text-[var(--danger,#dc2626)]">
          <TriangleAlert className="size-5" aria-hidden />
          Delete account
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Permanently delete your account. This also closes your organization —
          every business, team member and channel goes offline, and any active
          subscription is cancelled with the card on file removed. This action
          cannot be undone.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-4">
          {error ? (
            <Alert
              variant="destructive"
              className="rounded-[10px] border-destructive/30 bg-destructive/5"
            >
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="delete-confirm" className="text-foreground">
              Type{" "}
              <span className="font-semibold">DELETE</span> or your email (
              <span className="break-all">{email}</span>) to confirm
            </Label>
            <Input
              id="delete-confirm"
              name="delete-confirm"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              placeholder="DELETE"
              autoComplete="off"
              disabled={isPending}
              className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
            />
          </div>

          <Button
            type="button"
            variant="destructive"
            onClick={handleDelete}
            disabled={isPending || !canDelete}
            className="h-11 rounded-[10px]"
          >
            {isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Deleting…
              </>
            ) : (
              "Delete my account"
            )}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function SecurityPageContent({ info }: { info: AccountSecurityInfo }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Security
        </h1>
        <p className="mt-2 text-sm text-content-body">
          Manage your password and review your account security details.
        </p>
      </div>

      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
            <ShieldCheck className="size-5 text-[var(--accent)]" aria-hidden />
            Account security
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Read-only details about your signed-in account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-4 gap-y-4 sm:grid-cols-[10rem_1fr] sm:items-center">
            <DetailRow label="Email">
              <span className="break-all">{info.email}</span>
            </DetailRow>
            <DetailRow label="Sign-in method">
              <Badge
                variant="outline"
                className="w-fit rounded-[8px] border-border bg-surface-hover font-medium capitalize text-foreground"
              >
                {info.provider}
              </Badge>
            </DetailRow>
            <DetailRow label="Last sign-in">
              <span>{formatDateTime(info.lastSignInAt)}</span>
            </DetailRow>
          </dl>
        </CardContent>
      </Card>

      <Card className="dashboard-card">
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
            <KeyRound className="size-5 text-[var(--accent)]" aria-hidden />
            Change password
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Choose a new password of at least {MIN_PASSWORD_LENGTH} characters.
            {info.provider !== "email"
              ? " Setting a password lets you also sign in with email."
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
        </CardContent>
      </Card>

      <TwoFactorAuthCard />

      {info.canDeleteAccount ? <DeleteAccountCard email={info.email} /> : null}
    </div>
  );
}

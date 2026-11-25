"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2, ShieldCheck, Smartphone } from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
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
import { Separator } from "@/components/ui/separator";
import { createClient } from "@/lib/supabase/client";
import { mfaChallengeUrl } from "@/lib/auth/constants";

/**
 * Local view state for the 2FA card.
 *
 * - `loading`   - fetching the current factor list on mount.
 * - `disabled`  - no verified TOTP factor; the user can start enrollment.
 * - `enrolling` - an enroll() call returned a QR code; awaiting verification.
 * - `enabled`   - a verified TOTP factor exists.
 * - `error`     - the initial factor load failed.
 */
type Status = "loading" | "disabled" | "enrolling" | "enabled" | "error";

type EnrollData = {
  factorId: string;
  qrCode: string;
  secret: string;
  uri: string;
};

const TOTP_CODE_LENGTH = 6;

/** Where the 2FA step-up returns to when it is triggered from this card. */
const SECURITY_SETTINGS_PATH = "/dashboard/settings/security";

/**
 * Render the QR for an in-progress enrollment plus a copyable secret fallback.
 */
function EnrollPanel({
  enrollData,
  code,
  onCodeChange,
  onVerify,
  onCancel,
  verifyError,
  isVerifying,
}: {
  enrollData: EnrollData;
  code: string;
  onCodeChange: (value: string) => void;
  onVerify: () => void;
  onCancel: () => void;
  verifyError: string | null;
  isVerifying: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetRef.current) clearTimeout(copyResetRef.current);
    };
  }, []);

  const handleCopySecret = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(enrollData.secret);
      setCopied(true);
      if (copyResetRef.current) clearTimeout(copyResetRef.current);
      copyResetRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy the code. Copy it manually instead.");
    }
  }, [enrollData.secret]);

  const handleSubmit = useCallback(
    (event: React.SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      onVerify();
    },
    [onVerify],
  );

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Scan this QR code with your authenticator app, then enter the 6-digit
        code it generates to finish setting up two-factor authentication.
      </p>

      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <div className="rounded-[12px] border border-border bg-white p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={enrollData.qrCode}
            alt="QR code for two-factor authentication setup"
            width={176}
            height={176}
            className="size-44"
          />
        </div>

        <div className="min-w-0 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Can&apos;t scan? Enter this code manually
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-[8px] border border-border bg-surface-hover px-3 py-2 font-mono text-sm text-foreground">
              {enrollData.secret}
            </code>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={handleCopySecret}
              aria-label="Copy setup code"
              className="size-9 shrink-0 rounded-[8px]"
            >
              {copied ? (
                <Check className="size-4" aria-hidden />
              ) : (
                <Copy className="size-4" aria-hidden />
              )}
            </Button>
          </div>
        </div>
      </div>

      <Separator />

      <form onSubmit={handleSubmit} className="space-y-4">
        {verifyError ? (
          <Alert
            variant="destructive"
            className="rounded-[10px] border-destructive/30 bg-destructive/5"
          >
            <AlertTitle>Verification failed</AlertTitle>
            <AlertDescription>{verifyError}</AlertDescription>
          </Alert>
        ) : null}

        <div className="space-y-2">
          <Label htmlFor="totp-code" className="text-foreground">
            6-digit verification code
          </Label>
          <Input
            id="totp-code"
            name="totp-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={TOTP_CODE_LENGTH}
            value={code}
            onChange={(event) =>
              onCodeChange(
                event.target.value.replace(/\D/g, "").slice(0, TOTP_CODE_LENGTH),
              )
            }
            placeholder="000000"
            disabled={isVerifying}
            className="h-11 w-40 rounded-[10px] border-border bg-card font-mono text-base tracking-[0.4em] text-foreground shadow-none focus-visible:ring-ring/20"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={isVerifying || code.length !== TOTP_CODE_LENGTH}
            className="h-11 rounded-[10px] dashboard-btn-primary"
          >
            {isVerifying ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Verifying…
              </>
            ) : (
              "Verify and enable"
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={isVerifying}
            className="h-11 rounded-[10px]"
          >
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}

export function TwoFactorAuthCard() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const [status, setStatus] = useState<Status>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);

  // The id of the verified TOTP factor, used for unenrolling.
  const [verifiedFactorId, setVerifiedFactorId] = useState<string | null>(null);

  // Active enrollment session details (QR + secret + factor id).
  const [enrollData, setEnrollData] = useState<EnrollData | null>(null);
  const [code, setCode] = useState("");
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [isEnrolling, setIsEnrolling] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);

  /**
   * Read the current factor list from Supabase and derive the card status.
   * A verified TOTP factor means 2FA is enabled.
   */
  const refreshFactors = useCallback(async () => {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) {
      setLoadError(
        error.message || "Unable to load two-factor authentication status.",
      );
      setStatus("error");
      return;
    }

    const totpFactors = data?.totp ?? [];
    const verified = totpFactors.find((factor) => factor.status === "verified");

    if (verified) {
      setVerifiedFactorId(verified.id);
      setStatus("enabled");
    } else {
      setVerifiedFactorId(null);
      setStatus("disabled");
    }
  }, [supabase]);

  useEffect(() => {
    void refreshFactors();
  }, [refreshFactors]);

  /**
   * Remove any stale unverified TOTP factors so a fresh enroll() does not
   * collide with an abandoned previous attempt.
   */
  const clearUnverifiedFactors = useCallback(async () => {
    const { data } = await supabase.auth.mfa.listFactors();
    const stale = (data?.totp ?? []).filter(
      (factor) => (factor.status as string) !== "verified",
    );
    await Promise.all(
      stale.map((factor) =>
        supabase.auth.mfa.unenroll({ factorId: factor.id }),
      ),
    );
  }, [supabase]);

  const handleStartEnroll = useCallback(async () => {
    setIsEnrolling(true);
    setVerifyError(null);
    setCode("");

    try {
      await clearUnverifiedFactors();

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
      });

      if (error || !data) {
        toast.error(
          error?.message || "Could not start two-factor setup. Try again.",
        );
        return;
      }

      setEnrollData({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
        uri: data.totp.uri,
      });
      setStatus("enrolling");
    } finally {
      setIsEnrolling(false);
    }
  }, [supabase, clearUnverifiedFactors]);

  const handleVerify = useCallback(async () => {
    if (!enrollData) return;
    setIsVerifying(true);
    setVerifyError(null);

    try {
      const { data: challenge, error: challengeError } =
        await supabase.auth.mfa.challenge({ factorId: enrollData.factorId });

      if (challengeError || !challenge) {
        setVerifyError(
          challengeError?.message ||
            "Could not start verification. Please try again.",
        );
        return;
      }

      const { error: verifyErr } = await supabase.auth.mfa.verify({
        factorId: enrollData.factorId,
        challengeId: challenge.id,
        code,
      });

      if (verifyErr) {
        setVerifyError(
          verifyErr.message ||
            "That code wasn't valid. Check your authenticator app and try again.",
        );
        return;
      }

      toast.success("Two-factor authentication is now enabled.");
      setEnrollData(null);
      setCode("");
      await refreshFactors();
    } finally {
      setIsVerifying(false);
    }
  }, [supabase, enrollData, code, refreshFactors]);

  const handleCancelEnroll = useCallback(async () => {
    const factorId = enrollData?.factorId;
    setEnrollData(null);
    setCode("");
    setVerifyError(null);
    setStatus("disabled");
    if (factorId) {
      // Best-effort cleanup of the unverified factor we just created.
      await supabase.auth.mfa.unenroll({ factorId });
    }
  }, [supabase, enrollData]);

  const handleRemove = useCallback(async () => {
    if (!verifiedFactorId) return;
    setIsRemoving(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({
        factorId: verifiedFactorId,
      });
      if (error) {
        // Removing a verified factor requires an aal2 session, which only a
        // completed challenge produces. Route through the step-up instead of
        // leaving the user unable to turn 2FA off.
        if (error.code === "insufficient_aal") {
          router.push(mfaChallengeUrl(SECURITY_SETTINGS_PATH));
          return;
        }

        toast.error(error.message || "Could not remove two-factor auth.");
        return;
      }
      toast.success("Two-factor authentication has been removed.");
      await refreshFactors();
    } finally {
      setIsRemoving(false);
    }
  }, [supabase, verifiedFactorId, refreshFactors, router]);

  return (
    <Card className="dashboard-card">
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
              <ShieldCheck
                className="size-5 text-[var(--accent)]"
                aria-hidden
              />
              Two-factor authentication (2FA)
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              Add an extra layer of security using an authenticator app such as
              Google Authenticator, Authy, or 1Password.
            </CardDescription>
          </div>
          {status === "enabled" ? (
            <Badge className="shrink-0 rounded-[8px] border-transparent bg-emerald-500/15 font-medium text-emerald-600 dark:text-emerald-400">
              Enabled
            </Badge>
          ) : status === "disabled" || status === "enrolling" ? (
            <Badge
              variant="outline"
              className="shrink-0 rounded-[8px] border-border bg-surface-hover font-medium text-muted-foreground"
            >
              Not enabled
            </Badge>
          ) : null}
        </div>
      </CardHeader>

      <CardContent>
        {status === "loading" ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Checking your two-factor status…
          </div>
        ) : null}

        {status === "error" ? (
          <Alert
            variant="destructive"
            className="rounded-[10px] border-destructive/30 bg-destructive/5"
          >
            <AlertTitle>Couldn&apos;t load 2FA status</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : null}

        {status === "disabled" ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              When enabled, you&apos;ll be asked for a one-time code from your
              authenticator app in addition to your password.
            </p>
            <Button
              type="button"
              onClick={handleStartEnroll}
              disabled={isEnrolling}
              className="h-11 rounded-[10px] dashboard-btn-primary"
            >
              {isEnrolling ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Setting up…
                </>
              ) : (
                <>
                  <Smartphone className="size-4" aria-hidden />
                  Set up authenticator app
                </>
              )}
            </Button>
          </div>
        ) : null}

        {status === "enrolling" && enrollData ? (
          <EnrollPanel
            enrollData={enrollData}
            code={code}
            onCodeChange={setCode}
            onVerify={handleVerify}
            onCancel={handleCancelEnroll}
            verifyError={verifyError}
            isVerifying={isVerifying}
          />
        ) : null}

        {status === "enabled" ? (
          <div className="space-y-4">
            <Alert className="rounded-[10px] border-emerald-500/30 bg-emerald-500/5">
              <ShieldCheck
                className="size-4 text-emerald-600 dark:text-emerald-400"
                aria-hidden
              />
              <AlertTitle className="text-foreground">
                Authenticator app is active
              </AlertTitle>
              <AlertDescription className="text-muted-foreground">
                Your account is protected with two-factor authentication.
              </AlertDescription>
            </Alert>

            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isRemoving}
                  className="h-11 rounded-[10px] border-destructive/40 text-destructive hover:bg-destructive/5 hover:text-destructive"
                >
                  {isRemoving ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      Removing…
                    </>
                  ) : (
                    "Remove 2FA"
                  )}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent className="rounded-[16px]">
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    Remove two-factor authentication?
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    This will turn off the extra security on your account. You
                    can set it up again at any time.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel className="rounded-[10px]">
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleRemove}
                    className="rounded-[10px] bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  >
                    Remove 2FA
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

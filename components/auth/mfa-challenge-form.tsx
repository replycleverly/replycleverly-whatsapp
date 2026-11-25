"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { createClient } from "@/lib/supabase/client";

const TOTP_CODE_LENGTH = 6;

const inputClassName =
  "h-12 w-44 rounded-[10px] border-rc-gray-100 bg-rc-off-white text-center font-mono text-lg tracking-[0.4em] text-rc-navy placeholder:tracking-[0.4em] placeholder:text-rc-gray-400 dark:bg-rc-off-white focus-visible:border-rc-navy/30 focus-visible:ring-rc-navy/20";

/**
 * Second-factor step-up: challenges the user's verified TOTP factor and
 * verifies the code, which is what promotes the session from `aal1` to `aal2`.
 *
 * Sign-in (password, OAuth and SSO alike) never does this on its own, so
 * without this step a 2FA user keeps an aal1 session forever and the Auth API
 * rejects both a password change and removing the factor with
 * `insufficient_aal`. `factorId` comes from the server page, which already
 * read the factor list while deciding whether to render this at all.
 */
export function MfaChallengeForm({
  factorId,
  next,
}: {
  factorId: string;
  next: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const handleSubmit = useCallback(
    async (event: React.SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      setError(null);
      setIsVerifying(true);

      try {
        const { data: challenge, error: challengeError } =
          await supabase.auth.mfa.challenge({ factorId });

        if (challengeError || !challenge) {
          setError(
            challengeError?.message ||
              "Could not start verification. Please try again.",
          );
          return;
        }

        const { error: verifyError } = await supabase.auth.mfa.verify({
          factorId,
          challengeId: challenge.id,
          code,
        });

        if (verifyError) {
          setError(
            verifyError.message ||
              "That code wasn't valid. Check your authenticator app and try again.",
          );
          setCode("");
          return;
        }

        // verify() rewrote the session cookie at aal2; refresh so the server
        // components behind `next` re-read it instead of the stale aal1 one.
        router.replace(next);
        router.refresh();
      } finally {
        setIsVerifying(false);
      }
    },
    [supabase, factorId, code, next, router],
  );

  return (
    <Card className="rounded-[20px] border-rc-gray-100 bg-white shadow-[0_4px_32px_rgba(15,31,61,0.12)]">
      <CardHeader className="space-y-2 px-6 pb-2 pt-6 text-center md:px-8 md:pt-8">
        <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-rc-navy/5">
          <ShieldCheck className="size-5 text-rc-navy" aria-hidden />
        </div>
        <CardTitle className="font-display text-2xl font-extrabold tracking-tight text-rc-navy">
          Two-factor verification
        </CardTitle>
        <CardDescription className="text-sm text-rc-gray-600">
          Enter the 6-digit code from your authenticator app to finish signing
          in.
        </CardDescription>
      </CardHeader>

      <CardContent className="px-6 pb-6 md:px-8 md:pb-8">
        {error && (
          <Alert
            variant="destructive"
            className="mb-5 rounded-[10px] border-red-200 bg-red-50"
          >
            <AlertTitle className="text-red-800">
              Verification failed
            </AlertTitle>
            <AlertDescription className="text-red-700">
              {error}
            </AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col items-center gap-5">
          <div className="w-full space-y-2 text-center">
            <Label htmlFor="mfa-code" className="text-rc-navy">
              Verification code
            </Label>
            <div className="flex justify-center">
              <Input
                id="mfa-code"
                name="mfa-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={TOTP_CODE_LENGTH}
                autoFocus
                required
                value={code}
                onChange={(event) =>
                  setCode(
                    event.target.value
                      .replace(/\D/g, "")
                      .slice(0, TOTP_CODE_LENGTH),
                  )
                }
                placeholder="000000"
                disabled={isVerifying}
                className={inputClassName}
              />
            </div>
          </div>

          <Button
            type="submit"
            disabled={isVerifying || code.length !== TOTP_CODE_LENGTH}
            className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
          >
            {isVerifying ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Verifying…
              </>
            ) : (
              "Verify and continue"
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

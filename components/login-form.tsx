"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { useRouter } from "next/navigation";
import { GoogleIcon, MicrosoftIcon } from "@/components/auth/oauth-icons";
import { mfaChallengeUrl } from "@/lib/auth/constants";
import { DEFAULT_AFTER_AUTH } from "@/lib/auth/safe-next";
import { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import Link from "next/link";

export function LoginForm({
  className,
  next = DEFAULT_AFTER_AUTH,
  ...props
}: React.ComponentPropsWithoutRef<"div"> & {
  /** Where to go after signing in (a validated same-site path). */
  next?: string;
}) {
  const protectedRoute = next;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showSso, setShowSso] = useState(false);
  const [ssoEmail, setSsoEmail] = useState("");
  const router = useRouter();

  const getCallbackUrl = () =>
    typeof window !== "undefined"
      ? `${window.location.origin}/auth/callback${
          protectedRoute === DEFAULT_AFTER_AUTH
            ? ""
            : `?next=${encodeURIComponent(protectedRoute)}`
        }`
      : "/auth/callback";

  // Surface OAuth/SSO failures. Supabase returns the detailed reason in the URL
  // HASH (client-only); our callback also adds ?error=auth (+ ?reason=...) in
  // the query. Read both on mount, show a friendly message, then strip the
  // markers so a refresh doesn't re-show them.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const query = new URLSearchParams(window.location.search);
    const hadError =
      hash.get("error") || hash.get("error_code") || query.get("error");
    if (!hadError) return;

    // error_description (hash) is the richest; ?reason= carries it through our
    // server redirect when the hash is lost.
    const description = hash.get("error_description") ?? query.get("reason") ?? "";
    let message =
      "We couldn't sign you in. Please try again, or use a different method.";
    if (/email/i.test(description) && /external provider/i.test(description)) {
      message =
        "We couldn't sign you in because your account didn't share an email address. Try another sign-in method, or an account that has an email address.";
    } else if (description) {
      message = `We couldn't sign you in: ${description}`;
    }
    setError(message);

    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const handleLogin = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;

      // A verified TOTP factor leaves this session at `aal1` — Supabase only
      // promotes it once a factor is actually challenged, and until then the
      // Auth API refuses a password change or factor removal
      // (`insufficient_aal`). Go straight to the step-up rather than letting
      // the dashboard gate bounce them back here.
      const { data: aal } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
        router.push(mfaChallengeUrl(protectedRoute));
        return;
      }

      router.push(protectedRoute);
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "An error occurred");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSsoLogin = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    // Accept either a full email or a bare domain.
    const domain = ssoEmail.includes("@")
      ? ssoEmail.split("@")[1]?.trim().toLowerCase()
      : ssoEmail.trim().toLowerCase();

    if (!domain) {
      setError("Enter your work email or company domain.");
      setIsLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase.auth.signInWithSSO({
        domain,
        options: { redirectTo: getCallbackUrl() },
      });
      if (error) throw error;
      if (data?.url) {
        window.location.href = data.url;
        return;
      }
      throw new Error("No SSO provider is configured for this domain.");
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "An error occurred");
      setIsLoading(false);
    }
  };

  const handleOAuthLogin = async (provider: "google" | "azure") => {
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: getCallbackUrl(),
        },
      });
      if (error) throw error;
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "An error occurred");
      setIsLoading(false);
    }
  };

  return (
    <div
      className={cn(
        "w-full rounded-[20px] border border-rc-gray-100 border-t-4 border-t-primary bg-white p-6 shadow-[0_8px_40px_rgba(26,53,216,0.12)] md:p-8",
        className,
      )}
      {...props}
    >
      <div className="mb-6 text-center">
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-rc-navy">
          Welcome back
        </h1>
        <p className="mt-2 text-sm text-rc-gray-600">
          Sign in to your ReplyCleverly account
        </p>
      </div>

      <form onSubmit={handleLogin} className="flex flex-col gap-5">
        <div className="grid gap-2">
          <Label htmlFor="email" className="text-rc-navy">
            Email
          </Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={isLoading}
            className="h-11 rounded-[10px] border-rc-gray-100 bg-rc-off-white text-rc-navy placeholder:text-rc-gray-400 dark:bg-rc-off-white autofill:shadow-[inset_0_0_0_1000px_#f8fafc] autofill:[-webkit-text-fill-color:#0f1f3d] focus-visible:border-primary/50 focus-visible:ring-primary/20"
          />
        </div>

        <div className="grid gap-2">
          <div className="flex items-center">
            <Label htmlFor="password" className="text-rc-navy">
              Password
            </Label>
            <Link
              href="/auth/forgot-password"
              className="ml-auto text-sm font-medium text-rc-gray-400 underline-offset-4 transition-colors hover:text-primary hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isLoading}
              className="h-11 rounded-[10px] border-rc-gray-100 bg-rc-off-white pr-11 text-rc-navy placeholder:text-rc-gray-400 dark:bg-rc-off-white autofill:shadow-[inset_0_0_0_1000px_#f8fafc] autofill:[-webkit-text-fill-color:#0f1f3d] focus-visible:border-primary/50 focus-visible:ring-primary/20"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={isLoading}
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute right-0 top-0 h-11 w-11 rounded-[10px] text-rc-gray-400 hover:bg-transparent hover:text-primary"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden />
              ) : (
                <Eye className="h-4 w-4" aria-hidden />
              )}
            </Button>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600"
          >
            {error}
          </p>
        )}

        <Button
          type="submit"
          disabled={isLoading}
          className="h-11 w-full rounded-[10px] bg-primary font-semibold text-primary-foreground shadow-none hover:bg-primary/90 hover:shadow-[0_6px_20px_var(--accent-border)]"
        >
          {isLoading ? "Signing in..." : "Sign in with Email"}
        </Button>
      </form>

      <div className="relative my-6">
        <Separator className="bg-rc-gray-100" />
        <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white px-3 text-xs font-medium text-rc-gray-400">
          Or continue with
        </span>
      </div>

      <div className="flex flex-col gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={isLoading}
          onClick={() => handleOAuthLogin("google")}
          className="h-11 w-full rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none transition-all hover:border-primary/30 hover:bg-primary/5 hover:text-rc-navy dark:border-rc-gray-100 dark:bg-white dark:hover:bg-primary/5"
        >
          <GoogleIcon />
          Continue with Google
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isLoading}
          onClick={() => handleOAuthLogin("azure")}
          className="h-11 w-full rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none transition-all hover:border-primary/30 hover:bg-primary/5 hover:text-rc-navy dark:border-rc-gray-100 dark:bg-white dark:hover:bg-primary/5"
        >
          <MicrosoftIcon />
          Continue with Microsoft
        </Button>

        {showSso ? (
          <form onSubmit={handleSsoLogin} className="flex flex-col gap-3">
            <Input
              id="sso-email"
              name="sso-email"
              type="text"
              inputMode="email"
              autoComplete="email"
              placeholder="you@company.com"
              required
              value={ssoEmail}
              onChange={(e) => setSsoEmail(e.target.value)}
              disabled={isLoading}
              className="h-11 rounded-[10px] border-rc-gray-100 bg-rc-off-white text-rc-navy placeholder:text-rc-gray-400 dark:bg-rc-off-white autofill:shadow-[inset_0_0_0_1000px_#f8fafc] autofill:[-webkit-text-fill-color:#0f1f3d] focus-visible:border-primary/50 focus-visible:ring-primary/20"
            />
            <Button
              type="submit"
              disabled={isLoading}
              className="h-11 w-full rounded-[10px] bg-primary font-semibold text-primary-foreground shadow-none hover:bg-primary/90"
            >
              {isLoading ? "Redirecting..." : "Continue with SSO"}
            </Button>
          </form>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={isLoading}
            onClick={() => {
              setError(null);
              setShowSso(true);
            }}
            className="h-11 w-full rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none transition-all hover:border-primary/30 hover:bg-primary/5 hover:text-rc-navy dark:border-rc-gray-100 dark:bg-white dark:hover:bg-primary/5"
          >
            <KeyRound className="h-4 w-4" aria-hidden />
            Sign in with SSO
          </Button>
        )}
      </div>

      <p className="mt-6 text-center text-sm text-rc-gray-400">
        Don&apos;t have an account?{" "}
        <Link
          href={
            protectedRoute === DEFAULT_AFTER_AUTH
              ? "/auth/sign-up"
              : `/auth/sign-up?next=${encodeURIComponent(protectedRoute)}`
          }
          className="font-semibold text-primary underline-offset-4 transition-colors hover:text-primary/80 hover:underline"
        >
          Sign up free
        </Link>
      </p>
    </div>
  );
}

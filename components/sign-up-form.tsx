"use client";

import { GoogleIcon, MicrosoftIcon } from "@/components/auth/oauth-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Eye, EyeOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import { DEFAULT_AFTER_AUTH } from "@/lib/auth/safe-next";

const inputClassName =
  "h-11 rounded-[10px] border-rc-gray-100 bg-rc-off-white text-rc-navy placeholder:text-rc-gray-400 dark:bg-rc-off-white autofill:shadow-[inset_0_0_0_1000px_#f8fafc] autofill:[-webkit-text-fill-color:#0f1f3d] focus-visible:border-rc-navy/30 focus-visible:ring-rc-navy/20";

export function SignUpForm({
  className,
  next = DEFAULT_AFTER_AUTH,
  ...props
}: React.ComponentPropsWithoutRef<"div"> & {
  /** Where to go once the account is confirmed (a validated same-site path). */
  next?: string;
}) {
  const protectedRoute = encodeURIComponent(next);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showRepeatPassword, setShowRepeatPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  const getRedirectTo = () =>
    `${window.location.origin}/auth/callback?next=${protectedRoute}`;

  const handleSignUp = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    if (password !== repeatPassword) {
      setError("Passwords do not match");
      setIsLoading(false);
      return;
    }

    try {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${protectedRoute}`,
        },
      });
      if (error) throw error;
      router.push("/auth/sign-up-success");
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "An error occurred");
    } finally {
      setIsLoading(false);
    }
  };

  const handleOAuthSignUp = async (provider: "google" | "azure") => {
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: getRedirectTo(),
          scopes: "openid email profile",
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
        "w-full rounded-[20px] border border-rc-gray-100 bg-white p-6 shadow-[0_4px_32px_rgba(15,31,61,0.12)] md:p-8",
        className,
      )}
      {...props}
    >
      <div className="mb-6 text-center">
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-rc-navy">
          Get started free
        </h1>
        <p className="mt-2 text-sm text-rc-gray-600">
          Create your ReplyCleverly account in minutes
        </p>
        <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-green-500/25 bg-green-500/10 px-3 py-1 text-xs font-medium text-rc-gray-600">
          <strong className="font-bold text-[#16a34a]">FREE PLAN</strong>
          <span>· 200 AI credits monthly · No credit card</span>
        </p>
      </div>

      <form onSubmit={handleSignUp} className="flex flex-col gap-5">
        <div className="grid gap-2">
          <Label htmlFor="signup-email" className="text-rc-navy">
            Email
          </Label>
          <Input
            id="signup-email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={isLoading}
            className={inputClassName}
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="signup-password" className="text-rc-navy">
            Password
          </Label>
          <div className="relative">
            <Input
              id="signup-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Create a strong password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isLoading}
              className={cn(inputClassName, "pr-11")}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={isLoading}
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute right-0 top-0 h-11 w-11 rounded-[10px] text-rc-gray-400 hover:bg-transparent hover:text-rc-navy"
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

        <div className="grid gap-2">
          <Label htmlFor="signup-repeat-password" className="text-rc-navy">
            Confirm password
          </Label>
          <div className="relative">
            <Input
              id="signup-repeat-password"
              name="repeat-password"
              type={showRepeatPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Repeat your password"
              required
              value={repeatPassword}
              onChange={(e) => setRepeatPassword(e.target.value)}
              disabled={isLoading}
              className={cn(inputClassName, "pr-11")}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={isLoading}
              onClick={() => setShowRepeatPassword((prev) => !prev)}
              className="absolute right-0 top-0 h-11 w-11 rounded-[10px] text-rc-gray-400 hover:bg-transparent hover:text-rc-navy"
              aria-label={
                showRepeatPassword ? "Hide password" : "Show password"
              }
            >
              {showRepeatPassword ? (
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
          className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
        >
          {isLoading ? "Creating account..." : "Sign up with Email"}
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
          onClick={() => handleOAuthSignUp("google")}
          className="h-11 w-full rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none transition-all hover:border-rc-navy/20 hover:bg-rc-off-white hover:text-rc-navy"
        >
          <GoogleIcon />
          Continue with Google
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isLoading}
          onClick={() => handleOAuthSignUp("azure")}
          className="h-11 w-full rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none transition-all hover:border-rc-navy/20 hover:bg-rc-off-white hover:text-rc-navy"
        >
          <MicrosoftIcon />
          Continue with Microsoft
        </Button>
      </div>

      <p className="mt-6 text-center text-sm text-rc-gray-400">
        Already have an account?{" "}
        <Link
          href={
            next === DEFAULT_AFTER_AUTH
              ? "/auth/login"
              : `/auth/login?next=${protectedRoute}`
          }
          className="font-semibold text-rc-navy underline-offset-4 transition-colors hover:text-rc-navy-light hover:underline"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}

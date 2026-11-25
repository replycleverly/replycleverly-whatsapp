"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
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
import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

const inputClassName =
  "h-11 rounded-[10px] border-rc-gray-100 bg-rc-off-white text-rc-navy placeholder:text-rc-gray-400 dark:bg-rc-off-white autofill:shadow-[inset_0_0_0_1000px_#f8fafc] autofill:[-webkit-text-fill-color:#0f1f3d] focus-visible:border-rc-navy/30 focus-visible:ring-rc-navy/20";

export function ForgotPasswordForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleForgotPassword = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      // The url which will be included in the email. This URL needs to be configured in your redirect URLs in the Supabase dashboard at https://supabase.com/dashboard/project/_/auth/url-configuration
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/update-password`,
      });
      if (error) throw error;
      setSuccess(true);
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "An error occurred");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className={cn("w-full", className)} {...props}>
      <Card className="rounded-[20px] border-rc-gray-100 bg-white shadow-[0_4px_32px_rgba(15,31,61,0.12)]">
        <CardHeader className="space-y-2 px-6 pb-2 pt-6 text-center md:px-8 md:pt-8">
          <CardTitle className="font-display text-2xl font-extrabold tracking-tight text-rc-navy">
            Reset your password
          </CardTitle>
          <CardDescription className="text-sm text-rc-gray-600">
            Type in your email and we&apos;ll send you a link to reset your
            password
          </CardDescription>
        </CardHeader>

        <CardContent className="px-6 pb-6 md:px-8 md:pb-8">
          {success ? (
            <Alert className="rounded-[10px] border-green-200 bg-green-50 text-green-800">
              <CheckCircle2 className="text-green-600" />
              <AlertTitle className="text-green-800">
                Check your email
              </AlertTitle>
              <AlertDescription className="text-green-700">
                If you registered using your email and password, you will
                receive a password reset email shortly.
              </AlertDescription>
            </Alert>
          ) : (
            <form
              onSubmit={handleForgotPassword}
              className="flex flex-col gap-5"
            >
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
                  className={inputClassName}
                />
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
                {isLoading ? "Sending..." : "Send reset email"}
              </Button>
            </form>
          )}

          <p className="mt-6 text-center text-sm text-rc-gray-400">
            Remember your password?{" "}
            <Link
              href="/auth/login"
              className="font-semibold text-rc-navy underline-offset-4 transition-colors hover:text-rc-navy-light hover:underline"
            >
              Sign in
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

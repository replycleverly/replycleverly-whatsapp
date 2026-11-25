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
import { CheckCircle2, Eye, EyeOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/constants";
import Link from "next/link";

const inputClassName =
  "h-11 rounded-[10px] border-rc-gray-100 bg-rc-off-white pr-11 text-rc-navy placeholder:text-rc-gray-400 dark:bg-rc-off-white autofill:shadow-[inset_0_0_0_1000px_#f8fafc] autofill:[-webkit-text-fill-color:#0f1f3d] focus-visible:border-rc-navy/30 focus-visible:ring-rc-navy/20";

type FieldErrors = {
  password?: string;
  confirmPassword?: string;
};

export function UpdatePasswordForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  const validate = (): boolean => {
    const errors: FieldErrors = {};

    if (!password.trim()) {
      errors.password = "New password is required";
    } else if (password.length < MIN_PASSWORD_LENGTH) {
      errors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
    }

    if (!confirmPassword.trim()) {
      errors.confirmPassword = "Please confirm your new password";
    } else if (password !== confirmPassword) {
      errors.confirmPassword = "Passwords do not match";
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleUpdatePassword = async (
    e: React.SubmitEvent<HTMLFormElement>,
  ) => {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (!validate()) return;

    const supabase = createClient();
    setIsLoading(true);

    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      setSuccess(true);
      window.setTimeout(() => router.push("/dashboard"), 1200);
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
            Set a new password
          </CardTitle>
          <CardDescription className="text-sm text-rc-gray-600">
            Choose a strong password for your ReplyCleverly account
          </CardDescription>
        </CardHeader>

        <CardContent className="px-6 pb-6 md:px-8 md:pb-8">
          {success && (
            <Alert className="mb-5 rounded-[10px] border-green-200 bg-green-50 text-green-800">
              <CheckCircle2 className="text-green-600" />
              <AlertTitle className="text-green-800">
                Password updated
              </AlertTitle>
              <AlertDescription className="text-green-700">
                Your password has been saved. Redirecting you now…
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert
              variant="destructive"
              className="mb-5 rounded-[10px] border-red-200 bg-red-50 text-red-600 [&>svg]:text-red-600"
            >
              <AlertTitle>Could not update password</AlertTitle>
              <AlertDescription className="text-red-600/90">
                {error}
              </AlertDescription>
            </Alert>
          )}

          <form onSubmit={handleUpdatePassword} className="flex flex-col gap-5">
            <div className="grid gap-2">
              <Label htmlFor="password" className="text-rc-navy">
                New password
              </Label>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Enter your new password"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        password: undefined,
                      }));
                    }
                  }}
                  disabled={isLoading || success}
                  aria-invalid={!!fieldErrors.password}
                  aria-describedby={
                    fieldErrors.password ? "password-error" : undefined
                  }
                  className={cn(
                    inputClassName,
                    fieldErrors.password &&
                      "border-red-300 focus-visible:border-red-400 focus-visible:ring-red-200",
                  )}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={isLoading || success}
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
              {fieldErrors.password && (
                <p id="password-error" className="text-sm text-red-600">
                  {fieldErrors.password}
                </p>
              )}
              <p className="text-xs text-rc-gray-400">
                Must be at least {MIN_PASSWORD_LENGTH} characters
              </p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="confirm-password" className="text-rc-navy">
                Confirm new password
              </Label>
              <div className="relative">
                <Input
                  id="confirm-password"
                  name="confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Confirm your new password"
                  required
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (fieldErrors.confirmPassword) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        confirmPassword: undefined,
                      }));
                    }
                  }}
                  disabled={isLoading || success}
                  aria-invalid={!!fieldErrors.confirmPassword}
                  aria-describedby={
                    fieldErrors.confirmPassword
                      ? "confirm-password-error"
                      : undefined
                  }
                  className={cn(
                    inputClassName,
                    fieldErrors.confirmPassword &&
                      "border-red-300 focus-visible:border-red-400 focus-visible:ring-red-200",
                  )}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={isLoading || success}
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  className="absolute right-0 top-0 h-11 w-11 rounded-[10px] text-rc-gray-400 hover:bg-transparent hover:text-rc-navy"
                  aria-label={
                    showConfirmPassword ? "Hide password" : "Show password"
                  }
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden />
                  )}
                </Button>
              </div>
              {fieldErrors.confirmPassword && (
                <p id="confirm-password-error" className="text-sm text-red-600">
                  {fieldErrors.confirmPassword}
                </p>
              )}
            </div>

            <Button
              type="submit"
              disabled={isLoading || success}
              className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
            >
              {isLoading
                ? "Saving password..."
                : success
                  ? "Password saved"
                  : "Save new password"}
            </Button>
          </form>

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

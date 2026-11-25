import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AlertCircle, ArrowLeft, LifeBuoy, RotateCcw } from "lucide-react";
import Link from "next/link";

function decodeErrorParam(error: string | undefined): string | undefined {
  if (!error) return undefined;
  try {
    return decodeURIComponent(error.replace(/\+/g, " "));
  } catch {
    return error;
  }
}

function getErrorDisplay(error: string | undefined) {
  const raw = decodeErrorParam(error);

  if (!raw) {
    return {
      title: "Something went wrong",
      message:
        "We couldn't complete your request. Please try again, or contact support if the problem continues.",
      showDetail: false,
    };
  }

  const lower = raw.toLowerCase();

  if (
    raw === "Could not authenticate" ||
    lower.includes("could not authenticate")
  ) {
    return {
      title: "Sign-in didn't complete",
      message:
        "We couldn't verify your account. If you used Google or Microsoft, make sure your provider shares an email address with ReplyCleverly.",
      showDetail: true,
    };
  }

  if (
    lower.includes("email") &&
    (lower.includes("provider") || lower.includes("external"))
  ) {
    return {
      title: "Email address required",
      message:
        "Your sign-in provider didn't share an email we can use. Try another account, or sign in with email and password instead.",
      showDetail: true,
    };
  }

  if (lower.includes("token") || lower.includes("otp")) {
    return {
      title: "Link expired or invalid",
      message:
        "This link may have expired or already been used. Request a new confirmation email from the sign-in or sign-up page.",
      showDetail: true,
    };
  }

  return {
    title: "Something went wrong",
    message:
      "We ran into an unexpected problem while processing your request. Try again in a moment.",
    showDetail: true,
  };
}

export async function AuthErrorCard({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const rawError = decodeErrorParam(params?.error);
  const { title, message, showDetail } = getErrorDisplay(params?.error);

  return (
    <div
      className={cn(
        "w-full rounded-[20px] border border-rc-gray-100 bg-white p-6 shadow-[0_4px_32px_rgba(15,31,61,0.12)] md:p-8",
      )}
    >
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rc-yellow/20 ring-4 ring-rc-yellow/10">
          <AlertCircle
            className="h-7 w-7 text-rc-navy"
            strokeWidth={2}
            aria-hidden
          />
        </div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-rc-navy">
          {title}
        </h1>
        <p className="mt-3 max-w-sm text-sm leading-relaxed text-rc-gray-600">
          {message}
        </p>
      </div>

      {showDetail && rawError && (
        <p
          role="status"
          className="mb-6 rounded-[10px] border border-rc-gray-100 bg-rc-off-white px-3 py-2.5 text-center text-xs text-rc-gray-400"
        >
          <span className="font-medium text-rc-navy">Details: </span>
          {rawError}
        </p>
      )}

      <div className="flex flex-col gap-3">
        <Button
          asChild
          className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
        >
          <Link href="/auth/login">
            <RotateCcw aria-hidden />
            Try again
          </Link>
        </Button>

        <Button
          asChild
          variant="outline"
          className="h-11 w-full rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none transition-all hover:border-rc-navy/20 hover:bg-rc-off-white hover:text-rc-navy"
        >
          <Link href="/auth/login">
            <ArrowLeft aria-hidden />
            Back to login
          </Link>
        </Button>

        <Button
          asChild
          variant="ghost"
          className="h-11 w-full rounded-[10px] font-medium text-rc-gray-400 hover:bg-rc-off-white hover:text-rc-navy"
        >
          <Link href="/public/contact-us">
            <LifeBuoy aria-hidden />
            Contact support
          </Link>
        </Button>
      </div>

      <p className="mt-6 text-center text-sm text-rc-gray-400">
        New to ReplyCleverly?{" "}
        <Link
          href="/auth/sign-up"
          className="font-semibold text-rc-navy underline-offset-4 transition-colors hover:text-rc-navy-light hover:underline"
        >
          Create an account
        </Link>
      </p>
    </div>
  );
}

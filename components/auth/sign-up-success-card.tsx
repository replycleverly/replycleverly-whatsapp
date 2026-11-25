import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ArrowLeft, LogIn, MailCheck } from "lucide-react";
import Link from "next/link";

export function SignUpSuccessCard() {
  return (
    <Card className="w-full rounded-[20px] border-rc-gray-100 bg-white shadow-[0_4px_32px_rgba(15,31,61,0.12)]">
      <CardHeader className="space-y-4 px-6 pb-2 pt-6 text-center md:px-8 md:pt-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rc-yellow/20 ring-4 ring-rc-yellow/10">
          <MailCheck
            className="h-7 w-7 text-rc-navy"
            strokeWidth={2}
            aria-hidden
          />
        </div>
        <div className="space-y-2">
          <CardTitle className="font-display text-2xl font-extrabold tracking-tight text-rc-navy">
            Check your inbox
          </CardTitle>
          <CardDescription className="text-sm leading-relaxed text-rc-gray-600">
            We sent you a confirmation link. Open it to verify your email and
            finish setting up your ReplyCleverly account.
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 px-6 pb-6 md:px-8 md:pb-8">
        <Alert className="rounded-[10px] border-rc-gray-100 bg-rc-off-white text-rc-navy">
          <AlertDescription className="text-sm leading-relaxed text-rc-gray-400">
            After you confirm, return here and sign in with the email and
            password you used to register. If you don&apos;t see the message,
            check your spam or promotions folder.
          </AlertDescription>
        </Alert>

        <div className="flex flex-col gap-3">
          <Button
            asChild
            className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
          >
            <Link href="/auth/login">
              <LogIn aria-hidden />
              Go to login
            </Link>
          </Button>

          <Button
            asChild
            variant="outline"
            className="h-11 w-full rounded-[10px] border-rc-gray-100 bg-white font-medium text-rc-navy shadow-none transition-all hover:border-rc-navy/20 hover:bg-rc-off-white hover:text-rc-navy"
          >
            <Link href="/">
              <ArrowLeft aria-hidden />
              Return home
            </Link>
          </Button>
        </div>

        <p className="text-center text-sm text-rc-gray-400">
          Wrong email?{" "}
          <Link
            href="/auth/sign-up"
            className="font-semibold text-rc-navy underline-offset-4 transition-colors hover:text-rc-navy-light hover:underline"
          >
            Sign up again
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}

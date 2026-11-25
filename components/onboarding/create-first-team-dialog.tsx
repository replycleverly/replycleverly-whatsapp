"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SignOutLink } from "@/components/onboarding/sign-out-link";
import { createFirstTeam } from "@/lib/onboarding/actions";

const inputClassName =
  "h-11 rounded-[10px] border-rc-gray-100 bg-rc-off-white text-rc-navy placeholder:text-rc-gray-400 dark:bg-rc-off-white autofill:shadow-[inset_0_0_0_1000px_#f8fafc] autofill:[-webkit-text-fill-color:#0f1f3d] focus-visible:border-rc-navy/30 focus-visible:ring-rc-navy/20";

type CreateFirstTeamDialogProps = {
  displayName: string | null;
  email: string;
};

export function CreateFirstTeamDialog({
  displayName,
  email,
}: CreateFirstTeamDialogProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const firstName = (displayName || email).trim().split(/\s+/)[0];

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const result = await createFirstTeam(name);
    if (result.error) {
      setError(result.error);
      setIsSubmitting(false);
      return;
    }

    // The layout re-evaluates on refresh and, now that a team exists, renders
    // the real dashboard instead of this gate.
    router.refresh();
  }

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        className="rounded-[20px] border-rc-gray-100 bg-white sm:max-w-[420px]"
      >
        <DialogHeader className="text-center sm:text-center">
          <DialogTitle className="font-display text-xl font-extrabold tracking-tight text-rc-navy">
            Welcome, {firstName}
          </DialogTitle>
          <DialogDescription className="text-rc-gray-400">
            Let&apos;s set up your business — this is the name your team and
            customers will see.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <div className="grid gap-2">
            <Label htmlFor="first-team-name" className="text-rc-navy">
              Business name
            </Label>
            <Input
              id="first-team-name"
              name="name"
              type="text"
              autoComplete="organization"
              placeholder="Your business or company name"
              required
              maxLength={120}
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={isSubmitting}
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
            disabled={isSubmitting}
            className="h-11 w-full rounded-[10px] bg-rc-navy font-semibold text-white shadow-none hover:bg-rc-navy-light hover:shadow-[0_4px_16px_rgba(15,31,61,0.25)]"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Creating your business…
              </>
            ) : (
              "Continue"
            )}
          </Button>
        </form>

        {/* The dialog's overlay covers the gate's header link, so sign out has
            to live inside the dialog — otherwise an owner who can't create a
            business (or is in the wrong account) has no way off this screen. */}
        <div className="flex flex-col items-center gap-1 border-t border-rc-gray-100 pt-4">
          <p className="text-sm text-rc-gray-400">Signed in as {email}</p>
          <SignOutLink />
        </div>
      </DialogContent>
    </Dialog>
  );
}

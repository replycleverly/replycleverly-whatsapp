"use client";

import { ShieldAlert } from "lucide-react";

import { SignOutLink } from "@/components/onboarding/sign-out-link";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type BusinessSuspendedDialogProps = {
  /** Names of the suspended businesses, for the "which one" line. */
  businessNames: string[];
  email: string | null;
};

/**
 * Non-dismissible: no close button, Escape and outside clicks are swallowed,
 * and there is no action that clears it. The tenant cannot lift a platform
 * suspension from here, so an "OK" would only hand them an empty dashboard
 * with no explanation. Signing out, from inside the dialog, is the only way
 * past it.
 */
export function BusinessSuspendedDialog({
  businessNames,
  email,
}: BusinessSuspendedDialogProps) {
  const isSingle = businessNames.length === 1;

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        className="rounded-[20px] border-rc-gray-100 bg-white sm:max-w-[460px]"
      >
        <DialogHeader className="items-center text-center sm:text-center">
          <span
            className="mb-1 inline-flex size-12 items-center justify-center rounded-full bg-red-50 text-red-600"
            aria-hidden
          >
            <ShieldAlert className="size-6" />
          </span>
          <DialogTitle className="font-display text-xl font-extrabold tracking-tight text-rc-navy">
            {isSingle
              ? "Your business has been suspended"
              : "Your businesses have been suspended"}
          </DialogTitle>
          <DialogDescription className="text-rc-gray-400">
            {isSingle ? (
              <>
                <span className="font-medium text-rc-navy">
                  {businessNames[0]}
                </span>{" "}
                has been suspended by the administrator, so the dashboard is not
                available right now. Please contact the administrator to restore
                access.
              </>
            ) : (
              <>
                All of your businesses have been suspended by the administrator,
                so the dashboard is not available right now. Please contact the
                administrator to restore access.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {!isSingle && (
          <ul className="flex flex-col gap-1.5 rounded-[12px] border border-rc-gray-100 bg-rc-off-white px-4 py-3 text-sm text-rc-navy">
            {businessNames.map((name) => (
              <li key={name} className="font-medium">
                {name}
              </li>
            ))}
          </ul>
        )}

        <p className="text-center text-sm text-rc-gray-400">
          Your data has not been deleted. Everything is restored exactly as you
          left it once the suspension is lifted.
        </p>

        {/* The dialog sits above the page it replaces, so the gate's own header
            link is unreachable — sign out has to live inside the dialog or the
            only way out of this screen would be closing the browser. */}
        <div className="flex flex-col items-center gap-1 border-t border-rc-gray-100 pt-4">
          {email ? (
            <p className="text-sm text-rc-gray-400">Signed in as {email}</p>
          ) : null}
          <SignOutLink />
        </div>
      </DialogContent>
    </Dialog>
  );
}

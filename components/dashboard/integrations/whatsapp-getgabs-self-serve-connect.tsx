"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  disconnectGetgabsSelfServeAction,
  finishGetgabsSelfServeAction,
  getGetgabsAccountIdentityAction,
  getGetgabsSelfServeStateAction,
  startGetgabsSelfServeAction,
  type GetgabsSelfServeState,
} from "@/lib/channels/getgabs/self-serve";
import {
  validateCountryCode,
  validateMobile,
} from "@/lib/channels/getgabs/validation";

/**
 * Customer-driven WhatsApp onboarding through GetGabs, in three resumable
 * steps: sign up, finish Meta's signup in a new tab, then confirm so we
 * register the webhook. GetGabs emits no completion event for the Meta step,
 * so the customer confirms it themselves; if they confirm too early the server
 * says so and nothing is lost. Tokens and the Meta session stay on the server.
 */
export function WhatsAppGetgabsSelfServeConnect({ teamId }: { teamId: string }) {
  const router = useRouter();
  const [state, setState] = useState<GetgabsSelfServeState["state"] | null>(null);
  const [pending, startTransition] = useTransition();
  const [identity, setIdentity] = useState<{ name: string; email: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [countryCode, setCountryCode] = useState("");
  const [phone, setPhone] = useState("");

  useEffect(() => {
    let cancelled = false;
    getGetgabsSelfServeStateAction(teamId).then((result) => {
      if (cancelled) return;
      setState(result.ok ? result.state : "none");
    });
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  useEffect(() => {
    let cancelled = false;
    getGetgabsAccountIdentityAction(teamId).then((result) => {
      if (cancelled) return;
      if (result.ok) setIdentity({ name: result.name, email: result.email });
      else setError(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  function handleSignup() {
    // The same rules the server re-checks, so a typo costs no round trip.
    const problem =
      validateCountryCode(countryCode) ?? validateMobile(phone, countryCode);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await startGetgabsSelfServeAction(teamId, {
        countryCode,
        phone,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setState(result.state);
      toast.success("Account created. Next, finish the WhatsApp signup with Meta.");
    });
  }

  function handleOpenMeta() {
    // A real navigation in a new tab: the route authenticates, mints the
    // GetGabs session and redirects, so no session token reaches this page.
    window.open(
      `/api/integrations/getgabs/onboarding?team=${encodeURIComponent(teamId)}`,
      "_blank",
      "noopener,noreferrer",
    );
  }

  function handleFinish() {
    startTransition(async () => {
      const result = await finishGetgabsSelfServeAction(teamId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setState(result.state);
      toast.success("WhatsApp connected.");
      router.refresh();
    });
  }

  function handleStartOver() {
    startTransition(async () => {
      const result = await disconnectGetgabsSelfServeAction(teamId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setState("none");
      router.refresh();
    });
  }

  if (state === null) {
    return <p className="py-4 text-sm text-muted-foreground">Loading…</p>;
  }

  if (state === "connected") {
    return (
      <div className="rounded-[10px] border border-border p-3 text-sm">
        <p className="font-medium">WhatsApp connected</p>
        <p className="text-muted-foreground">
          Messages sent to your WhatsApp number now arrive in your inbox.
        </p>
      </div>
    );
  }

  if (state === "awaiting_waba") {
    return (
      <div className="grid gap-4 py-2">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
          <li>
            Open the WhatsApp signup and log in with Facebook to connect your
            business and number. It opens in a new tab.
          </li>
          <li>
            When Meta says you&apos;re done, come back here and confirm.
          </li>
        </ol>
        <Button
          variant="outline"
          onClick={handleOpenMeta}
          disabled={pending}
          className="rounded-[10px]"
        >
          Open WhatsApp signup
        </Button>
        <Button
          onClick={handleFinish}
          disabled={pending}
          className="rounded-[10px]"
        >
          {pending ? "Checking…" : "I've finished — connect WhatsApp"}
        </Button>
        <button
          type="button"
          onClick={handleStartOver}
          disabled={pending}
          className="justify-self-start text-xs text-muted-foreground underline underline-offset-2"
        >
          Start over with a different account
        </button>
      </div>
    );
  }

  return (
    <div className="grid gap-4 py-2">
      <p className="text-sm text-muted-foreground">
        Step 1 of 3: create your WhatsApp Business account. Then you&apos;ll
        log in with Facebook to link your number.
      </p>
      {identity && (
        <dl className="grid gap-1 rounded-[10px] border border-border p-3 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Business</dt>
            <dd className="truncate font-medium">{identity.name}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="truncate font-medium">{identity.email}</dd>
          </div>
        </dl>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="getgabs-mobile">Your mobile number</Label>
        <div className="flex gap-2">
          <div className="w-24 shrink-0">
            <Input
              id="getgabs-country-code"
              aria-label="Country code"
              inputMode="numeric"
              autoComplete="tel-country-code"
              placeholder="974"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              disabled={pending}
            />
          </div>
          <Input
            id="getgabs-mobile"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="1234 5678"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            disabled={pending}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Enter the country code without + or 00.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <Button
        onClick={handleSignup}
        disabled={pending || !identity}
        className="rounded-[10px]"
      >
        {pending ? "Creating account…" : "Create account"}
      </Button>
    </div>
  );
}

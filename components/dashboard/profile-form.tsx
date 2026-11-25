"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { updateMyProfileAction } from "@/lib/profile/actions";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { COUNTRIES } from "@/lib/data/countries";

type ProfileFormProps = {
  email: string;
  displayName: string | null;
  mobile: string | null;
};

const DEFAULT_DIAL_CODE = "+1";

/**
 * Parse a stored mobile value (e.g. "+974 5xxxxxxx" or "+9745xxxxxxx") back
 * into a dial code + local number. Falls back to the default dial code when
 * no leading "+<digits>" prefix is present.
 */
const DEFAULT_DIAL_ISO2 =
  COUNTRIES.find((c) => c.iso2 === "US")?.iso2 ?? COUNTRIES[0]?.iso2 ?? "US";

function dialCodeForIso2(iso2: string): string {
  return (
    COUNTRIES.find((c) => c.iso2 === iso2)?.dialCode ?? DEFAULT_DIAL_CODE
  );
}

/**
 * Parse a stored mobile value (e.g. "+974 5xxxxxxx" or "+9745xxxxxxx") back
 * into a country (iso2) + local number. Falls back to the default country when
 * no leading "+<digits>" prefix can be matched.
 */
function parseMobile(value: string | null): {
  iso2: string;
  number: string;
} {
  const raw = (value ?? "").trim();
  if (!raw) {
    return { iso2: DEFAULT_DIAL_ISO2, number: "" };
  }

  if (raw.startsWith("+")) {
    // Prefer a space-separated split first ("+974 5xxxxxxx").
    const spaceIdx = raw.indexOf(" ");
    if (spaceIdx > 0) {
      const candidate = raw.slice(0, spaceIdx);
      const match = COUNTRIES.find((c) => c.dialCode === candidate);
      if (match) {
        return { iso2: match.iso2, number: raw.slice(spaceIdx + 1).trim() };
      }
    }

    // Otherwise try the longest matching known dial code prefix.
    const sorted = [...COUNTRIES].sort(
      (a, b) => b.dialCode.length - a.dialCode.length,
    );
    for (const c of sorted) {
      if (raw.startsWith(c.dialCode)) {
        return { iso2: c.iso2, number: raw.slice(c.dialCode.length).trim() };
      }
    }
  }

  return { iso2: DEFAULT_DIAL_ISO2, number: raw };
}

export function ProfileForm({ email, displayName, mobile }: ProfileFormProps) {
  const parsedMobile = parseMobile(mobile);
  const [fullName, setFullName] = useState(displayName ?? "");
  const [dialIso2, setDialIso2] = useState(parsedMobile.iso2);
  const [mobileNumber, setMobileNumber] = useState(parsedMobile.number);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedNumber = mobileNumber.trim();
    const mobileValue = trimmedNumber
      ? `${dialCodeForIso2(dialIso2)} ${trimmedNumber}`
      : "";

    startTransition(async () => {
      const result = await updateMyProfileAction({
        displayName: fullName,
        mobile: mobileValue,
      });

      if ("error" in result) {
        toast.error(result.error);
        return;
      }

      toast.success(result.success);
    });
  }

  return (
    <Card className="dashboard-card">
      <CardHeader className="pb-4">
        <CardTitle className="font-display text-lg font-bold text-foreground">
          Your details
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Update your personal details.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="profile-full-name" className="text-foreground">
              Full name
            </Label>
            <Input
              id="profile-full-name"
              name="displayName"
              required
              maxLength={120}
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              disabled={isPending}
              className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="profile-email" className="text-foreground">
              Email
            </Label>
            <Input
              id="profile-email"
              name="email"
              type="email"
              value={email}
              readOnly
              disabled
              className="h-11 rounded-[10px] border-border bg-surface-hover text-muted-foreground shadow-none"
            />
            <p className="text-xs text-muted-foreground">
              Your email is linked to your account and cannot be changed here.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="profile-mobile" className="text-foreground">
              Mobile
            </Label>
            <div className="flex gap-2">
              <Select
                value={dialIso2}
                onValueChange={setDialIso2}
                disabled={isPending}
              >
                <SelectTrigger
                  aria-label="Country dial code"
                  className="h-11 data-[size=default]:h-11 w-[7.5rem] shrink-0 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
                >
                  <SelectValue>{dialCodeForIso2(dialIso2)}</SelectValue>
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {COUNTRIES.map((c) => (
                    <SelectItem key={c.iso2} value={c.iso2}>
                      {c.dialCode} {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                id="profile-mobile"
                name="mobile"
                type="tel"
                maxLength={30}
                value={mobileNumber}
                onChange={(event) => setMobileNumber(event.target.value)}
                disabled={isPending}
                placeholder="Phone number"
                className="h-11 flex-1 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button
              type="submit"
              disabled={isPending}
              className="rounded-[10px] dashboard-btn-primary"
            >
              {isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Saving…
                </>
              ) : (
                "Save"
              )}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

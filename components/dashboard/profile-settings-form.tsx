"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import {
  updateDisplayName,
  type UpdateDisplayNameState,
} from "@/lib/profile/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";

const initialState: UpdateDisplayNameState = {};

type ProfileSettingsFormProps = {
  initialDisplayName: string | null;
};

export function ProfileSettingsForm({
  initialDisplayName,
}: ProfileSettingsFormProps) {
  const [state, formAction, isPending] = useActionState(
    updateDisplayName,
    initialState,
  );

  useEffect(() => {
    if (state.success) {
      toast.success(state.success);
    }
  }, [state.success]);

  return (
    <form action={formAction} className="space-y-4">
      {state.error ? (
        <Alert
          variant="destructive"
          className="rounded-[10px] border-destructive/30 bg-destructive/5"
        >
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="displayName" className="text-foreground">
          Display name
        </Label>
        <Input
          id="displayName"
          name="displayName"
          type="text"
          defaultValue={initialDisplayName ?? ""}
          placeholder="How your name appears in ReplyCleverly"
          maxLength={80}
          disabled={isPending}
          className="h-11 rounded-[10px] border-border bg-card text-foreground shadow-none focus-visible:ring-ring/20"
          autoComplete="name"
        />
        <p className="text-xs text-muted-foreground">
          This is the name shown to others in ReplyCleverly.
        </p>
      </div>

      <Button
        type="submit"
        disabled={isPending}
        className="h-11 rounded-[10px] dashboard-btn-primary"
      >
        {isPending ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Saving…
          </>
        ) : (
          "Save display name"
        )}
      </Button>
    </form>
  );
}

"use client";

import { useState, useTransition } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { addTeamMember } from "@/lib/business/team-detail/actions";
import { addMemberSchema } from "@/lib/business/team-detail/schemas";
import type { TeamAuthMethod } from "@/lib/business/team-detail/types";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/constants";
import { cn } from "@/lib/utils";

type AddMemberDialogProps = {
  teamId: string;
  authMethod: TeamAuthMethod;
  roleOptions: Array<{ id: string; name: string }>;
  canAssignTeamAdmin: boolean;
  onMemberAdded?: () => void;
};

const passwordInputClassName =
  "rounded-[10px] border-border pr-11";

export function AddMemberDialog({
  teamId,
  authMethod,
  roleOptions,
  onMemberAdded,
}: AddMemberDialogProps) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [showPassword, setShowPassword] = useState(false);
  const [showRepeatPassword, setShowRepeatPassword] = useState(false);
  const [form, setForm] = useState({
    email: "",
    displayName: "",
    roleId: "",
    password: "",
    repeatPassword: "",
  });

  function resetForm() {
    setForm({
      email: "",
      displayName: "",
      roleId: "",
      password: "",
      repeatPassword: "",
    });
    setShowPassword(false);
    setShowRepeatPassword(false);
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      resetForm();
    }
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    const parsed = addMemberSchema.safeParse({
      email: form.email,
      displayName: form.displayName,
      roleId: form.roleId || null,
      isActive: true,
      isAdmin: false,
      authMethod,
      password: authMethod === "email" ? form.password : undefined,
      repeatPassword: authMethod === "email" ? form.repeatPassword : undefined,
    });

    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Invalid input.");
      return;
    }

    startTransition(async () => {
      const result = await addTeamMember(teamId, {
        ...form,
        isActive: true,
        isAdmin: false,
        authMethod,
        roleId: form.roleId || null,
      });

      if (result.error) {
        toast.error(result.error);
        return;
      }

      toast.success(result.success ?? "Member added.");
      resetForm();
      setOpen(false);
      onMemberAdded?.();
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button className="h-10 rounded-[10px] dashboard-btn-primary">
          Add member
        </Button>
      </DialogTrigger>
      <DialogContent className="rounded-[20px] border-border sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-foreground">
            Add team member
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {authMethod === "email"
              ? "Create a team-level member with email and password authentication."
              : "Create a team-level member for SSO authentication."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="member-email">Email</Label>
            <Input
              id="member-email"
              type="email"
              autoComplete="email"
              required
              value={form.email}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  email: event.target.value,
                }))
              }
              disabled={isPending}
              className="rounded-[10px] border-border"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="member-display-name">Display name</Label>
            <Input
              id="member-display-name"
              required
              value={form.displayName}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  displayName: event.target.value,
                }))
              }
              disabled={isPending}
              className="rounded-[10px] border-border"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="member-role">Role</Label>
            <Select
              value={form.roleId || undefined}
              onValueChange={(value) =>
                setForm((current) => ({ ...current, roleId: value }))
              }
              disabled={isPending || roleOptions.length === 0}
            >
              <SelectTrigger
                id="member-role"
                className="rounded-[10px] border-border"
              >
                <SelectValue placeholder="Select a role" />
              </SelectTrigger>
              <SelectContent className="rounded-[12px] border-border">
                {roleOptions.map((role) => (
                  <SelectItem key={role.id} value={role.id}>
                    {role.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {authMethod === "email" ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="member-password">Password</Label>
                <div className="relative">
                  <Input
                    id="member-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    value={form.password}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        password: event.target.value,
                      }))
                    }
                    disabled={isPending}
                    className={cn(passwordInputClassName)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={isPending}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-0 top-0 h-10 w-10 rounded-[10px] text-muted-foreground hover:bg-transparent hover:text-foreground"
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" aria-hidden />
                    ) : (
                      <Eye className="size-4" aria-hidden />
                    )}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Must be at least {MIN_PASSWORD_LENGTH} characters
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="member-repeat-password">Repeat password</Label>
                <div className="relative">
                  <Input
                    id="member-repeat-password"
                    type={showRepeatPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    value={form.repeatPassword}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        repeatPassword: event.target.value,
                      }))
                    }
                    disabled={isPending}
                    className={cn(passwordInputClassName)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={isPending}
                    onClick={() => setShowRepeatPassword((prev) => !prev)}
                    className="absolute right-0 top-0 h-10 w-10 rounded-[10px] text-muted-foreground hover:bg-transparent hover:text-foreground"
                    aria-label={
                      showRepeatPassword ? "Hide password" : "Show password"
                    }
                  >
                    {showRepeatPassword ? (
                      <EyeOff className="size-4" aria-hidden />
                    ) : (
                      <Eye className="size-4" aria-hidden />
                    )}
                  </Button>
                </div>
              </div>
            </>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={isPending}
              className="rounded-[10px] border-border"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isPending || roleOptions.length === 0}
              className="rounded-[10px] dashboard-btn-primary"
            >
              {isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Adding…
                </>
              ) : (
                "Add member"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

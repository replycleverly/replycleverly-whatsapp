"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Eye, EyeOff, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  getIdentityVerificationSecretAction,
  rotateIdentityVerificationSecretAction,
} from "@/lib/identity/actions";
import { useSelectedTeam } from "@/hooks/use-selected-team";

/**
 * Settings card for the widget's identity-verification secret (setUser).
 * The tenant's backend HMACs the logged-in user's id/email with this secret;
 * the widget passes the hash to ReplyCleverly.setUser and the chat worker
 * verifies it before trusting the identity.
 */
export function IdentityVerificationSection() {
  const { selectedTeamId } = useSelectedTeam();

  const [secret, setSecret] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRotating, setIsRotating] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (!selectedTeamId) return;
    let cancelled = false;
    setIsLoading(true);
    getIdentityVerificationSecretAction(selectedTeamId)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setSecret(result.secret);
        else toast.error(result.error);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTeamId]);

  const performRotate = useCallback(async () => {
    if (!selectedTeamId || isRotating) return;
    setIsRotating(true);
    const result = await rotateIdentityVerificationSecretAction(selectedTeamId);
    setIsRotating(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setSecret(result.secret);
    setRevealed(true);
    toast.success(
      secret ? "Identity secret rotated." : "Identity secret generated.",
    );
  }, [isRotating, secret, selectedTeamId]);

  const handleRotate = useCallback(() => {
    if (!selectedTeamId || isRotating) return;
    // Rotating an existing secret is disruptive — confirm first. Generating
    // the first secret is safe, so run it immediately.
    if (secret) {
      setConfirmOpen(true);
      return;
    }
    void performRotate();
  }, [isRotating, performRotate, secret, selectedTeamId]);

  const handleCopy = useCallback(async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }, [secret]);

  const snippet = `// On YOUR server (never in the browser):
const crypto = require("crypto");
const hash = crypto
  .createHmac("sha256", process.env.RC_IDENTITY_SECRET)
  .update(user.id) // or user.email when you have no stable id
  .digest("hex");

// In the page, after the widget script:
ReplyCleverly.setUser({
  userId: user.id,
  email: user.email,
  name: user.name,
  hash, // rendered server-side
});`;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4" />
          Identity verification
        </CardTitle>
        <CardDescription>
          Prove who your logged-in visitors are. Your backend signs the
          user&apos;s id or email with this secret; the widget&apos;s{" "}
          <code>setUser</code> call is only trusted when the signature matches.
          Without it, visitor-entered details are treated as unverified.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {isLoading ? (
            <span className="text-sm text-muted-foreground">Loading…</span>
          ) : secret ? (
            <>
              <code className="max-w-full overflow-x-auto rounded bg-muted px-2 py-1 font-mono text-xs">
                {revealed ? secret : `${secret.slice(0, 4)}…${secret.slice(-4)}`}
              </code>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setRevealed((v) => !v)}
              >
                {revealed ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </Button>
              <Button variant="ghost" size="sm" onClick={handleCopy}>
                {copied ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">
              No secret generated yet — identity verification is off.
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={handleRotate}
            disabled={isLoading || isRotating || !selectedTeamId}
          >
            <RefreshCw className="mr-1 h-4 w-4" />
            {secret ? "Rotate secret" : "Generate secret"}
          </Button>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium">How to use it</p>
          <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed">
            {snippet}
          </pre>
        </div>
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rotate identity secret?</AlertDialogTitle>
            <AlertDialogDescription>
              Rotating invalidates the current secret — every website using it
              must be updated with the new value.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRotating}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void performRotate().then(() => setConfirmOpen(false));
              }}
              disabled={isRotating}
            >
              {isRotating ? "Rotating…" : "Rotate secret"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

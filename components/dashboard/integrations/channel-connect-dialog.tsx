"use client";

import { useEffect, useState } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createChannelConnectionAction,
  deleteChannelConnectionAction,
  getChannelVerifyTokenStatusAction,
  saveChannelVerifyTokenAction,
  updateChannelConnectionAction,
} from "@/lib/channels/actions";
import {
  VERIFY_TOKEN_MAX_LENGTH,
  verifyTokenProblem,
} from "@/lib/channels/verify-token";
import { isOAuthAuthMode, type ChatChannelSpec } from "@/lib/channels/catalog";
import { resolveConnectionMode } from "@/lib/channels/connection-mode";
import { WhatsAppDualhookConnect } from "@/components/dashboard/integrations/whatsapp-dualhook-connect";
import { disconnectGetgabsSelfServeAction } from "@/lib/channels/getgabs/self-serve";
import { WhatsAppGetgabsSelfServeConnect } from "@/components/dashboard/integrations/whatsapp-getgabs-self-serve-connect";
import { WhatsAppContactSupport } from "@/components/dashboard/integrations/whatsapp-contact-support";
import { WhatsAppEmbeddedConnect } from "@/components/dashboard/integrations/whatsapp-embedded-connect";
import {
  CHANNEL_CREDENTIAL_VALUE_MAX,
  CHANNEL_DISPLAY_NAME_MAX,
  CHANNEL_EXTERNAL_ID_MAX,
} from "@/lib/channels/schemas";
import { ChannelOAuthConnect } from "@/components/dashboard/integrations/channel-oauth-connect";
import { TelegramConnect } from "@/components/dashboard/integrations/telegram-connect";
import type { ChannelConnectionStatus } from "@/lib/integrations/queries";
import { useSelectedTeam } from "@/hooks/use-selected-team";
import { useRouter } from "next/navigation";

/**
 * Connect / manage dialog for one chat channel. Credentials are written to
 * Supabase Vault by the server actions — this form never sees a saved token,
 * only the masked `…last4` placeholder. Leaving a credential blank on an
 * existing connection keeps the saved value.
 */

/**
 * Inbound webhooks are served by the chat worker, not the Next.js app. Where a
 * business registers the URL itself (WhatsApp) it carries the team id, so the
 * worker checks the handshake against that business's own verify token. The
 * dedicated base lets the webhook sit on its own host; unset, it falls back to
 * the worker base used everywhere else.
 */
function channelWebhookUrl(channelKey: string, teamId?: string | null): string {
  const base =
    process.env.NEXT_PUBLIC_CHANNEL_WEBHOOK_BASE_URL ||
    process.env.NEXT_PUBLIC_WEBSOCKET_URL ||
    "";
  const httpBase = base.startsWith("ws://")
    ? base.replace("ws://", "http://")
    : base.startsWith("wss://")
      ? base.replace("wss://", "https://")
      : base;
  const url = `${httpBase.replace(/\/$/, "")}/channels/${channelKey}`;
  return teamId ? `${url}/${teamId}` : url;
}

/** 256 bits of randomness, hex-encoded — a verify token nobody has to invent. */
function generateVerifyToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function copyToClipboard(value: string, what: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${what} copied.`);
  } catch {
    toast.error(
      `Couldn't copy the ${what.toLowerCase()}. Select and copy it by hand.`,
    );
  }
}

export function ChannelConnectDialog({
  spec,
  connection,
  open,
  onOpenChange,
}: {
  spec: ChatChannelSpec;
  connection: ChannelConnectionStatus | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { selectedTeamId } = useSelectedTeam();

  const [externalId, setExternalId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  // Verify token (WhatsApp): its own value, status and save, apart from the
  // connection form above — it can be saved before the connection exists.
  const [verifyToken, setVerifyToken] = useState("");
  const [savedTokenMask, setSavedTokenMask] = useState<string | null>(null);
  const [isSavingToken, setIsSavingToken] = useState(false);

  // Re-seed the form each time the dialog opens (fresh masks after a save).
  useEffect(() => {
    if (!open) return;
    setExternalId(connection?.externalId ?? "");
    setDisplayName(connection?.displayName ?? "");
    setCredentials({});
    setVerifyToken("");
  }, [open, connection]);

  useEffect(() => {
    if (!open || spec.key !== "whatsapp" || !selectedTeamId) return;
    let cancelled = false;
    void getChannelVerifyTokenStatusAction(selectedTeamId, spec.key).then(
      (result) => {
        if (!cancelled) {
          setSavedTokenMask(result.ok && result.saved ? result.mask : null);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, spec.key, selectedTeamId]);

  const isEdit = connection !== null;
  const busy = isSaving || isDeleting;

  // Which connect flow to render. A team that already has a connection is
  // managed the way it was onboarded (resolveConnectionMode), so switching the
  // catalog's auth_mode never changes how a connected team is handled. Only a
  // team with no connection follows the catalog row's auth_mode (carried on the
  // spec), and a mode this build has no branch for falls through to the manual
  // form below.
  const mode =
    (connection ? resolveConnectionMode(spec.key, connection) : null) ??
    spec.auth.mode;
  // The OAuth dialog needs the catalog's button copy; when the catalog has moved
  // off OAuth, an existing OAuth connection gets the disconnect-only panel.
  const catalogOAuth =
    isOAuthAuthMode(mode) && isOAuthAuthMode(spec.auth.mode) ? spec.auth : null;
  // An OAuth row whose catalog copy is blank (auth_config has no buttonLabel /
  // targetNoun) would render a label-less button and a "Connect a ." sentence.
  // For a team with nothing connected yet, fall back to the default
  // contact-support dialog instead. A connected team keeps its manage panel:
  // Reconnect / Disconnect don't depend on that copy.
  const oauthUnconfigured =
    catalogOAuth !== null &&
    connection === null &&
    (!catalogOAuth.buttonLabel.trim() || !catalogOAuth.targetNoun.trim());
  const oauth = oauthUnconfigured ? null : catalogOAuth;
  const oauthDisconnectOnly =
    isOAuthAuthMode(mode) && !oauth && connection !== null;
  const dualhook = mode === "dualhook";
  const getgabsSelfServe = mode === "getgabs_self_serve";
  const contactSupport = mode === "contact_support" || oauthUnconfigured;
  // Meta Embedded Signup is a WhatsApp flow; the mode name is shared with
  // other Meta channels' catalog rows, which this build has no popup for.
  const metaEmbedded = mode === "meta_embedded" && spec.key === "whatsapp";
  const telegramBusiness = mode === "telegram_business";
  // Manual WhatsApp: the business registers the webhook in its own Meta app.
  const whatsappWebhook = spec.key === "whatsapp";

  async function handleSave() {
    if (!selectedTeamId) return;
    setIsSaving(true);
    const result = isEdit
      ? await updateChannelConnectionAction(selectedTeamId, connection.id, {
          externalId,
          displayName,
          credentials,
        })
      : await createChannelConnectionAction(selectedTeamId, {
          channel: spec.key,
          externalId,
          displayName,
          credentials,
        });
    setIsSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    if (result.warning) {
      toast.warning(result.warning, { duration: 10_000 });
    } else {
      toast.success(
        isEdit ? `${spec.name} connection updated.` : `${spec.name} connected.`,
      );
    }
    onOpenChange(false);
    router.refresh();
  }

  async function handleSaveVerifyToken() {
    if (!selectedTeamId) return;
    const token = verifyToken.trim();
    const problem = verifyTokenProblem(token);
    if (problem) {
      toast.error(problem);
      return;
    }
    setIsSavingToken(true);
    const result = await saveChannelVerifyTokenAction(
      selectedTeamId,
      spec.key,
      token,
    );
    setIsSavingToken(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setSavedTokenMask(result.mask);
    toast.success(
      "Verify token saved. Copy it into your Meta webhook settings.",
    );
  }

  // Disconnect follows the connection's own onboarding mode: a GetGabs row has
  // its own teardown, every other row goes through the generic delete.
  async function handleDisconnect() {
    if (!selectedTeamId || !connection) return;
    setIsDeleting(true);
    const result = getgabsSelfServe
      ? await disconnectGetgabsSelfServeAction(selectedTeamId)
      : await deleteChannelConnectionAction(selectedTeamId, connection.id);
    setIsDeleting(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`${spec.name} disconnected.`);
    onOpenChange(false);
    router.refresh();
  }

  // Set up by our team on request (WhatsApp). The panel owns its own state, so
  // this dialog contributes only the chrome — none of the generic credential
  // form's save/disconnect applies.
  if (contactSupport) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{spec.name}</DialogTitle>
            <DialogDescription>
              Connect your {spec.name} number to start answering customers there.
            </DialogDescription>
          </DialogHeader>

          {selectedTeamId && spec.key === "whatsapp" && !oauthUnconfigured ? (
            <WhatsAppContactSupport
              teamId={selectedTeamId}
              connected={Boolean(connection?.isActive)}
              displayName={connection?.displayName ?? null}
            />
          ) : selectedTeamId ? (
            <p className="py-4 text-sm text-muted-foreground">
              {spec.name} isn&apos;t available to connect yourself yet. Please
              contact our support team and we&apos;ll set it up for you.
            </p>
          ) : (
            <p className="py-4 text-sm text-muted-foreground">
              Select a team to continue.
            </p>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="rounded-[10px] border-border"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (telegramBusiness) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {isEdit ? `Manage ${spec.name}` : `Connect ${spec.name}`}
            </DialogTitle>
            <DialogDescription>
              Let the AI answer your Telegram customers — through your own
              Telegram account, or through a bot of your own.
            </DialogDescription>
          </DialogHeader>

          {selectedTeamId ? (
            <TelegramConnect
              spec={spec}
              connection={connection}
              teamId={selectedTeamId}
              onConnected={() => {
                onOpenChange(false);
                router.refresh();
              }}
            />
          ) : (
            <p className="py-4 text-sm text-muted-foreground">
              Select a team to connect this channel.
            </p>
          )}

          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
            {isEdit ? (
              <Button
                variant="outline"
                onClick={handleDisconnect}
                disabled={busy}
                className="rounded-[10px] border-border text-[var(--danger)]"
              >
                {isDeleting ? "Disconnecting…" : "Disconnect"}
              </Button>
            ) : (
              <span />
            )}
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
              className="rounded-[10px] border-border"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (dualhook) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {isEdit ? `Manage ${spec.name}` : `Connect ${spec.name}`}
            </DialogTitle>
            <DialogDescription>
              Onboard WhatsApp in one step through Meta&apos;s secure sign-in.
              Nothing technical to paste — your number and messaging stay on
              your own WhatsApp Business account.
            </DialogDescription>
          </DialogHeader>

          {selectedTeamId ? (
            <WhatsAppDualhookConnect
              teamId={selectedTeamId}
              connection={connection}
            />
          ) : (
            <p className="py-4 text-sm text-muted-foreground">
              Select a team to connect this channel.
            </p>
          )}

          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
            {isEdit ? (
              <Button
                variant="outline"
                onClick={handleDisconnect}
                disabled={busy}
                className="rounded-[10px] border-border text-[var(--danger)]"
              >
                {isDeleting ? "Disconnecting…" : "Disconnect"}
              </Button>
            ) : (
              <span />
            )}
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
              className="rounded-[10px] border-border"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (metaEmbedded) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {isEdit ? `Manage ${spec.name}` : `Connect ${spec.name}`}
            </DialogTitle>
            <DialogDescription>
              Log in with Facebook and pick your WhatsApp number in Meta&apos;s
              secure window. Nothing technical to paste.
            </DialogDescription>
          </DialogHeader>

          {selectedTeamId ? (
            <WhatsAppEmbeddedConnect
              teamId={selectedTeamId}
              connection={connection}
            />
          ) : (
            <p className="py-4 text-sm text-muted-foreground">
              Select a team to connect this channel.
            </p>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="rounded-[10px] border-border"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (getgabsSelfServe) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {isEdit ? `Manage ${spec.name}` : `Connect ${spec.name}`}
            </DialogTitle>
            <DialogDescription>
              Create your WhatsApp Business account, then log in with Facebook
              to link your number. Nothing technical to paste.
            </DialogDescription>
          </DialogHeader>

          {selectedTeamId ? (
            <WhatsAppGetgabsSelfServeConnect teamId={selectedTeamId} />
          ) : (
            <p className="py-4 text-sm text-muted-foreground">
              Select a team to connect this channel.
            </p>
          )}

          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
            {isEdit ? (
              <Button
                variant="outline"
                onClick={handleDisconnect}
                disabled={busy}
                className="rounded-[10px] border-border text-[var(--danger)]"
              >
                {isDeleting ? "Disconnecting…" : "Disconnect"}
              </Button>
            ) : (
              <span />
            )}
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
              className="rounded-[10px] border-border"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (oauthDisconnectOnly) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Manage {spec.name}</DialogTitle>
            <DialogDescription>
              {connection?.displayName
                ? `${connection.displayName} is connected through ${spec.name} sign-in.`
                : `This account is connected through ${spec.name} sign-in.`}{" "}
              Disconnect it to connect a different account.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
            <Button
              variant="outline"
              onClick={handleDisconnect}
              disabled={busy}
              className="rounded-[10px] border-border text-[var(--danger)]"
            >
              {isDeleting ? "Disconnecting…" : "Disconnect"}
            </Button>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
              className="rounded-[10px] border-border"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (oauth) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {isEdit ? `Manage ${spec.name}` : `Connect ${spec.name}`}
            </DialogTitle>
            <DialogDescription>
              Sign in through {spec.name} to connect an account. Tokens are
              acquired and refreshed automatically — nothing to paste or renew.
            </DialogDescription>
          </DialogHeader>

          {spec.setupGuide && (
            <Alert>
              <AlertTitle>{spec.setupGuide.title}</AlertTitle>
              <AlertDescription>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  {spec.setupGuide.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </AlertDescription>
            </Alert>
          )}

          {selectedTeamId ? (
            <ChannelOAuthConnect
              spec={spec}
              oauth={oauth}
              connection={connection}
              teamId={selectedTeamId}
              onDone={() => {
                onOpenChange(false);
                router.refresh();
              }}
            />
          ) : (
            <p className="py-4 text-sm text-muted-foreground">
              Select a team to connect this channel.
            </p>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="rounded-[10px] border-border"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? `Manage ${spec.name}` : `Connect ${spec.name}`}
          </DialogTitle>
          <DialogDescription>
            Credentials are stored securely and never shown again after saving.
            {!whatsappWebhook && (
              <>
                {" "}
                Point the provider&apos;s webhook at{" "}
                <code>{channelWebhookUrl(spec.key)}</code>.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          {spec.setupGuide && (
            <Alert>
              <AlertTitle>{spec.setupGuide.title}</AlertTitle>
              <AlertDescription>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  {spec.setupGuide.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </AlertDescription>
            </Alert>
          )}
          {whatsappWebhook && (
            <div className="grid gap-2">
              <Label htmlFor="channel-whatsapp-webhook-url">Callback URL</Label>
              <div className="flex gap-2">
                <Input
                  id="channel-whatsapp-webhook-url"
                  readOnly
                  value={
                    selectedTeamId
                      ? channelWebhookUrl(spec.key, selectedTeamId)
                      : ""
                  }
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Copy callback URL"
                  disabled={!selectedTeamId}
                  onClick={() =>
                    selectedTeamId &&
                    copyToClipboard(
                      channelWebhookUrl(spec.key, selectedTeamId),
                      "Callback URL",
                    )
                  }
                >
                  <Copy className="size-4" />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Paste this as the callback URL in your Meta app&apos;s WhatsApp
                webhook settings, together with the verify token below.
              </p>
            </div>
          )}
          {whatsappWebhook && (
            <div className="grid gap-2 rounded-[10px] border border-border p-3">
              <Label htmlFor="channel-whatsapp-verifyToken">
                Webhook verify token
              </Label>
              <div className="flex gap-2">
                <Input
                  id="channel-whatsapp-verifyToken"
                  type={verifyToken ? "text" : "password"}
                  value={verifyToken}
                  onChange={(e) => setVerifyToken(e.target.value)}
                  placeholder={
                    savedTokenMask
                      ? `${savedTokenMask} (saved)`
                      : "Generate one, or paste your own"
                  }
                  maxLength={VERIFY_TOKEN_MAX_LENGTH}
                  autoComplete="off"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSavingToken}
                  onClick={() => setVerifyToken(generateVerifyToken())}
                >
                  <RefreshCw className="mr-2 size-4" />
                  Generate
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Copy verify token"
                  disabled={!verifyToken}
                  onClick={() => copyToClipboard(verifyToken, "Verify token")}
                >
                  <Copy className="size-4" />
                </Button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {savedTokenMask
                    ? `A token ending ${savedTokenMask} is saved. Saving a new one replaces it — update it in Meta too.`
                    : "No token saved yet. Save it before you register the URL in Meta."}
                </p>
                <Button
                  type="button"
                  onClick={handleSaveVerifyToken}
                  disabled={
                    isSavingToken ||
                    !selectedTeamId ||
                    verifyToken.trim() === ""
                  }
                  className="rounded-[10px]"
                >
                  {isSavingToken ? "Saving…" : "Save token"}
                </Button>
              </div>
              <Alert>
                <AlertTitle>Keep this token private</AlertTitle>
                <AlertDescription>
                  Copy it before you close this window — it is never shown
                  again. Anyone holding it can pass the webhook check for your
                  business. This saves the token only; your connection details
                  below are saved separately.
                </AlertDescription>
              </Alert>
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor={`channel-${spec.key}-external-id`}>
              {spec.externalIdLabel}
            </Label>
            <Input
              id={`channel-${spec.key}-external-id`}
              value={externalId}
              onChange={(e) => setExternalId(e.target.value)}
              placeholder={spec.externalIdPlaceholder}
              maxLength={CHANNEL_EXTERNAL_ID_MAX}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              {spec.externalIdHint}
            </p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor={`channel-${spec.key}-display-name`}>
              Display name (optional)
            </Label>
            <Input
              id={`channel-${spec.key}-display-name`}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Main support line"
              maxLength={CHANNEL_DISPLAY_NAME_MAX}
              autoComplete="off"
            />
          </div>

          {spec.fields
            .filter(
              (field) => !(whatsappWebhook && field.key === "verifyToken"),
            )
            .map((field) => {
              const savedMask = connection?.credentialsMasked[field.key];
              return (
                <div key={field.key} className="grid gap-2">
                  <Label htmlFor={`channel-${spec.key}-${field.key}`}>
                    {field.label}
                  </Label>
                  <Input
                    id={`channel-${spec.key}-${field.key}`}
                    type={field.secret ? "password" : "text"}
                    value={credentials[field.key] ?? ""}
                    onChange={(e) =>
                      setCredentials((current) => ({
                        ...current,
                        [field.key]: e.target.value,
                      }))
                    }
                    placeholder={
                      savedMask
                        ? `${savedMask} (saved — leave blank to keep)`
                        : field.placeholder
                    }
                    maxLength={CHANNEL_CREDENTIAL_VALUE_MAX}
                    autoComplete={field.secret ? "new-password" : "off"}
                  />
                </div>
              );
            })}
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
          {isEdit ? (
            <Button
              variant="outline"
              onClick={handleDisconnect}
              disabled={busy}
              className="rounded-[10px] border-border text-[var(--danger)]"
            >
              {isDeleting ? "Disconnecting…" : "Disconnect"}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
              className="rounded-[10px] border-border"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={busy || !selectedTeamId}
              className="rounded-[10px]"
            >
              {isSaving ? "Saving…" : isEdit ? "Save changes" : "Connect"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

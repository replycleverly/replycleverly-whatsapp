"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { ChatChannelSpec } from "@/lib/channels/catalog";
import {
  connectOwnTelegramBotAction,
  createTelegramLinkAction,
  getTelegramConnectStatusAction,
} from "@/lib/channels/telegram/actions";
import type { TelegramConnectState } from "@/lib/channels/telegram/connection";
import type { ChannelConnectionStatus } from "@/lib/integrations/queries";

/**
 * Telegram connect panel, rendered inside ChannelConnectDialog when the catalog
 * row's auth_mode is 'telegram_business'.
 *
 *  - "Your Telegram account" (default): a one-time t.me link to our shared bot,
 *    then Telegram's own Settings → Telegram Business → Chatbots. The chat
 *    worker creates the connection when Telegram reports it; this panel polls
 *    the status and closes itself once connected.
 *  - "Use your own bot": paste a BotFather token; the server checks it and
 *    registers the bot's webhook.
 *
 * Every refusal comes from the server actions; the disabled states here only
 * say up front what the server would answer.
 */

const STATUS_POLL_MS = 3000;

const STATUS_LINE: Record<TelegramConnectState, string> = {
  waiting_for_start: "Waiting for you to press Start in Telegram…",
  waiting_for_business:
    "Telegram account found. Now add the bot in Telegram Business → Chatbots…",
  connected: "Connected.",
  connected_without_reply:
    "Connected, but replies are off. Allow \"Reply to messages\" for the bot in Telegram.",
};

export function TelegramConnect({
  spec,
  connection,
  teamId,
  onConnected,
}: {
  spec: ChatChannelSpec;
  connection: ChannelConnectionStatus | null;
  teamId: string;
  onConnected: () => void;
}) {
  if (connection) {
    return <TelegramConnectionSummary connection={connection} teamId={teamId} />;
  }
  return (
    <TooltipProvider>
      <Tabs defaultValue="account" className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="account">Your Telegram account</TabsTrigger>
          <TabsTrigger value="own-bot">Use your own bot</TabsTrigger>
        </TabsList>
        <TabsContent value="account" className="pt-2">
          <BusinessAccountTab teamId={teamId} onConnected={onConnected} />
        </TabsContent>
        <TabsContent value="own-bot" className="pt-2">
          <OwnBotTab spec={spec} teamId={teamId} onConnected={onConnected} />
        </TabsContent>
      </Tabs>
    </TooltipProvider>
  );
}

function TelegramConnectionSummary({
  connection,
  teamId,
}: {
  connection: ChannelConnectionStatus;
  teamId: string;
}) {
  const isBusiness = connection.authProvider === "telegram_business";
  const [state, setState] = useState<TelegramConnectState | null>(null);

  useEffect(() => {
    if (!isBusiness) return;
    let cancelled = false;
    void getTelegramConnectStatusAction(teamId).then((result) => {
      if (!cancelled && result.ok) setState(result.state);
    });
    return () => {
      cancelled = true;
    };
  }, [isBusiness, teamId]);

  const name = connection.displayName ?? connection.externalId;
  return (
    <div className="grid gap-3 py-2 text-sm">
      <p>
        {isBusiness ? (
          <>
            Connected to the Telegram account <strong>{name}</strong>. The AI
            answers the chats you shared with the bot.
          </>
        ) : (
          <>
            Connected to your bot <strong>{name}</strong>.
          </>
        )}
      </p>
      {state === "connected_without_reply" && (
        <Alert>
          <AlertTitle>Replies are off</AlertTitle>
          <AlertDescription>
            In Telegram, open Settings → Telegram Business → Chatbots and allow
            &quot;Reply to messages&quot; so ReplyCleverly can answer.
          </AlertDescription>
        </Alert>
      )}
      {isBusiness && (
        <p className="text-xs text-muted-foreground">
          Disconnecting stops ReplyCleverly here. To remove the bot completely,
          also remove it in Telegram under Settings → Telegram Business →
          Chatbots.
        </p>
      )}
    </div>
  );
}

function BusinessAccountTab({
  teamId,
  onConnected,
}: {
  teamId: string;
  onConnected: () => void;
}) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(
    null,
  );
  const [linkError, setLinkError] = useState<string | null>(null);
  const [loadingLink, setLoadingLink] = useState(false);
  const [expired, setExpired] = useState(false);
  const [state, setState] = useState<TelegramConnectState>("waiting_for_start");
  // The dialog passes a fresh callback each render; keep the latest without
  // restarting the poll.
  const onConnectedRef = useRef(onConnected);
  useEffect(() => {
    onConnectedRef.current = onConnected;
  }, [onConnected]);

  const requestLink = useCallback(async () => {
    setLoadingLink(true);
    const result = await createTelegramLinkAction(teamId);
    setLoadingLink(false);
    if (!result.ok) {
      setLink(null);
      setLinkError(result.error);
      return;
    }
    setLinkError(null);
    setExpired(false);
    setLink({ url: result.url, expiresAt: result.expiresAt });
  }, [teamId]);

  useEffect(() => {
    void requestLink();
  }, [requestLink]);

  // Mark the link expired when its time is up; a new one is a click away.
  useEffect(() => {
    if (!link) return;
    const ms = new Date(link.expiresAt).getTime() - Date.now();
    const timer = setTimeout(() => setExpired(true), Math.max(ms, 0));
    return () => clearTimeout(timer);
  }, [link]);

  // Poll until Telegram has reported the connection.
  useEffect(() => {
    if (state === "connected" || state === "connected_without_reply") return;
    let cancelled = false;
    const timer = setInterval(async () => {
      const result = await getTelegramConnectStatusAction(teamId);
      if (cancelled || !result.ok) return;
      setState(result.state);
      if (result.state === "connected" || result.state === "connected_without_reply") {
        if (result.state === "connected") {
          toast.success("Telegram connected.");
        } else {
          toast.warning(STATUS_LINE.connected_without_reply, { duration: 10_000 });
        }
        onConnectedRef.current();
      }
    }, STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [state, teamId]);

  const openDisabledReason = linkError
    ? linkError
    : loadingLink || !link
      ? "Preparing your link…"
      : expired
        ? "This link has expired. Get a new one."
        : null;

  return (
    <div className="grid gap-4 py-2 text-sm">
      <Alert>
        <AlertTitle>Needs Telegram Premium</AlertTitle>
        <AlertDescription>
          Connecting a Telegram account uses Telegram Business, which is part of
          Telegram Premium. Without Premium, use your own bot instead.
        </AlertDescription>
      </Alert>

      <ol className="list-decimal space-y-2 pl-5">
        <li>
          Open Telegram with the button below and press <strong>Start</strong>.
        </li>
        <li>
          In Telegram, go to Settings → Telegram Business → Chatbots and add the
          bot.
        </li>
        <li>
          Choose which chats it can see and allow{" "}
          <strong>Reply to messages</strong>.
        </li>
      </ol>

      <p className="text-xs text-muted-foreground">
        The bot sees every chat you select in Telegram, including personal ones.
        The AI replies only within 24 hours of a customer&apos;s last message.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {openDisabledReason ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0}>
                <Button disabled className="rounded-[10px]">
                  Open Telegram
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{openDisabledReason}</TooltipContent>
          </Tooltip>
        ) : (
          <Button asChild className="rounded-[10px]">
            <a href={link!.url} target="_blank" rel="noopener noreferrer">
              Open Telegram
            </a>
          </Button>
        )}
        {(expired || linkError) && (
          <Button
            variant="outline"
            onClick={() => void requestLink()}
            disabled={loadingLink}
            className="rounded-[10px] border-border"
          >
            {loadingLink ? "Getting a link…" : "Get a new link"}
          </Button>
        )}
      </div>

      {linkError ? (
        <p className="text-xs text-[var(--danger)]">{linkError}</p>
      ) : (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {STATUS_LINE[state]}
        </p>
      )}
    </div>
  );
}

function OwnBotTab({
  spec,
  teamId,
  onConnected,
}: {
  spec: ChatChannelSpec;
  teamId: string;
  onConnected: () => void;
}) {
  const [botToken, setBotToken] = useState("");
  const [saving, setSaving] = useState(false);
  const tokenField = spec.fields.find((field) => field.key === "botToken");

  async function handleConnect() {
    setSaving(true);
    const result = await connectOwnTelegramBotAction(teamId, botToken);
    setSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    if (result.warning) {
      toast.warning(result.warning, { duration: 10_000 });
    } else {
      toast.success(`@${result.botUsername} connected.`);
    }
    onConnected();
  }

  const disabledReason = !botToken.trim()
    ? "Paste your bot token first."
    : null;

  return (
    <div className="grid gap-4 py-2 text-sm">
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
      <div className="grid gap-2">
        <Label htmlFor="telegram-own-bot-token">
          {tokenField?.label ?? "Bot token"}
        </Label>
        <Input
          id="telegram-own-bot-token"
          type="password"
          value={botToken}
          onChange={(e) => setBotToken(e.target.value)}
          placeholder={tokenField?.placeholder ?? "123456789:AAH…"}
          maxLength={200}
          autoComplete="new-password"
        />
        <p className="text-xs text-muted-foreground">
          Your customers will chat with this bot. We set it up for you — nothing
          else to configure.
        </p>
      </div>
      <div>
        {disabledReason || saving ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="inline-block">
                <Button disabled className="rounded-[10px]">
                  {saving ? "Connecting…" : "Connect bot"}
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{saving ? "Connecting…" : disabledReason}</TooltipContent>
          </Tooltip>
        ) : (
          <Button onClick={() => void handleConnect()} className="rounded-[10px]">
            Connect bot
          </Button>
        )}
      </div>
    </div>
  );
}

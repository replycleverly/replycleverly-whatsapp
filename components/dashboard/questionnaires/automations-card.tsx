"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ChevronDown,
  Loader2,
  Mail,
  MessageSquare,
  Send,
} from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  fetchQuestionnaireAutomations,
  saveQuestionnaireAutomation,
} from "@/lib/questionnaires/actions";
import {
  AUTOMATION_LIMITS,
  DEFAULT_CHAT_MESSAGE,
  DEFAULT_EMAIL_MESSAGE,
  DEFAULT_EMAIL_SUBJECT,
  type AutomationTrigger,
} from "@/lib/questionnaires/definitions";
import { MANAGE_DENIED_MESSAGE } from "@/lib/questionnaires/messages";
import type {
  QuestionnaireAutomationView,
  QuestionnaireAutomationsData,
  QuestionnaireGateView,
  QuestionnairePageError,
} from "@/lib/questionnaires/types";

const NONE = "__none__";

const COPY: Record<
  AutomationTrigger,
  {
    title: string;
    description: string;
    icon: typeof Mail;
    tone: string;
  }
> = {
  conversation_resolved: {
    title: "After a chat ends",
    description:
      "Sent in the chat when the conversation is resolved. Once per conversation.",
    icon: MessageSquare,
    tone: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  },
  ticket_closed: {
    title: "After a ticket closes",
    description:
      "Emailed to the customer when the ticket is closed. Once per ticket, and it needs their email address.",
    icon: Mail,
    tone: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300",
  },
};

function isError(
  data: QuestionnaireAutomationsData | QuestionnairePageError,
): data is QuestionnairePageError {
  return "message" in data;
}

/**
 * "Send automatically" — the two per-business automations. Each row saves on
 * its own: flipping the switch saves immediately, while the questionnaire
 * choice and the wording are saved with the row's Save button.
 */
export function AutomationsCard({
  teamId,
  gate,
  refreshKey,
}: {
  teamId: string;
  gate: QuestionnaireGateView;
  /** Bumped by the parent after anything that changes which are published. */
  refreshKey: number;
}) {
  const [data, setData] = useState<
    QuestionnaireAutomationsData | QuestionnairePageError | null
  >(null);

  const load = useCallback(async () => {
    setData(await fetchQuestionnaireAutomations(teamId));
  }, [teamId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!data) {
    return <Skeleton className="h-64 w-full" />;
  }
  if (isError(data)) {
    return null;
  }

  return (
    <Card className="space-y-5 p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Send className="h-5 w-5" aria-hidden />
        </span>
        <div className="space-y-0.5">
          <h2 className="text-base font-semibold">Send automatically</h2>
          <p className="text-sm text-muted-foreground">
            Ask customers for feedback without lifting a finger. Every send is a
            personal link, so the answer is tied to that chat or ticket.
          </p>
        </div>
      </div>

      {!gate.allowed && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            Nothing is sent right now. {gate.reason}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {data.automations.map((automation) => (
          <AutomationRow
            key={automation.trigger}
            teamId={teamId}
            automation={automation}
            options={data.options}
            canManage={data.canManage}
            emailReady={data.emailReady}
            onSaved={load}
          />
        ))}
      </div>
    </Card>
  );
}

function AutomationRow({
  teamId,
  automation,
  options,
  canManage,
  emailReady,
  onSaved,
}: {
  teamId: string;
  automation: QuestionnaireAutomationView;
  options: Array<{ id: string; title: string }>;
  canManage: boolean;
  emailReady: boolean;
  onSaved: () => Promise<void>;
}) {
  const copy = COPY[automation.trigger];
  const isEmail = automation.trigger === "ticket_closed";
  const [questionnaireId, setQuestionnaireId] = useState(
    automation.questionnaireId ?? "",
  );
  const [message, setMessage] = useState(automation.message ?? "");
  const [subject, setSubject] = useState(automation.subject ?? "");
  const [pending, startTransition] = useTransition();

  // Adopt the server's values after every reload.
  useEffect(() => {
    setQuestionnaireId(automation.questionnaireId ?? "");
    setMessage(automation.message ?? "");
    setSubject(automation.subject ?? "");
  }, [automation]);

  const dirty =
    questionnaireId !== (automation.questionnaireId ?? "") ||
    message !== (automation.message ?? "") ||
    subject !== (automation.subject ?? "");

  const save = (isEnabled: boolean) => {
    startTransition(async () => {
      const result = await saveQuestionnaireAutomation(
        teamId,
        automation.trigger,
        {
          isEnabled,
          questionnaireId: questionnaireId || null,
          message,
          subject,
        },
      );
      if (result.error) {
        toast.error(result.error);
        return;
      }
      if (result.success) toast.success(result.success);
      await onSaved();
    });
  };

  // The chosen questionnaire may have been closed since; keep it visible in
  // the picker so the warning below makes sense.
  const choices =
    automation.questionnaireId &&
    automation.questionnaireTitle &&
    !options.some((o) => o.id === automation.questionnaireId)
      ? [
          ...options,
          {
            id: automation.questionnaireId,
            title: `${automation.questionnaireTitle} (not accepting responses)`,
          },
        ]
      : options;

  const switchBlockedReason = !canManage
    ? MANAGE_DENIED_MESSAGE
    : !automation.isEnabled && !questionnaireId
      ? "Choose which questionnaire to send first."
      : null;

  const Icon = copy.icon;
  const [customize, setCustomize] = useState(false);

  return (
    <div
      className={cn(
        "flex flex-col gap-4 rounded-2xl border p-4 transition-colors",
        automation.isEnabled ? "border-primary/40 bg-primary/[0.03]" : "bg-card",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 gap-3">
          <span
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
              copy.tone,
            )}
            aria-hidden
          >
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-semibold">{copy.title}</p>
            <p className="text-sm text-muted-foreground">{copy.description}</p>
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={switchBlockedReason ? 0 : undefined}>
              <Switch
                checked={automation.isEnabled}
                disabled={Boolean(switchBlockedReason) || pending}
                aria-label={copy.title}
                onCheckedChange={(checked) => save(checked)}
              />
            </span>
          </TooltipTrigger>
          {switchBlockedReason && (
            <TooltipContent className="max-w-xs">
              {switchBlockedReason}
            </TooltipContent>
          )}
        </Tooltip>
      </div>

      {automation.isEnabled && !automation.questionnairePublished && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          The chosen questionnaire isn&apos;t accepting responses, so nothing is
          being sent. Publish it again or choose another.
        </p>
      )}
      {isEmail && automation.isEnabled && !emailReady && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          Email isn&apos;t set up for this business, so nothing is being sent.{" "}
          <Link
            href="/dashboard/settings/integrations"
            className="underline underline-offset-4"
          >
            Set up your email server
          </Link>
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor={`${automation.trigger}-questionnaire`}>
          Questionnaire to send
        </Label>
        <Select
          value={questionnaireId || NONE}
          disabled={!canManage || pending}
          onValueChange={(value) =>
            setQuestionnaireId(value === NONE ? "" : value)
          }
        >
          <SelectTrigger
            id={`${automation.trigger}-questionnaire`}
            className="w-full"
          >
            <SelectValue placeholder="Choose a questionnaire" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>None</SelectItem>
            {choices.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {options.length === 0 && (
          <p className="text-xs text-muted-foreground">
            Publish a questionnaire to choose it here.
          </p>
        )}
      </div>

      <Collapsible open={customize} onOpenChange={setCustomize}>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2 h-8 gap-1.5 px-2 text-muted-foreground"
          >
            <ChevronDown
              className={cn("h-4 w-4 transition-transform", customize && "rotate-180")}
            />
            Customize the message
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-3">
          {isEmail && (
            <div className="space-y-2">
              <Label htmlFor={`${automation.trigger}-subject`}>Email subject</Label>
              <Input
                id={`${automation.trigger}-subject`}
                value={subject}
                maxLength={AUTOMATION_LIMITS.subjectMax}
                placeholder={DEFAULT_EMAIL_SUBJECT}
                disabled={!canManage || pending}
                onChange={(event) => setSubject(event.target.value)}
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor={`${automation.trigger}-message`}>
              {isEmail ? "Email message" : "Chat message"}
            </Label>
            <Textarea
              id={`${automation.trigger}-message`}
              rows={3}
              value={message}
              maxLength={AUTOMATION_LIMITS.messageMax}
              placeholder={isEmail ? DEFAULT_EMAIL_MESSAGE : DEFAULT_CHAT_MESSAGE}
              disabled={!canManage || pending}
              onChange={(event) => setMessage(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              The personal link is added after your message
              {isEmail ? " as a button" : ""}. Leave it empty to use ours. You
              can use <code>{"{customer_name}"}</code>,{" "}
              <code>{"{business_name}"}</code>, <code>{"{questionnaire}"}</code>
              {isEmail && (
                <>
                  {" "}and <code>{"{ticket_id}"}</code>
                </>
              )}
              .
            </p>
          </div>
        </CollapsibleContent>
      </Collapsible>

      {canManage && (
        <div className="mt-auto flex justify-end">
          <Button
            size="sm"
            disabled={!dirty || pending}
            onClick={() => save(automation.isEnabled)}
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save changes
          </Button>
        </div>
      )}
    </div>
  );
}

"use client";

import { MessageCircle, Send } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PreviewTheme } from "@/lib/ai-agent/types";
import { cn } from "@/lib/utils";

function getBotInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    return "AI";
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  }

  return trimmed.slice(0, 2).toUpperCase();
}

type ChatWidgetPreviewProps = {
  businessName: string;
  welcomeMessage: string;
  quickQuestions: string[];
  previewTheme: PreviewTheme;
  onPreviewThemeChange: (theme: PreviewTheme) => void;
  className?: string;
};

export function ChatWidgetPreview({
  businessName,
  welcomeMessage,
  quickQuestions,
  previewTheme,
  onPreviewThemeChange,
  className,
}: ChatWidgetPreviewProps) {
  const botDisplayName = businessName.trim() || "Support Agent";
  const botInitials = getBotInitials(botDisplayName);

  return (
    <Card className={cn("dashboard-card flex h-full flex-col", className)}>
      <CardHeader className="border-b border-border pb-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="font-display text-base font-bold text-foreground">
              Live Chat Widget Preview
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Preview how your widget appears to visitors.
            </p>
          </div>
          <div className="flex rounded-[10px] border border-border bg-muted p-0.5">
            {(["light", "dark"] as const).map((theme) => (
              <Button
                key={theme}
                type="button"
                size="xs"
                variant={previewTheme === theme ? "secondary" : "ghost"}
                className="h-7 rounded-[8px] px-2.5 text-[11px] capitalize"
                onClick={() => onPreviewThemeChange(theme)}
              >
                {theme}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col p-4">
        <div className="flex flex-1 flex-col overflow-hidden rounded-[16px] border border-slate-200 bg-white text-slate-900 shadow-sm">
          <div className="flex items-center justify-between gap-2 border-b border-primary/30 bg-primary px-4 py-3 text-primary-foreground">
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold">
                {welcomeMessage || "Your Business"}
              </p>
              <div className="mt-1 flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-emerald-400" aria-hidden />
                <span className="text-[11px] text-primary-foreground/80">
                  Online
                </span>
              </div>
            </div>
            <Badge
              variant="secondary"
              className="shrink-0 bg-white/20 text-[10px] text-primary-foreground"
            >
              AI Agent
            </Badge>
          </div>

          <div className="flex flex-1 flex-col gap-3 overflow-y-auto bg-slate-50 p-4">
            <div className="flex max-w-[92%] gap-2.5">
              <div
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold tracking-tight text-primary"
                aria-hidden
              >
                {botInitials}
              </div>
              <div className="min-w-0 space-y-1.5">
                <div className="rounded-[14px] rounded-tl-sm border border-slate-200 bg-white px-3 py-2.5 text-sm leading-relaxed text-slate-900 shadow-sm">
                  <p>Hi! How can I help you today?</p>
                </div>
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-0.5">
                  <span className="truncate text-[11px] font-medium text-slate-500">
                    {botDisplayName}
                  </span>
                  <span className="text-[10px] text-slate-400">now</span>
                </div>
              </div>
            </div>

            {quickQuestions.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {quickQuestions.map((question) => (
                  <button
                    key={question}
                    type="button"
                    className="rounded-full border border-primary/30 bg-white px-3 py-1.5 text-xs text-primary transition-colors hover:bg-primary/5"
                  >
                    {question}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2 border-t border-slate-200 bg-white p-3">
            <div className="flex flex-1 items-center gap-2 rounded-[12px] border border-slate-200 bg-slate-50 px-3 py-2">
              <MessageCircle className="size-4 shrink-0 text-slate-400" />
              <span className="text-xs text-slate-400">Type a message...</span>
            </div>
            <Button
              type="button"
              size="icon-sm"
              className="shrink-0 rounded-[10px]"
              aria-label="Send message"
            >
              <Send className="size-4" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bot, Check, Pencil, Star, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { ReviewRow } from "@/lib/db/schema";
import {
  approveReviewReplyAction,
  rejectReviewReplyAction,
} from "@/lib/reviews/reply-approval-actions";

function Stars({ rating }: { rating: number | null }) {
  const n = rating ?? 0;
  return (
    <span className="inline-flex">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`size-4 ${
            i <= n ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/40"
          }`}
        />
      ))}
    </span>
  );
}

export function ReviewApprovalCard({ review }: { review: ReviewRow }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(review.replyDraft ?? "");

  function approve(editedText?: string) {
    startTransition(async () => {
      const result = await approveReviewReplyAction(review.id, editedText);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Reply approved and posted.");
      router.refresh();
    });
  }

  function reject() {
    startTransition(async () => {
      const result = await rejectReviewReplyAction(review.id);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Reply rejected.");
      router.refresh();
    });
  }

  return (
    <Card className="border-primary/40 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-medium">
              {review.authorName ?? "Anonymous"}
            </span>
            <Badge variant="secondary">
              {review.source.charAt(0) + review.source.slice(1).toLowerCase()}
            </Badge>
            <Badge className="gap-1 bg-amber-500 text-white hover:bg-amber-500">
              Needs approval
            </Badge>
          </div>
          <Stars rating={review.rating} />
        </div>
        <span className="text-xs text-muted-foreground">
          {review.reviewedAt
            ? new Date(review.reviewedAt).toLocaleDateString()
            : ""}
        </span>
      </div>

      {review.title ? (
        <div className="mt-2 font-medium">{review.title}</div>
      ) : null}
      {review.body ? (
        <p className="mt-1 text-sm text-muted-foreground">{review.body}</p>
      ) : null}

      <div className="mt-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-primary">
          <Bot className="size-3.5" />
          AI suggested reply
          {review.aiConfidence != null ? (
            <span className="text-muted-foreground">
              · confidence {Math.round(Number(review.aiConfidence) * 100)}%
            </span>
          ) : null}
        </div>
        {isEditing ? (
          <Textarea
            rows={4}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="dashboard-input"
          />
        ) : (
          <p className="whitespace-pre-wrap text-sm">{review.replyDraft}</p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {isEditing ? (
          <>
            <Button
              size="sm"
              onClick={() => approve(draft)}
              disabled={isPending || !draft.trim()}
            >
              <Check className="size-4" /> Approve edited
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setIsEditing(false);
                setDraft(review.replyDraft ?? "");
              }}
              disabled={isPending}
            >
              Cancel edit
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" onClick={() => approve()} disabled={isPending}>
              <Check className="size-4" /> Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsEditing(true)}
              disabled={isPending}
            >
              <Pencil className="size-4" /> Edit
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={reject}
              disabled={isPending}
              className="text-destructive hover:text-destructive"
            >
              <X className="size-4" /> Reject
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

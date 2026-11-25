"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Star,
  MessageSquareReply,
  Plug,
  ClipboardCheck,
  Bot,
  MapPin,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ReviewRow, ReviewSourceRow } from "@/lib/db/schema";
import type { ReviewSourceFilter, ReviewStats } from "@/lib/reviews/queries";
import {
  replyToReviewAction,
  connectReviewSourceAction,
  disconnectReviewSourceAction,
  selectGoogleLocationAction,
  syncReviewsAction,
} from "@/lib/reviews/actions";
import { generateReviewReplyAction } from "@/lib/reviews/reply-approval-actions";
import { ReviewApprovalCard } from "@/components/dashboard/reviews/review-approval-card";
import { GoogleReviewsConnect } from "@/components/dashboard/reviews/google-reviews-connect";

type Source =
  | "GOOGLE"
  | "YELP"
  | "TRIPADVISOR"
  | "TRUSTPILOT"
  | "BOOKING"
  | "AIRBNB"
  | "FACEBOOK"
  | "CUSTOM"
  | "OTHER";

/** Sources with a real integration — always offered for filtering/connecting. */
const INTEGRATED_SOURCES: Source[] = [
  "GOOGLE",
  "TRUSTPILOT",
  "BOOKING",
  "YELP",
  "TRIPADVISOR",
  "AIRBNB",
];

/** Manual-only containers (no provider integration). */
const MANUAL_SOURCES: Source[] = ["CUSTOM", "FACEBOOK", "OTHER"];

const SOURCE_LABELS: Record<Source, string> = {
  GOOGLE: "Google",
  TRUSTPILOT: "Trustpilot",
  BOOKING: "Booking.com",
  YELP: "Yelp",
  TRIPADVISOR: "TripAdvisor",
  AIRBNB: "Airbnb",
  FACEBOOK: "Facebook",
  CUSTOM: "Custom",
  OTHER: "Other",
};

function sourceLabel(s: string): string {
  return SOURCE_LABELS[s as Source] ?? s.charAt(0) + s.slice(1).toLowerCase();
}

type Props = {
  reviews: ReviewRow[];
  sources: ReviewSourceRow[];
  stats: ReviewStats;
  activeSource: ReviewSourceFilter;
  pendingApproval: ReviewRow[];
  /** True when any connected source has a live sync integration. */
  canSyncNow: boolean;
  /** Result of the Google OAuth redirect (`?google=…&reason=…`), if any. */
  googleCallback: { status: string; reason: string | null } | null;
};

type GoogleLocation = { name: string; title: string };

/** User-facing copy for the `reason` codes set by the OAuth routes. */
const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  not_configured:
    "Google reviews are not configured on the server — add the OAuth client credentials first.",
  not_authorized: "You don't have permission to connect Google reviews.",
  consent_denied: "Google connection was cancelled.",
  invalid_state: "The Google sign-in expired — please try again.",
  no_refresh_token:
    "Google did not grant offline access — remove the app at myaccount.google.com/permissions and try again.",
  no_locations: "No Google Business Profile locations found on that account.",
  exchange_failed: "Connecting to Google failed — please try again.",
};

function googleLocationsFrom(source: ReviewSourceRow | null): GoogleLocation[] {
  const config = source?.config as
    | { availableLocations?: Array<{ name?: string; title?: string }> }
    | null
    | undefined;
  return (config?.availableLocations ?? [])
    .filter((l): l is { name: string; title?: string } => Boolean(l?.name))
    .map((l) => ({ name: l.name, title: l.title ?? l.name }));
}

function Stars({ rating }: { rating: number | null }) {
  const n = rating ?? 0;
  return (
    <span className="inline-flex">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`size-4 ${i <= n ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/40"}`}
        />
      ))}
    </span>
  );
}

export function ReviewsPageContent({
  reviews,
  sources,
  stats,
  activeSource,
  pendingApproval,
  canSyncNow,
  googleCallback,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [replyFor, setReplyFor] = useState<ReviewRow | null>(null);
  const [replyText, setReplyText] = useState("");
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectSource, setConnectSource] = useState<Source>("GOOGLE");
  const [accountRef, setAccountRef] = useState("");
  const [view, setView] = useState<"all" | "approval">("all");
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [locationOpen, setLocationOpen] = useState(false);
  const [locationDraft, setLocationDraft] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const connectedMap = new Map(sources.map((s) => [s.source, s.isConnected]));

  const googleSource = sources.find((s) => s.source === "GOOGLE") ?? null;
  const googleConnected = Boolean(googleSource?.isConnected);
  const googleLocations = googleLocationsFrom(googleSource);
  const googleNeedsLocation =
    googleConnected && !googleSource?.externalAccountRef;

  // Show the OAuth redirect outcome exactly once, then clean the URL.
  const handledCallback = useRef(false);
  useEffect(() => {
    if (!googleCallback || handledCallback.current) return;
    handledCallback.current = true;
    if (googleCallback.status === "connected") {
      toast.success("Google connected — importing your reviews…");
    } else if (googleCallback.status === "choose_location") {
      toast.success("Google connected — choose a business location.");
      setLocationOpen(true);
    } else {
      toast.error(
        GOOGLE_ERROR_MESSAGES[googleCallback.reason ?? ""] ??
          "Connecting Google reviews failed.",
      );
    }
    router.replace("/dashboard/reviews", { scroll: false });
  }, [googleCallback, router]);

  function syncNow() {
    setIsSyncing(true);
    startTransition(async () => {
      const result = await syncReviewsAction();
      setIsSyncing(false);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success(`Synced ${result.synced} reviews.`);
      router.refresh();
    });
  }

  function saveLocation() {
    if (!locationDraft) return;
    startTransition(async () => {
      const result = await selectGoogleLocationAction(locationDraft);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setLocationOpen(false);
      toast.success("Location saved — importing your reviews…");
      router.refresh();
    });
  }

  function generateReply(id: string) {
    setGeneratingId(id);
    startTransition(async () => {
      const result = await generateReviewReplyAction(id);
      setGeneratingId(null);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      if (result.status === "PENDING_APPROVAL") {
        toast.success(result.message);
        setView("approval");
      } else {
        toast.success(result.message);
      }
      router.refresh();
    });
  }

  function go(s: ReviewSourceFilter) {
    router.push(s === "ALL" ? "/dashboard/reviews" : `/dashboard/reviews?source=${s}`);
  }

  function submitReply() {
    if (!replyFor || !replyText.trim()) return;
    const id = replyFor.id;
    startTransition(async () => {
      const result = await replyToReviewAction(id, replyText);
      if ("error" in result) {
        // Keep the dialog open so the text isn't lost.
        toast.error(result.error);
        return;
      }
      setReplyFor(null);
      setReplyText("");
      router.refresh();
    });
  }

  function saveConnection() {
    startTransition(async () => {
      const result = await connectReviewSourceAction({
        source: connectSource,
        externalAccountRef: accountRef || null,
      });
      if ("error" in result) {
        // Keep the dialog open so the entered reference isn't lost.
        toast.error(result.error);
        return;
      }
      setConnectOpen(false);
      setAccountRef("");
      toast.success(`${sourceLabel(connectSource)} connected.`);
      router.refresh();
    });
  }

  function disconnect(s: Source) {
    startTransition(async () => {
      const result = await disconnectReviewSourceAction(s);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success(`${sourceLabel(s)} disconnected.`);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Review Inbox</h1>
          <p className="text-sm text-muted-foreground">
            Reviews from Google, Trustpilot, Booking.com, Yelp, TripAdvisor and
            more — in one place.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {googleNeedsLocation ? (
            <Button variant="outline" onClick={() => setLocationOpen(true)}>
              <MapPin className="size-4" /> Choose Google location
            </Button>
          ) : null}
          {canSyncNow ? (
            <Button
              variant="outline"
              onClick={syncNow}
              disabled={isPending || isSyncing}
            >
              <RefreshCw
                className={`size-4 ${isSyncing ? "animate-spin" : ""}`}
              />
              {isSyncing ? "Syncing…" : "Sync now"}
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => setConnectOpen(true)}>
            <Plug className="size-4" /> Connect a source
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Total reviews</div>
          <div className="mt-1 text-2xl font-semibold">{stats.total}</div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Average rating</div>
          <div className="mt-1 flex items-center gap-2 text-2xl font-semibold">
            {stats.averageRating.toFixed(1)}
            <Stars rating={Math.round(stats.averageRating)} />
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Awaiting reply</div>
          <div className="mt-1 text-2xl font-semibold">{stats.unreplied}</div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted-foreground">Needs approval</div>
          <div className="mt-1 text-2xl font-semibold">
            {stats.needsApproval}
          </div>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={view === "all" ? "default" : "outline"}
          onClick={() => setView("all")}
        >
          All reviews
        </Button>
        <Button
          size="sm"
          variant={view === "approval" ? "default" : "outline"}
          onClick={() => setView("approval")}
        >
          <ClipboardCheck className="size-4" /> Needs approval
          {stats.needsApproval > 0 ? (
            <Badge variant="secondary" className="ml-1">
              {stats.needsApproval}
            </Badge>
          ) : null}
        </Button>
      </div>

      {view === "approval" ? (
        <div className="flex flex-col gap-3">
          {pendingApproval.length === 0 ? (
            <div className="rounded-[16px] border border-border bg-card p-10 text-center text-sm text-muted-foreground">
              <ClipboardCheck className="mx-auto mb-2 size-6 opacity-50" />
              No AI replies are awaiting approval. Saved-reply replies post
              directly and never appear here.
            </div>
          ) : (
            pendingApproval.map((r) => (
              <ReviewApprovalCard key={r.id} review={r} />
            ))
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {(() => {
              // Integrated sources are always offered; manual containers only
              // once they hold a connection or reviews (keeps the row tidy).
              const extras = MANUAL_SOURCES.filter(
                (s) =>
                  connectedMap.get(s) || reviews.some((r) => r.source === s),
              );
              const chips = [
                "ALL",
                ...INTEGRATED_SOURCES,
                ...extras,
              ] as ReviewSourceFilter[];
              return chips.map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={activeSource === s ? "default" : "outline"}
                  onClick={() => go(s)}
                >
                  {s === "ALL" ? "All" : sourceLabel(s)}
                  {s !== "ALL" && connectedMap.get(s) ? (
                    <span className="ml-1 size-2 rounded-full bg-green-500" />
                  ) : null}
                </Button>
              ));
            })()}
          </div>

          <div className="flex flex-col gap-3">
        {reviews.length === 0 ? (
          <div className="rounded-[16px] border border-border bg-card p-10 text-center text-sm text-muted-foreground">
            <Star className="mx-auto mb-2 size-6 opacity-50" />
            No reviews yet. Connect a source and add its API credentials in{" "}
            <a href="/dashboard/settings/integrations" className="underline">
              Settings → Integrations
            </a>{" "}
            to start pulling them in.
          </div>
        ) : (
          reviews.map((r) => (
            <Card key={r.id} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{r.authorName ?? "Anonymous"}</span>
                    <Badge variant="secondary">{sourceLabel(r.source)}</Badge>
                  </div>
                  <Stars rating={r.rating} />
                </div>
                <span className="text-xs text-muted-foreground">
                  {r.reviewedAt ? new Date(r.reviewedAt).toLocaleDateString() : ""}
                </span>
              </div>
              {r.title ? <div className="mt-2 font-medium">{r.title}</div> : null}
              {r.body ? (
                <p className="mt-1 text-sm text-muted-foreground">{r.body}</p>
              ) : null}
              {r.isReplied ? (
                <div className="mt-3 rounded-lg bg-muted/50 p-3 text-sm">
                  <div className="text-xs font-medium text-muted-foreground">
                    Your reply
                  </div>
                  {r.replyText}
                </div>
              ) : r.replyStatus === "PENDING_APPROVAL" ? (
                <div className="mt-3 text-xs text-muted-foreground">
                  AI reply drafted — awaiting approval in the “Needs approval”
                  tab.
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => generateReply(r.id)}
                    disabled={isPending && generatingId === r.id}
                  >
                    <Bot className="size-4" />
                    {generatingId === r.id ? "Generating…" : "Generate AI reply"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setReplyFor(r);
                      setReplyText("");
                    }}
                  >
                    <MessageSquareReply className="size-4" /> Reply
                  </Button>
                </div>
              )}
            </Card>
          ))
        )}
          </div>
        </>
      )}

      {/* Reply dialog */}
      <Dialog open={!!replyFor} onOpenChange={(o) => !o && setReplyFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reply to review</DialogTitle>
          </DialogHeader>
          <Textarea
            rows={4}
            placeholder="Write your reply…"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReplyFor(null)}>
              Cancel
            </Button>
            <Button onClick={submitReply} disabled={isPending || !replyText.trim()}>
              {isPending ? "Saving…" : "Send reply"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Google location picker (multi-location accounts) */}
      <Dialog open={locationOpen} onOpenChange={setLocationOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Choose a Google business location</DialogTitle>
          </DialogHeader>
          {googleLocations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No locations found on the connected Google account. Reconnect
              with an account that manages your Business Profile.
            </p>
          ) : (
            <div className="flex max-h-72 flex-col gap-2 overflow-y-auto py-2">
              {googleLocations.map((loc) => (
                <Button
                  key={loc.name}
                  variant={locationDraft === loc.name ? "default" : "outline"}
                  className="justify-start"
                  onClick={() => setLocationDraft(loc.name)}
                >
                  <MapPin className="size-4 shrink-0" />
                  <span className="truncate">{loc.title}</span>
                </Button>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLocationOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={saveLocation}
              disabled={isPending || !locationDraft}
            >
              {isPending ? "Saving…" : "Use this location"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Connect source dialog */}
      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Connect a review source</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="flex flex-wrap gap-2">
              {[...INTEGRATED_SOURCES, ...MANUAL_SOURCES].map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={connectSource === s ? "default" : "outline"}
                  onClick={() => setConnectSource(s)}
                >
                  {sourceLabel(s)}
                </Button>
              ))}
            </div>
            {connectSource === "GOOGLE" ? (
              <div className="grid gap-2">
                <p className="text-sm text-muted-foreground">
                  Sign in with the Google account that manages your Business
                  Profile. Reviews are imported automatically and replies are
                  posted straight to Google.
                </p>
                <GoogleReviewsConnect
                  isConnected={googleConnected}
                  onConnected={() => {
                    setConnectOpen(false);
                    router.refresh();
                  }}
                />
              </div>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="acc-ref">Account / place reference</Label>
                <Input
                  id="acc-ref"
                  placeholder="e.g. business ID or profile URL"
                  value={accountRef}
                  onChange={(e) => setAccountRef(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {INTEGRATED_SOURCES.includes(connectSource) ? (
                    <>
                      Live syncing needs the provider&apos;s API credentials —
                      add them under{" "}
                      <a
                        href="/dashboard/settings/integrations"
                        className="underline"
                      >
                        Settings → Integrations
                      </a>
                      .
                    </>
                  ) : (
                    "Stores the connection; reviews for this source are added manually or via the API."
                  )}
                </p>
              </div>
            )}
            {connectedMap.get(connectSource) ? (
              <Button
                variant="outline"
                onClick={() => disconnect(connectSource)}
                disabled={isPending}
              >
                Disconnect {sourceLabel(connectSource)}
              </Button>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConnectOpen(false)}>
              Cancel
            </Button>
            {connectSource !== "GOOGLE" ? (
              <Button onClick={saveConnection} disabled={isPending}>
                {isPending ? "Saving…" : "Connect"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

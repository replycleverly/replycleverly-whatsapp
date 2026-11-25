"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

/**
 * The page title above the inbox. The Comments view is a different job from
 * chat (public posts, answered by whoever replies first), so it names itself
 * rather than sitting under "Conversations".
 */
function Heading() {
  const isComments = useSearchParams().get("view") === "social";

  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight">
        {isComments ? "Comments" : "Conversations"}
      </h1>
      <p className="text-sm text-muted-foreground">
        {isComments
          ? "Public comments on your posts — any agent can reply, and a reply resolves the comment."
          : "Live customer conversations across your channels — reply yourself or let the AI respond."}
      </p>
    </div>
  );
}

export function ConversationsHeading() {
  // useSearchParams needs a Suspense boundary; the fallback is the default title.
  return (
    <Suspense
      fallback={
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Conversations</h1>
        </div>
      }
    >
      <Heading />
    </Suspense>
  );
}

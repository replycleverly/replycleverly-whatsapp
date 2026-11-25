import type { Metadata } from "next";

import { PublicQuestionnaireForm } from "@/components/questionnaires/public-questionnaire-form";
import { Card } from "@/components/ui/card";
import { getPublicQuestionnaireState } from "@/lib/questionnaires/queries";

// Every visit reads the live status and both switches: a questionnaire closed
// or switched off a second ago must not keep rendering a form.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Questionnaire",
  robots: { index: false, follow: false },
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-svh bg-muted/40 px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-2xl space-y-6">{children}</div>
    </main>
  );
}

function Notice({
  title,
  businessName,
  message,
}: {
  title: string;
  businessName?: string;
  message: string;
}) {
  return (
    <Shell>
      <Card className="space-y-2 p-8 text-center">
        {businessName && (
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {businessName}
          </p>
        )}
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{message}</p>
      </Card>
    </Shell>
  );
}

export default async function PublicQuestionnairePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const state = await getPublicQuestionnaireState(token);

  switch (state.state) {
    case "not_found":
      return (
        <Notice
          title="Questionnaire not found"
          message="This link isn't valid. Check you have the full link, or ask whoever sent it for a new one."
        />
      );
    case "closed":
      return (
        <Notice
          title={state.title}
          businessName={state.businessName}
          message="This questionnaire is no longer accepting responses."
        />
      );
    case "already_answered":
      return (
        <Notice
          title={state.title}
          businessName={state.businessName}
          message="You've already answered this questionnaire. Thank you!"
        />
      );
    case "unavailable":
      return (
        <Notice
          title={state.title}
          businessName={state.businessName}
          message="This questionnaire isn't accepting responses right now. Please try again later."
        />
      );
    case "open":
      return <PublicQuestionnaireForm questionnaire={state.questionnaire} />;
  }
}

import {
  CreditCard,
  Info,
  MessageCircle,
  Phone,
  Plug,
  type LucideIcon,
} from "lucide-react";
import { Fragment } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ReviewPlatformsSection } from "@/components/dashboard/integrations/review-platforms-section";
import { SmtpSection } from "@/components/dashboard/integrations/smtp-section";
import {
  IntegrationCard,
  type IntegrationItem,
} from "@/components/dashboard/integrations/integration-card";
import type { GatedReviewChannel } from "@/components/customer-reviews/constants";
import type { IntegrationProviderView } from "@/lib/integrations/catalog";
import type { IntegrationsStatus } from "@/lib/integrations/queries";
import type { PlanAccess } from "@/lib/plans/entitlements";

type IntegrationCategory = {
  key: string;
  title: string;
  icon: LucideIcon;
  items: IntegrationItem[];
};

/**
 * Presentation metadata per catalog category. Categories are data-driven
 * (integration_providers.category); unknown ones still render with defaults.
 */
const CATEGORY_META: Record<string, { title: string; icon: LucideIcon }> = {
  chat: { title: "Chat Channels", icon: MessageCircle },
  voice: { title: "Voice", icon: Phone },
  payment: { title: "Payment", icon: CreditCard },
};

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function IntegrationsPageContent({
  catalog,
  reviewChannels,
  status,
  plan,
  emailIngestDomain,
}: {
  /** Providers from integration_providers, in display order. */
  catalog: IntegrationProviderView[];
  /** Review platforms (category 'review'), plan gates already resolved. */
  reviewChannels: GatedReviewChannel[];
  status: IntegrationsStatus;
  plan: PlanAccess;
  /** Domain for reviews+<teamId>@… ingest addresses; null hides the feature. */
  emailIngestDomain?: string | null;
}) {
  // Chat channel cards reflect the live channel_connections row for the
  // active team (an inactive row still shows "not connected", unless onboarding is started
  // and unfinished — that shows "setup in progress").
  const providerState = (
    provider: IntegrationProviderView,
  ): IntegrationItem["state"] => {
    if (provider.availability === "unavailable") return "unavailable";
    if (provider.availability === "coming_soon") return "coming-soon";
    if (!provider.channelKey) return "not-connected";
    const connection = status.channels[provider.channelKey];
    if (connection?.isActive) return "connected";
    return connection?.setupState ? "in-progress" : "not-connected";
  };

  // Group into categories, preserving the catalog's sort order.
  const categories: IntegrationCategory[] = [];
  for (const provider of catalog) {
    let category = categories.find((c) => c.key === provider.category);
    if (!category) {
      const meta = CATEGORY_META[provider.category] ?? {
        title: titleCase(provider.category),
        icon: Plug,
      };
      category = { key: provider.category, ...meta, items: [] };
      categories.push(category);
    }
    category.items.push({
      name: provider.name,
      description: provider.description,
      state: providerState(provider),
      locked: provider.locked,
      minPlanLabel: provider.minPlanLabel,
      channelKey: provider.channelKey ?? undefined,
      connectSpec: provider.connectSpec ?? undefined,
    });
  }

  // The catalog is DB-only, so an unseeded/unreachable integration_providers
  // table shows nothing. Review platforms and SMTP are configured
  // independently of it — render them on their own rather than letting them
  // disappear with the chat category they normally sit under.
  const hasChatCategory = categories.some((c) => c.key === "chat");
  const standaloneSections = (
    <>
      <ReviewPlatformsSection
        catalog={reviewChannels}
        emailIngestDomain={emailIngestDomain ?? null}
      />
      <SmtpSection
        initialConfigured={status.smtpConfigured}
        plan={plan}
      />
    </>
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          Integrations
        </h1>
        <p className="mt-2 text-sm text-content-body">
          Connect your channels and providers here. Live connections activate
          during the integrations phase.
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-[14px] border border-border bg-surface-hover/60 px-4 py-3">
        <Info
          className="mt-0.5 size-4 shrink-0 text-[var(--accent)]"
          aria-hidden
        />
        <p className="text-sm text-muted-foreground">
          This is the home for all external connections. Review platform status
          reflects live connections for the selected business. Other connectors
          are configured during the upcoming integrations phase.
        </p>
      </div>

      {categories.length === 0 ? (
        <Card className="dashboard-card">
          <CardContent className="py-10 text-center">
            <Plug
              className="mx-auto mb-2 size-6 text-muted-foreground"
              aria-hidden
            />
            <p className="text-sm font-semibold text-foreground">
              No integrations available
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
              The integration catalog couldn&apos;t be loaded for this
              workspace. Try again in a moment — if it persists, contact
              support.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {categories.map((category) => {
        const Icon = category.icon;
        return (
          <Fragment key={category.key}>
            <Card className="dashboard-card">
              <CardHeader className="pb-4">
                <CardTitle className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
                  <Icon className="size-5 text-[var(--accent)]" aria-hidden />
                  {category.title}
                </CardTitle>
                <CardDescription className="text-muted-foreground">
                  {category.items.length}{" "}
                  {category.items.length === 1 ? "provider" : "providers"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {category.items.map((item) => (
                    <IntegrationCard
                      key={item.name}
                      item={item}
                      connection={
                        item.channelKey
                          ? status.channels[item.channelKey] ?? null
                          : null
                      }
                    />
                  ))}
                </div>
              </CardContent>
            </Card>
            {category.key === "chat" ? standaloneSections : null}
          </Fragment>
        );
      })}

      {hasChatCategory ? null : standaloneSections}
    </div>
  );
}

import { redirect } from "next/navigation";

import { JourneyBuilder } from "@/components/dashboard/whatsapp-campaigns/journey-builder/builder";
import { getAutomation } from "@/lib/whatsapp-campaigns/automation-queries";
import { getTeamTags } from "@/lib/whatsapp-campaigns/audience";
import type { DripConfig, ReminderConfig } from "@/lib/whatsapp-campaigns/automation-config";
import type { JourneyConfig } from "@/lib/whatsapp-campaigns/journey-config";
import { dripPicture, reminderPicture } from "@/lib/whatsapp-campaigns/journey-picture";
import { PRESETS, type PresetKey } from "@/lib/whatsapp-campaigns/journey-tree";
import { getApprovedTemplates, getConnectionOptions, getCustomFieldNames, getWaPageContext } from "@/lib/whatsapp-campaigns/queries";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function JourneyBuilderPage({ searchParams }: { searchParams: Promise<{ id?: string; start?: string; view?: string }> }) {
  const ctx = await getWaPageContext();
  if (!ctx.ok) return ctx.node;

  const { id, start, view } = await searchParams;
  const [templates, customFields, lists, connections, existing] = await Promise.all([
    getApprovedTemplates(ctx.teamId),
    getCustomFieldNames(ctx.teamId),
    getTeamTags(ctx.teamId),
    getConnectionOptions(ctx.teamId),
    id && UUID_RE.test(id) ? getAutomation(ctx.teamId, id) : Promise.resolve(null),
  ]);
  // "View" shows any of them as a picture; only journeys are edited here.
  const looking = view === "1";
  if (looking && !existing) redirect("/dashboard/marketing/whatsapp/automations");
  const config = !existing
    ? null
    : existing.kind === "journey"
      ? (existing.config as unknown as JourneyConfig)
      : !looking
        ? null
        : existing.kind === "drip"
          ? dripPicture(existing.config as unknown as DripConfig)
          : reminderPicture(existing.config as unknown as ReminderConfig);
  const initial = existing && config ? { id: existing.id, name: existing.name, status: existing.status as "draft" | "active" | "paused", config } : null;
  const wizard = existing?.kind === "reminder" ? "reminder-wizard" : existing?.kind === "drip" ? "drip-wizard" : "journey-wizard";
  const preset = PRESETS.some((p) => p.key === start) ? (start as PresetKey) : null;
  return (
    <JourneyBuilder
      // Going from "View" to "Edit" is the same address, so the screen is told apart here.
      key={looking ? "view" : "edit"}
      templates={templates}
      customFields={customFields}
      lists={lists}
      connections={connections}
      initial={initial}
      preset={preset}
      view={
        looking && existing
          ? {
              editHref: `/dashboard/marketing/whatsapp/${wizard}?id=${existing.id}`,
              reportHref: existing.kind === "journey" ? `/dashboard/marketing/whatsapp/journeys/${existing.id}` : null,
            }
          : null
      }
    />
  );
}

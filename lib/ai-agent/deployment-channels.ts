import "server-only";

import { getIntegrationCatalog } from "@/lib/integrations/catalog";
import { getIntegrationsStatus } from "@/lib/integrations/queries";

import type { DeploymentChannel } from "./constants";

/**
 * Chat channels for the AI Agent → Deployment step, driven by the SAME source
 * of truth as Settings → Integrations: `integration_providers` (category
 * 'chat') for the list, `channel_connections` for the live connected state.
 *
 * Reusing getIntegrationCatalog + getIntegrationsStatus (rather than a parallel
 * query) guarantees the Deployment channel list stays identical to the
 * Integrations page's Chat Channels section — same providers, same order, same
 * connected badges. The Website card is added by the caller; it is the widget
 * embedded on this same page and is not a chat-catalog provider.
 */
export async function getAiAgentDeploymentChannels(): Promise<
  DeploymentChannel[]
> {
  const [catalog, status] = await Promise.all([
    getIntegrationCatalog(),
    getIntegrationsStatus(),
  ]);

  return catalog
    .filter((provider) => provider.category === "chat")
    .map((provider) => {
      // Mirror the Integrations page: a card is connected only when an active
      // channel_connections row exists for its channel key.
      const connected = provider.channelKey
        ? Boolean(status.channels[provider.channelKey]?.isActive)
        : false;
      return {
        // The toggle map (AgentRuntimeConfig.deploymentChannels) is keyed by the
        // channel key, matching channel_connections.channel.
        id: provider.channelKey ?? provider.key,
        name: provider.name,
        description: provider.description,
        connected,
        availability: provider.availability,
        supportsComments: provider.supportsComments,
      };
    });
}

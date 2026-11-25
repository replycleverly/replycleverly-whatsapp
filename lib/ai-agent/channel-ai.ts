/**
 * Whether the AI may answer on one channel, per the Deployment step's
 * "AI responding" switches (teams.agent_runtime_config.deploymentChannels).
 *
 * Mirrors `isAiChannelEnabled` in the chat worker
 * (workers/rc-widget-websocket/utils/ai-channel-toggles.ts) — keep the two in
 * sync. `channel` is the conversation's raw channel key: 'website' for the
 * widget, otherwise the channel_connections.channel value. The website card
 * defaults ON so a missing key keeps existing teams working; every other
 * channel defaults OFF.
 */
export function isAiChannelEnabled(
  runtimeConfig: unknown,
  channel: string,
): boolean {
  const isWebsite = channel === "website";
  if (
    !runtimeConfig ||
    typeof runtimeConfig !== "object" ||
    Array.isArray(runtimeConfig)
  ) {
    return isWebsite;
  }
  const channels = (runtimeConfig as Record<string, unknown>)
    .deploymentChannels;
  if (!channels || typeof channels !== "object" || Array.isArray(channels)) {
    return isWebsite;
  }
  const value = (channels as Record<string, unknown>)[channel];
  return typeof value === "boolean" ? value : isWebsite;
}

/** Shown beside every control the channel switch takes away. */
export const AI_CHANNEL_DISABLED_MESSAGE =
  "AI responding is turned off for this channel in AI Setup → Deployment, so the AI won't answer here. Turn it on there to use this switch.";

import { CHAT_CHANNEL_SPECS } from "@/lib/channels/catalog";

/**
 * Channels selectable as group-routing criteria: the built-in web widget
 * plus every connectable external channel. Keys are conversation.channel
 * values. Plain module — safe on client and server.
 */
export const ROUTING_CHANNELS: ReadonlyArray<{ key: string; name: string }> = [
  { key: "widget", name: "Web Widget" },
  ...Object.values(CHAT_CHANNEL_SPECS).map((spec) => ({
    key: spec.key,
    name: spec.name,
  })),
];

export const ROUTING_CHANNEL_KEYS: ReadonlySet<string> = new Set(
  ROUTING_CHANNELS.map((channel) => channel.key),
);

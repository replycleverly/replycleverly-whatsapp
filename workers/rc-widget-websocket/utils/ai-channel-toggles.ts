import type { GroupedTeamWithPlanLimit } from '../lib/types/chat-room.types';

/**
 * The Deployment step's per-channel AI switches, read from
 * agent_runtime_config. Pure and dependency-free so the Node test runner can load
 * it directly (utils/team-metadata.ts re-exports both).
 */

/**
 * Deployment-step "AI responding" toggle for one channel
 * (agent_runtime_config.deploymentChannels[channel]). `channel` is the
 * conversation's channel key ('website' for the widget, otherwise the
 * channel_connections.channel value: telegram, whatsapp, ...).
 *
 * Mirrors what the Deployment step shows: the website card defaults ON, so a
 * missing key keeps existing teams working; every other channel defaults OFF,
 * so a channel the owner never switched on does not get AI replies. A false
 * toggle leaves the conversation to humans, like a regular chat.
 */
export function isAiChannelEnabled(teamConfig: GroupedTeamWithPlanLimit | null, channel: string): boolean {
	const isWebsite = channel === 'website';
	const runtime = teamConfig?.agent_runtime_config;
	if (!runtime || typeof runtime !== 'object' || Array.isArray(runtime)) return isWebsite;
	const channels = (runtime as Record<string, unknown>).deploymentChannels;
	if (!channels || typeof channels !== 'object' || Array.isArray(channels)) return isWebsite;
	const value = (channels as Record<string, unknown>)[channel];
	return typeof value === 'boolean' ? value : isWebsite;
}

/**
 * "AI replies to comments" toggle for one channel
 * (agent_runtime_config.commentAiChannels[channel], set in the dashboard's
 * Deployment step). Comments are public, so the default is OFF: only an explicit
 * `true` lets the AI answer. Separate from isAiChannelEnabled, which governs DMs.
 * Stories are never AI-answered, whatever this says.
 */
export function isCommentAiEnabled(teamConfig: GroupedTeamWithPlanLimit | null, channel: string): boolean {
	const runtime = teamConfig?.agent_runtime_config;
	if (!runtime || typeof runtime !== 'object' || Array.isArray(runtime)) return false;
	const channels = (runtime as Record<string, unknown>).commentAiChannels;
	if (!channels || typeof channels !== 'object' || Array.isArray(channels)) return false;
	return (channels as Record<string, unknown>)[channel] === true;
}

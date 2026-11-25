/**
 * Cancel a queued assignment request when the conversation no longer needs dispatch
 * (idle close, manual assignment, already assigned, etc.).
 */
export async function cancelDispatcherQueue(env: Env, input: { teamId: string; conversationId: string }): Promise<boolean> {
	if (!env.AGENT_DISPATCHER) {
		return false;
	}

	const dispatcherId = env.AGENT_DISPATCHER.idFromName(input.teamId);
	const dispatcher = env.AGENT_DISPATCHER.get(dispatcherId);
	const response = await dispatcher.fetch(
		new Request('https://internal/cancel', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ conversationId: input.conversationId }),
		}),
	);

	return response.ok;
}

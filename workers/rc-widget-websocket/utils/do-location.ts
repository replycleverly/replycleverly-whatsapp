/**
 * Region pin for newly created Durable Objects.
 *
 * A Durable Object is created in the data centre nearest the first `get()`
 * that touches it, and Cloudflare cannot move it afterwards. That default is
 * fine for latency but it is NOT safe for anything the object calls out to:
 * `ChatRoom.triggerBotResponse` runs Gemini generation INSIDE the object, and
 * Google refuses `generateContent` with 400 FAILED_PRECONDITION ("User
 * location is not supported for the API use") when the request egresses from
 * an unsupported region — Hong Kong being the one staging kept landing in.
 *
 * Smart Placement does not help here: it "only affects the execution of fetch
 * event handlers" and explicitly excludes Durable Objects. A location hint is
 * the only lever, so DO_LOCATION_HINT pins new objects to a region where the
 * upstream APIs are actually served (and, conveniently, next to the eu-west-2
 * Supabase/Hyperdrive instance the same code path queries all day).
 *
 * Two properties worth remembering:
 *   • The hint is honoured only on the FIRST `get()` for an object, so it is
 *     harmless to pass everywhere — existing rooms ignore it.
 *   • It is therefore NOT retroactive. Conversations whose room already exists
 *     stay where they were created; only new conversations move.
 *
 * Unset/invalid ⇒ no hint, i.e. exactly the previous behaviour.
 */

/** The regions Cloudflare accepts as a location hint. */
const LOCATION_HINTS = new Set<string>(['wnam', 'enam', 'sam', 'weur', 'eeur', 'apac', 'oc', 'afr', 'me']);

/** Read + validate DO_LOCATION_HINT. Not in the generated Env types (it is a
 *  plain var), so it is read through a cast — same pattern as RETRIEVAL_MODE. */
export function readDoLocationHint(env: unknown): DurableObjectLocationHint | undefined {
	const raw = (env as { DO_LOCATION_HINT?: string } | null)?.DO_LOCATION_HINT?.trim().toLowerCase();
	return raw && LOCATION_HINTS.has(raw) ? (raw as DurableObjectLocationHint) : undefined;
}

/** `namespace.get(id)`, carrying the configured region hint when there is one. */
export function getStubWithLocationHint<T extends Rpc.DurableObjectBranded | undefined>(
	namespace: DurableObjectNamespace<T>,
	id: DurableObjectId,
	env: unknown,
): DurableObjectStub<T> {
	const locationHint = readDoLocationHint(env);
	return locationHint ? namespace.get(id, { locationHint }) : namespace.get(id);
}

/**
 * The ChatRoom stub for a conversation. Every ChatRoom lookup goes through
 * here so the hint can never be applied inconsistently — a room created
 * without it would be stranded in the wrong region for good.
 */
export function getChatRoomStub(
	env: Pick<Env, 'CHAT_ROOM'>,
	conversationId: string,
): DurableObjectStub<import('../src/index').ChatRoom> | null {
	const namespace = env.CHAT_ROOM;
	if (!namespace) {
		return null;
	}
	return getStubWithLocationHint(namespace, namespace.idFromName(conversationId), env);
}

import { loadOperationForTest, runConnectionTest, runOperationTest } from '../utils/external-api';
import { createLogger } from '../utils/logger';

const log = createLogger('external_api_test');

type TestRequest = {
	teamId?: unknown;
	operationId?: unknown;
	connectionId?: unknown;
	inputs?: unknown;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The dashboard's "Test" buttons on Settings → API & Webhooks → External API
 * connections. Runs the request HERE, on the same executor, guardrails and
 * credential path as a live chat — so a passing test means the live call will
 * be built the same way, and the dashboard server never makes an outbound call
 * to a tenant-chosen URL itself.
 *
 * Auth is the platform RC_API_KEY (checked in src/index.ts). The dashboard
 * resolves and permission-checks the team before calling; the lookups below
 * scope by that team in SQL, so an id from another team is simply not found.
 */
export async function handleExternalApiTest(request: Request, env: Env): Promise<Response> {
	let body: TestRequest;
	try {
		body = (await request.json()) as TestRequest;
	} catch {
		return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
	}
	const teamId = typeof body.teamId === 'string' && UUID_RE.test(body.teamId) ? body.teamId : null;
	const operationId = typeof body.operationId === 'string' && UUID_RE.test(body.operationId) ? body.operationId : null;
	const connectionId = typeof body.connectionId === 'string' && UUID_RE.test(body.connectionId) ? body.connectionId : null;
	if (!teamId || (!operationId && !connectionId)) {
		return Response.json({ error: 'teamId and an operationId or connectionId are required' }, { status: 400 });
	}
	const inputs =
		body.inputs && typeof body.inputs === 'object' && !Array.isArray(body.inputs) ? (body.inputs as Record<string, unknown>) : {};

	try {
		const target = await loadOperationForTest(env, teamId, { operationId, connectionId });
		if (!target) return Response.json({ error: 'Not found' }, { status: 404 });
		const result = target.operation
			? await runOperationTest(env, target.connection, target.operation, inputs)
			: await runConnectionTest(env, target.connection);
		return Response.json(result);
	} catch (error) {
		log.error('external_api_test_failed', { teamId, operationId, connectionId, error });
		return Response.json({ error: 'Test failed to run' }, { status: 500 });
	}
}

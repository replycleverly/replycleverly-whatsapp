import { Client, QueryResult, QueryResultRow } from 'pg';
import { createLogger } from './logger';

const log = createLogger('pg');

export type PgEnv = Pick<Env, 'HYPERDRIVE' | 'HYPERDRIVE_READ'>;

export const createWritePgClient = (connectionString: string): Client => {
	return new Client({ connectionString });
};

export const createReadPgClient0 = (connectionString: string): Client => {
	return new Client({ connectionString });
};

/** Run write queries on a fresh pg client backed by Hyperdrive (pooled at the edge). */
export async function withWritePgClient<T extends QueryResultRow>(env: PgEnv, query: string, values: unknown[]): Promise<QueryResult<T>> {
	const client = createWritePgClient(env.HYPERDRIVE.connectionString);
	await client.connect();
	try {
		const res = await client.query<T>(query, values);
		return res;
	} catch (error) {
		log.error('write_query_failed_with_write_pg_client', { error });
		throw error;
	} finally {
		await client.end();
	}
}

/**
 * Run `fn` inside one transaction on a dedicated write connection (BEGIN /
 * COMMIT, ROLLBACK on error). For work that must see its own writes and hold a
 * transaction-scoped lock across several statements, which the one-shot
 * withWritePgClient cannot.
 */
export async function withPgTransaction<T>(env: PgEnv, fn: (client: Client) => Promise<T>): Promise<T> {
	const client = createWritePgClient(env.HYPERDRIVE.connectionString);
	await client.connect();
	try {
		await client.query('BEGIN');
		const result = await fn(client);
		await client.query('COMMIT');
		return result;
	} catch (error) {
		await client.query('ROLLBACK').catch(() => {});
		log.error('write_transaction_failed', { error });
		throw error;
	} finally {
		await client.end();
	}
}

export async function queryPgRead<T extends QueryResultRow>(
	env: PgEnv,
	query: string,
	values: unknown[],
	showQuery: boolean = false,
): Promise<QueryResult<T>> {
	const client = createReadPgClient0(env.HYPERDRIVE_READ.connectionString);
	await client.connect();
	try {
		const res = await client.query<T>(query, values);
		if (showQuery && process.env.NODE_ENV === 'development') {
			log.info('pg', { query, values });
		}
		return res;
	} catch (error) {
		log.error('query_failed_query_pg_read', { error });
		throw error;
	} finally {
		await client.end();
	}
}

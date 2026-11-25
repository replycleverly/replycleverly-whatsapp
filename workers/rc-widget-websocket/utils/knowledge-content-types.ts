import { queryPgRead, type PgEnv } from './pg';
import { createLogger } from './logger';

const log = createLogger('knowledge_content_types');

const ALLOWED_CONTENT_TYPES_QUERY = `
SELECT DISTINCT extracted_content_type
FROM knowledge_document_chunks
WHERE team_id = $1
  AND is_active = TRUE
  AND is_deleted = FALSE
  AND approval_status = 'APPROVED'
  -- Platform switch: false = taken off the air by an operator (admin app).
  AND is_admin_approved = TRUE
  AND extracted_content_type IS NOT NULL
`;

type ContentTypeRow = { extracted_content_type: string };

/**
 * Fetch distinct approved knowledge content types for a team from Postgres.
 * @param env - The environment object containing the database connection string.
 * @param teamId - The ID of the team to fetch the allowed content types for.
 * @returns An array of allowed content types.
 */
export async function fetchAllowedContentTypesFromDB(env: PgEnv, teamId: string): Promise<string[]> {
	try {
		const result = await queryPgRead<ContentTypeRow>(env, ALLOWED_CONTENT_TYPES_QUERY, [teamId]);
		const types = result.rows
			.map((row: ContentTypeRow) => row.extracted_content_type)
			.filter((type: string) => typeof type === 'string' && type.trim() !== '');
		log.info('fetched_allowed_content_types_from_db', { teamId, types });
		return types;
	} catch (error) {
		log.error('fetch_allowed_content_types_from_db_failed', { error });
		return [];
	}
}

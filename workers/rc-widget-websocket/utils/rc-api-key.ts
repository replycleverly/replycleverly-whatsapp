export const RC_API_KEY_HEADER = 'X-RC-API-KEY';

/**
 * Validate trusted-server requests using the X-RC-API-KEY header.
 * This is used to authenticate requests to the internal metadata refresh endpoint.
 * @param request - The request to validate.
 * @param expectedKey - The expected API key.
 * @returns True if the request is authorized, false otherwise.
 */
export function isAuthorizedRcApiKey(request: Request, expectedKey: string | undefined): boolean {
	if (typeof expectedKey !== 'string' || expectedKey.trim() === '') {
		return false;
	}
	const configuredKey = expectedKey?.trim();
	if (!configuredKey) {
		return false;
	}

	const providedKey = request.headers.get(RC_API_KEY_HEADER)?.trim();
	if (!providedKey) {
		return false;
	}

	return providedKey === configuredKey;
}

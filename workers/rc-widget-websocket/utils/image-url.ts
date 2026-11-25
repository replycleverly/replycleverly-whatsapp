/**
 * Resolve a *stored* knowledge `image_url` to a browser-usable URL.
 *
 * The dashboard persists our own uploads as host-independent R2 object keys
 * (paths) so the public host can change via env without rewriting the DB. URLs
 * embedded in user-uploaded files are stored absolute. At read time we tell the
 * two apart: an absolute / protocol-relative / data: reference is returned
 * verbatim; a bare object key gets the knowledge bucket's public host prepended.
 * Mirrors `resolveStoredImageUrl` in the Next.js app (lib/storage/r2.ts).
 *
 * @param baseUrl Public base URL of the R2 bucket (R2_PUBLIC_URL — the same var
 *   used by the app and Cloud Run). Trailing slash tolerated.
 */
export function resolveStoredImageUrl(
	value: string | null | undefined,
	baseUrl: string | null | undefined,
): string | null {
	if (!value) return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	if (/^(?:https?:)?\/\//i.test(trimmed) || /^data:/i.test(trimmed)) {
		return trimmed;
	}
	const base = (baseUrl ?? '').replace(/\/$/, '');
	if (!base) return trimmed;
	return `${base}/${trimmed.replace(/^\/+/, '')}`;
}

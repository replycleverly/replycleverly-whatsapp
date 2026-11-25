import type { MessageWithAttachments } from '../lib/types/supabase.types';
import type { MessageAttachmentRecord } from '../lib/types/supabase.types';
import type { MessageRecord } from '../lib/types/supabase.types';

export function parseMessage(env: Pick<Env, 'R2_PUBLIC_URL'>, messageJson: string): MessageWithAttachments | null {
	if (!messageJson) {
		return null;
	}

	const data = JSON.parse(messageJson) as MessageRecord;

	const base = env.R2_PUBLIC_URL?.replace(/\/$/, '') ?? '';

	const attachments: MessageAttachmentRecord[] = []; // load from DO/R2 if available

	return {
		...data,
		message_attachments: attachments.map((attachment: MessageAttachmentRecord) => ({
			...attachment,
			url: `${base}/${attachment.file_path}`,
		})),
	};
}

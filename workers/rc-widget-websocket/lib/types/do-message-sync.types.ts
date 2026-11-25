import type { MessageSenderType } from '../constants/chat-room.constants';

export type StoredDoMessage = {
	id: string;
	conversation_id: string;
	content: string;
	sender_type: MessageSenderType;
	created_at: number | string;
	sender_id?: string | null;
	metadata?: Record<string, unknown>;
	is_internal?: boolean;
	/** messages.is_from_native_app — typed by the business in the provider's own app. */
	is_from_native_app?: boolean;
	/** messages.booking_kind — set on the handful of bot messages that belong to a booking flow. */
	booking_kind?: string | null;
	/** messages.appointment_id — the appointment a booking message concerns, once one exists. */
	appointment_id?: string | null;
};

export type StoredDoAttachment = {
	id: string;
	file_name: string;
	mime_type: string;
	file_path: string;
	file_size: number;
};

export type DoMessageWithAttachments = {
	conversation_id: string;
	id: string;
	content: string;
	sender_type: string;
	created_at: string;
	booking_kind?: string | null;
	metadata?: Record<string, unknown>;
	message_attachments: Array<{
		id: string;
		file_name: string;
		mime_type: string;
		file_path: string;
	}> | null;
};

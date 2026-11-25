export type AssignmentEvent =
	| { type: 'assigned'; agentId: string }
	/** The wait window expired into a support ticket. `ticketNumber` is the
	 *  human reference (TKT-01008) the ChatRoom quotes to the customer; null
	 *  when the ticket insert itself failed.
	 *  `ticketsDisabled` means ticket creation is switched off for the business,
	 *  so no ticket exists and the customer must not be told one does. */
	| { type: 'timeout'; ticketNumber?: string | null; ticketsDisabled?: boolean };

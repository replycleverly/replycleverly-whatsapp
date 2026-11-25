/**
 * Does a request for a person say WHY the customer wants one?
 *
 * "I want to talk to an agent" gives the team nothing to act on. When nobody is
 * available the request becomes a ticket, and a ticket whose only content is
 * "customer asked for a human agent" sends the team back to ask what the
 * customer needed. So a bare request is answered with one question first
 * (ChatRoom.maybeAskAgentRequestReason) and the reply becomes the ticket reason.
 *
 * This is deliberately a word check, not a model call: it only has to tell
 * "talk to an agent" from "talk to an agent about my refund", and it must fail
 * toward the old behaviour. A message it cannot read (another language, a typo
 * it does not know) counts as having content, so the customer is escalated
 * exactly as before instead of being asked a question they have already
 * answered.
 */

/** Words that carry no reason: greetings, politeness, and the request itself. */
const FILLER_WORDS = [
	// greetings and politeness
	'hi', 'hii', 'hello', 'hey', 'hiya', 'hola', 'salam', 'salaam', 'good', 'morning', 'afternoon', 'evening',
	'please', 'pls', 'plz', 'thanks', 'thank', 'ok', 'okay', 'yes', 'yeah', 'yep', 'sure',
	// the request: "i want to talk to a human agent now"
	'i', 'im', "i'm", 'ill', "i'll", 'id', "i'd", 'me', 'my', 'we', 'us', 'you', 'your', 'it', 'this', 'that', 'so', 'just', 'really', 'rather',
	'is', 'are', 'am', 'be', 'there', 'can', 'could', 'would', 'will', 'may', 'might', 'do', 'does',
	'need', 'want', 'wanna', 'like', 'prefer', 'let', 'give', 'get', 'put', 'pass', 'connect', 'transfer', 'through', 'forward',
	'talk', 'speak', 'chat', 'call', 'contact', 'reach', 'to', 'with', 'a', 'an', 'the', 'any', 'some', 'instead', 'of', 'than',
	'someone', 'somebody', 'anyone', 'anybody', 'person', 'people', 'human', 'real', 'live', 'actual', 'proper',
	'agent', 'agents', 'representative', 'rep', 'staff', 'member', 'manager', 'supervisor', 'operator', 'team',
	'support', 'customer', 'service', 'help', 'assistance', 'bot', 'ai', 'robot', 'machine', 'now', 'right', 'away', 'asap', 'urgently',
	'no', 'not',
];

/** "agentt" and "humaan" should read like "agent" and "human". */
const squash = (word: string): string => word.replace(/(.)\1+/g, '$1');

const FILLER = new Set(FILLER_WORDS.map(squash));

/**
 * True when the message says something beyond asking for a person. A message
 * with no words at all (an emoji, punctuation) has nothing to read either way
 * and counts as content so it never triggers the question.
 */
export function hasSubstantiveContent(message: string): boolean {
	const words = message
		.toLowerCase()
		.split(/[^\p{L}\p{N}']+/u)
		.map((word) => word.replace(/^'+|'+$/g, ''))
		.filter(Boolean);
	if (words.length === 0) return true;
	return words.some((word) => word.length > 1 && !FILLER.has(squash(word)));
}

/** A request for a person that gives no reason (the opposite of the above). */
export function isBareAgentRequest(message: string): boolean {
	return !hasSubstantiveContent(message);
}

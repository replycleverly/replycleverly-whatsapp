/**
 * Pure helpers for outbound message text, shared by every channel sender — no
 * imports, so the Node test runner can load them directly
 * (utils/message-text.test.ts).
 */

/**
 * Split text into pieces of at most `limit` characters, preferring to break at
 * a newline, then a space, so a long AI answer arrives as readable consecutive
 * messages on channels with a per-message cap (Telegram 4096, Instagram 1000,
 * Messenger 2000).
 */
export function splitMessageText(text: string, limit: number): string[] {
	const parts: string[] = [];
	let rest = text;
	while (rest.length > limit) {
		const window = rest.slice(0, limit);
		const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '));
		const at = cut > limit / 2 ? cut : limit;
		parts.push(rest.slice(0, at));
		rest = rest.slice(at).replace(/^[\n ]/, '');
	}
	if (rest.length > 0) parts.push(rest);
	return parts;
}

/* ── Widget markup ────────────────────────────────────────────────────────
 * The AI also writes the web widget's own markup: [[cta:Label|URL]] buttons and
 * [[card|title=…|price=…|btn=…|url=…]] offer cards. Only the widget renders
 * them; on any other channel they would arrive as raw brackets, so they are
 * turned into plain lines (or a Markdown link, for Telegram, which formats).
 */

type WidgetMarkupStyle = 'plain' | 'markdown';

function cardFields(body: string): Record<string, string> {
	const fields: Record<string, string> = {};
	for (const part of body.split('|')) {
		const eq = part.indexOf('=');
		if (eq <= 0) continue;
		const value = part.slice(eq + 1).trim();
		if (value) fields[part.slice(0, eq).trim()] = value;
	}
	return fields;
}

export function widgetMarkupToText(text: string, style: WidgetMarkupStyle): string {
	const link = (label: string, url: string) => (!label || label === url ? url : style === 'markdown' ? `[${label}](${url})` : `${label}: ${url}`);
	return text
		.replace(/\[\[cta:([^|\]]*)\|([^\]]*)\]\]/g, (_, label: string, url: string) => link(label.trim(), url.trim()))
		.replace(/\[\[card\|([^\]]*)\]\]/g, (_, body: string) => {
			const f = cardFields(body);
			const head = [f.title, f.price].filter(Boolean).join(' - ');
			const lines = [
				style === 'markdown' && head ? `**${head}**` : head,
				f.subtitle,
				f.desc,
				f.url ? link(f.btn ?? '', f.url) : undefined,
				f.tc,
			].filter((line): line is string => Boolean(line));
			return lines.join('\n');
		});
}

/* ── Markdown → Telegram ──────────────────────────────────────────────────
 * AI replies are written in Markdown (the web widget renders it). Telegram
 * shows Markdown literally unless the message names a parse mode, so replies
 * are converted to Telegram's HTML subset and sent with parse_mode "HTML".
 * Channels with no formatting at all (Instagram, Messenger) get
 * markdownToPlainText instead.
 * HTML, not MarkdownV2: MarkdownV2 rejects the whole message over any
 * unescaped `.`, `-`, `(`, `!` …, which AI text is full of; HTML only needs
 * `&`, `<`, `>` escaped. Telegram has no lists or headings, so bullets become
 * "•" and headings become bold lines.
 * https://core.telegram.org/bots/api#html-style
 */

function escapeHtml(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Only these URL schemes become links; anything else stays as text. */
const SAFE_LINK = /^(https?:\/\/|tg:\/\/|mailto:)/i;

/** Telegram HTML for one Markdown message. Tags count for nothing against the length limit. */
export function markdownToTelegramHtml(markdown: string): string {
	// Code and links are swapped for placeholders first, so the emphasis rules
	// below can never touch what is inside them (underscores in URLs, `*` in code).
	const held: string[] = [];
	const hold = (html: string) => `\u0000${held.push(html) - 1}\u0000`;

	let text = widgetMarkupToText(markdown, 'markdown').replace(/\r\n/g, '\n');
	text = text.replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, code: string) => hold(`<pre>${escapeHtml(code.replace(/\n$/, ''))}</pre>`));
	text = text.replace(/`([^`\n]+)`/g, (_, code: string) => hold(`<code>${escapeHtml(code)}</code>`));
	text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (whole, label: string, url: string) =>
		SAFE_LINK.test(url) ? hold(`<a href="${escapeHtml(url).replace(/"/g, '&quot;')}">${escapeHtml(label)}</a>`) : whole,
	);

	text = escapeHtml(text);

	const lines = text.split('\n').map((line) => {
		const heading = line.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
		if (heading) return `**${heading[1]}**`;
		return line.replace(/^(\s*)[-*+]\s+/, '$1• ');
	});
	text = lines.join('\n');
	// Consecutive "> " lines become one blockquote.
	text = text.replace(/(?:^&gt;\s?.*(?:\n|$))+/gm, (block) => {
		const inner = block
			.replace(/\n$/, '')
			.split('\n')
			.map((l) => l.replace(/^&gt;\s?/, ''))
			.join('\n');
		return `<blockquote>${inner}</blockquote>${block.endsWith('\n') ? '\n' : ''}`;
	});

	text = text
		.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<b>$1</b>')
		.replace(/__(?=\S)([\s\S]*?\S)__/g, '<b>$1</b>')
		.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>')
		.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1<i>$2</i>')
		.replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1<i>$2</i>');

	return text.replace(/\u0000(\d+)\u0000/g, (_, i: string) => held[Number(i)]);
}

/**
 * The same reply with the Markdown markers removed: what every channel except
 * the web widget and Telegram receives (WhatsApp, Instagram, Messenger, SMS,
 * LINE, …), and Telegram's fallback when it refuses the HTML.
 */
export function markdownToPlainText(markdown: string): string {
	return widgetMarkupToText(markdown, 'plain')
		.replace(/\r\n/g, '\n')
		// An inline image has nowhere to render here: keep its address so the
		// customer can still open it.
		.replace(/!\[[^\]\n]*\]\(([^)\s]+)\)/g, '$1')
		.replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
		.replace(/`([^`\n]+)`/g, '$1')
		.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, '$1 ($2)')
		.replace(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/gm, '$1')
		.replace(/^(\s*)[-*+]\s+/gm, '$1• ')
		.replace(/^>\s?/gm, '')
		.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1')
		.replace(/__(?=\S)([\s\S]*?\S)__/g, '$1')
		.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
		.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
		.replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2');
}

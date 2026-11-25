/**
 * Tests for the shared outbound text helpers. No test framework is configured,
 * so this runs directly on Node's type stripping:
 *
 *     node --experimental-strip-types utils/message-text.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import { markdownToPlainText, markdownToTelegramHtml, splitMessageText } from './message-text.ts';

const TELEGRAM_TEXT_LIMIT = 4096;

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

console.log('splitMessageText');
check('short text is one piece', () => {
	assert.deepEqual(splitMessageText('hello', TELEGRAM_TEXT_LIMIT), ['hello']);
});
check('long text splits under the limit, at a space', () => {
	const word = 'abcdefghi ';
	const text = word.repeat(1000); // 10,000 chars
	const parts = splitMessageText(text, TELEGRAM_TEXT_LIMIT);
	assert.ok(parts.length >= 3);
	for (const part of parts) assert.ok(part.length <= TELEGRAM_TEXT_LIMIT);
	assert.equal(parts.join(' ').replace(/\s+/g, ' ').trim(), text.trim());
});
check('prefers a newline break', () => {
	const text = `${'a'.repeat(3000)}\n${'b'.repeat(3000)}`;
	assert.deepEqual(splitMessageText(text, TELEGRAM_TEXT_LIMIT), ['a'.repeat(3000), 'b'.repeat(3000)]);
});
check('a single unbroken run is cut hard at the limit', () => {
	const parts = splitMessageText('x'.repeat(TELEGRAM_TEXT_LIMIT + 10), TELEGRAM_TEXT_LIMIT);
	assert.deepEqual(
		parts.map((p) => p.length),
		[TELEGRAM_TEXT_LIMIT, 10],
	);
});

console.log('markdownToTelegramHtml');
check('the AI menu reply renders bold prices and bullets', () => {
	const md = 'We offer:\n\n- **Salade Angelina**: **€26,00** - Roasted chicken.\n- **Le Mont-Blanc**: **€11,00**';
	assert.equal(
		markdownToTelegramHtml(md),
		'We offer:\n\n• <b>Salade Angelina</b>: <b>€26,00</b> - Roasted chicken.\n• <b>Le Mont-Blanc</b>: <b>€11,00</b>',
	);
});
check('HTML-special characters are escaped', () => {
	assert.equal(markdownToTelegramHtml('Tom & Jerry <3 > 2'), 'Tom &amp; Jerry &lt;3 &gt; 2');
});
check('italic, strikethrough, headings', () => {
	assert.equal(markdownToTelegramHtml('*soft* and _light_ ~~old~~'), '<i>soft</i> and <i>light</i> <s>old</s>');
	assert.equal(markdownToTelegramHtml('## Opening hours'), '<b>Opening hours</b>');
});
check('links become anchors; unsafe schemes stay as text', () => {
	assert.equal(markdownToTelegramHtml('[Book](https://a.example/x_y?a=1&b=2)'), '<a href="https://a.example/x_y?a=1&amp;b=2">Book</a>');
	assert.equal(markdownToTelegramHtml('[x](javascript:alert(1))'), '[x](javascript:alert(1))');
});
check('code is left untouched inside', () => {
	assert.equal(markdownToTelegramHtml('Use `snake_case_name` and **bold**'), 'Use <code>snake_case_name</code> and <b>bold</b>');
	assert.equal(markdownToTelegramHtml('```\na < b && *c*\n```'), '<pre>a &lt; b &amp;&amp; *c*</pre>');
});
check('words with underscores and lone asterisks are not italicised', () => {
	assert.equal(markdownToTelegramHtml('order_id is 5 * 3 = 15'), 'order_id is 5 * 3 = 15');
});
check('quotes become a blockquote', () => {
	assert.equal(markdownToTelegramHtml('> Fresh daily\n> Since 1903\nEnd'), '<blockquote>Fresh daily\nSince 1903</blockquote>\nEnd');
});

console.log('markdownToPlainText');
check('strips the markers, keeps the words and link targets', () => {
	assert.equal(markdownToPlainText('- **Salade**: **€26,00**\n[Menu](https://a.example)'), '• Salade: €26,00\nMenu (https://a.example)');
});

check('the WhatsApp pricing reply: bold markers and the CTA button become plain lines', () => {
	const reply = '- **Free Plan:** **$0/month**, 50 credits\n- **Starter Plan:** **$49/month**\n\n[[cta:Book a Demo|https://replycleverly.com/demo/]]';
	const plain = markdownToPlainText(reply);
	assert.ok(!plain.includes('**') && !plain.includes('[[') && !plain.includes(']]'));
	assert.equal(plain, '• Free Plan: $0/month, 50 credits\n• Starter Plan: $49/month\n\nBook a Demo: https://replycleverly.com/demo/');
});
check('a CTA button without a label falls back to its address', () => {
	assert.equal(markdownToPlainText('[[cta:|https://a.example]]'), 'https://a.example');
});
check('an offer card becomes readable lines', () => {
	assert.equal(
		markdownToPlainText('[[card|title=Summer|price=$9|desc=Fresh|btn=Order|url=https://a.example|tc=Ends Sunday]]'),
		'Summer - $9\nFresh\nOrder: https://a.example\nEnds Sunday',
	);
});
check('an inline image keeps only its address', () => {
	assert.equal(markdownToPlainText('See ![menu](https://a.example/m.png) here'), 'See https://a.example/m.png here');
});
check('running it twice changes nothing', () => {
	const once = markdownToPlainText('**Hi** [x](https://a.example)\n[[cta:Go|https://b.example]]');
	assert.equal(markdownToPlainText(once), once);
});

console.log('widget markup on Telegram');
check('a CTA button becomes a link and renders as an anchor', () => {
	assert.equal(markdownToTelegramHtml('Hi\n[[cta:Book a Demo|https://a.example/d]]'), 'Hi\n<a href="https://a.example/d">Book a Demo</a>');
});

check('Instagram-sized pieces stay under 1000', () => {
	const parts = splitMessageText('word '.repeat(500), 1000);
	assert.ok(parts.length >= 3);
	for (const part of parts) assert.ok(part.length <= 1000);
});

console.log(`\n${passed} passed`);

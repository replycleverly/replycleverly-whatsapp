/**
 * Tests for the rich-media rules: which image reaches the customer, and where
 * tapping it goes. No test framework is configured, so this runs on Node's type
 * stripping:
 *
 *     node --experimental-strip-types utils/rich-media.test.ts
 *     npm test            (from workers/rc-widget-websocket)
 *
 * Exits non-zero on the first failed assertion.
 */
import assert from 'node:assert/strict';

import type { KnowledgeChunk } from './knowledge.ts';
import { applyShowImage, chunksInPromptOrder, chunksPickedByModel, enforceImageLinkOwnership, imageSuppressionReason, reserveMediaSlot, titleMatchedImageChunks } from './rich-media.ts';

let passed = 0;
function check(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`  ✓ ${name}`);
}

const CAP = 8;
const IMG = 'https://cdn.example.com/knowledge/team-1/images/products.png';

/** The image row as the tenant left it: a picture, no link of its own. */
const imageChunk: KnowledgeChunk = { id: 'img-1', content: 'Product and Services', image_url: IMG };
/** A crawled page chunk that carries a CTA but no image. */
const linkChunk: KnowledgeChunk = { id: 'web-1', content: 'Industries we serve', cta_url: 'https://example.com/industries/' };

console.log('rich-media');

// ── enforceImageLinkOwnership ──
check('unwraps an image linked to another chunk CTA', () => {
	const text = `Here you go:\n\n[![](${IMG})](https://example.com/industries/)`;
	const out = enforceImageLinkOwnership(text, [imageChunk, linkChunk]);
	assert.equal(out.text, `Here you go:\n\n![](${IMG})`);
	assert.deepEqual(out.unwrapped, [
		{ imageUrl: IMG, linkUrl: 'https://example.com/industries/', ownerChunkId: 'img-1', ownerCtaUrl: null },
	]);
});

check('keeps the link when the image chunk owns that exact CTA', () => {
	const owned: KnowledgeChunk = { ...imageChunk, cta_url: 'https://example.com/products/' };
	const text = `[![](${IMG})](https://example.com/products/)`;
	const kept = enforceImageLinkOwnership(text, [owned]);
	assert.equal(kept.text, text);
	assert.deepEqual(kept.unwrapped, []);
});

check('unwraps when the owning chunk is not in context', () => {
	const text = `[![](${IMG})](https://example.com/industries/)`;
	const out = enforceImageLinkOwnership(text, [linkChunk]);
	assert.equal(out.text, `![](${IMG})`);
	assert.equal(out.unwrapped[0].ownerChunkId, null);
});

check('preserves alt text and leaves a plain image alone', () => {
	assert.equal(enforceImageLinkOwnership(`[![Our products](${IMG})](https://x.test/)`, [imageChunk]).text, `![Our products](${IMG})`);
	const plain = `Some prose.\n\n![](${IMG})`;
	assert.equal(enforceImageLinkOwnership(plain, [imageChunk]).text, plain);
});

// ── applyShowImage ──
check('appends the retrieved image when the reply wrote none', () => {
	const out = applyShowImage('Here are our products.', [imageChunk], false);
	assert.equal(out.text, `Here are our products.\n\n![](${IMG})`);
	assert.deepEqual(out.appended, { chunkId: 'img-1', linked: false });
});

check('links the appended image only to its own CTA', () => {
	const owned: KnowledgeChunk = { ...imageChunk, cta_url: 'https://example.com/products/' };
	const out = applyShowImage('Here are our products.', [owned], false);
	assert.equal(out.text, `Here are our products.\n\n[![](${IMG})](https://example.com/products/)`);
	assert.deepEqual(out.appended, { chunkId: 'img-1', linked: true });
});

check('never appends a second image', () => {
	const text = `Products:\n\n![](${IMG})`;
	assert.equal(applyShowImage(text, [imageChunk], false).text, text);
	assert.equal(
		applyShowImage(`Products:\n\n[![](${IMG})](https://example.com/products/)`, [imageChunk], false).text,
		`Products:\n\n[![](${IMG})](https://example.com/products/)`,
	);
});

check('does nothing when suppressed or when no chunk carries an image', () => {
	assert.equal(applyShowImage('Plain answer.', [imageChunk], true).text, 'Plain answer.');
	assert.equal(applyShowImage('Plain answer.', [linkChunk], false).text, 'Plain answer.');
});

// ── reserveMediaSlot ──
const textChunk = (n: number): KnowledgeChunk => ({ id: `text-${n}`, content: `Products, phrasing ${n}` });

const logo: KnowledgeChunk = { id: 'logo-1', content: 'API & Webhooks', image_url: 'https://example.com/api.svg', doc_tag: 'REFLINK' };
const logo2: KnowledgeChunk = { id: 'logo-2', content: 'WhatsApp Business', image_url: 'https://example.com/wa.svg', doc_tag: 'REFLINK' };
const logo3: KnowledgeChunk = { id: 'logo-3', content: 'Instagram', image_url: 'https://example.com/ig.svg', doc_tag: 'REFLINK' };

check('appends the dropped images without displacing any selected chunk', () => {
	const selected = Array.from({ length: CAP }, (_, i) => textChunk(i));
	const out = reserveMediaSlot(selected, [...selected, imageChunk]);
	assert.deepEqual(
		out.map((c) => c.id),
		[...selected.map((c) => c.id), 'img-1'],
	);
});

check('offers the model several pictures, so the right one is never decided by one text score', () => {
	const selected = Array.from({ length: CAP }, (_, i) => textChunk(i));
	// The icon is the top-ranked candidate; the products picture is second.
	const out = reserveMediaSlot(selected, [logo, imageChunk, logo2]);
	assert.deepEqual(
		out.slice(CAP).map((c) => c.id),
		['logo-1', 'img-1', 'logo-2'],
	);
});

check('never offers more than the maximum, counting pictures already selected', () => {
	const selected = [textChunk(0), logo];
	const out = reserveMediaSlot(selected, [imageChunk, logo2, logo3]);
	assert.deepEqual(
		out.map((c) => c.id),
		['text-0', 'logo-1', 'img-1', 'logo-2'],
	);
	assert.equal(reserveMediaSlot(out, [logo3]), out);
});

check('candidate order decides which pictures come first, and repeats are dropped', () => {
	const selected = [textChunk(0)];
	assert.deepEqual(
		reserveMediaSlot(selected, [imageChunk, imageChunk, logo]).map((c) => c.id),
		['text-0', 'img-1', 'logo-1'],
	);
	assert.deepEqual(
		reserveMediaSlot(selected, [imageChunk, textChunk(0), logo]).map((c) => c.id),
		['text-0', 'img-1', 'logo-1'],
	);
});

check('is a no-op when media is already selected or none exists', () => {
	const withMedia = [imageChunk, textChunk(0)];
	assert.equal(reserveMediaSlot(withMedia, withMedia), withMedia);
	const noMedia = [textChunk(0), textChunk(1)];
	assert.equal(reserveMediaSlot(noMedia, noMedia), noMedia);
});

// ── titleMatchedImageChunks ──
const productsPicture: KnowledgeChunk = { id: 'pic-1', content: 'Product and Services\nProduct: AI Sales Assistant | ...', image_url: IMG };
const apiIcon: KnowledgeChunk = { id: 'api-1', content: 'API & Webhooks\nConnect ReplyCleverly with your CRM', image_url: 'https://cdn.example.com/api.svg' };
const whatsappIcon: KnowledgeChunk = { id: 'wa-1', content: 'WhatsApp Business Automation\nConnect your account', image_url: 'https://cdn.example.com/wa.svg' };
const context = [textChunk(0), apiIcon, productsPicture, whatsappIcon];
const matched = (message: string) => titleMatchedImageChunks(context, message).map((c) => c.id);

check('a question that uses the picture title words shows that picture', () => {
	assert.deepEqual(matched('Products?'), ['pic-1']);
	assert.deepEqual(matched('Services?'), ['pic-1']);
	assert.deepEqual(matched('Products and Services?'), ['pic-1']);
	assert.deepEqual(matched('What products do you offer?'), ['pic-1']);
});

check('plurals and a single typo on a longer word still match', () => {
	assert.deepEqual(matched('Produtcs?'), ['pic-1']);
	assert.deepEqual(matched('Servics?'), ['pic-1']);
});

check('unrelated questions and icons that are not asked about do not match', () => {
	assert.deepEqual(matched('What are your prices?'), []);
	assert.deepEqual(matched('Where are you located?'), []);
	assert.deepEqual(matched('Hello'), []);
	assert.deepEqual(matched(''), []);
});

check('another picture matches when its own title is asked about', () => {
	assert.deepEqual(matched('Do you have an API?'), ['api-1']);
	assert.deepEqual(matched('Tell me about WhatsApp Business'), ['wa-1']);
});

check('a row with no image, or no title words, never matches', () => {
	const noImage: KnowledgeChunk = { id: 'text-p', content: 'Products and Services\nAll the things' };
	const fillerTitle: KnowledgeChunk = { id: 'pic-2', content: 'About the\nSomething', image_url: IMG };
	assert.deepEqual(titleMatchedImageChunks([noImage, fillerTitle], 'Products and services about the'), []);
});

// ── imageSuppressionReason ──
const turnInput = { noAnswer: false, wholeKb: false, hasQuestionToAnswer: true };

check('a real question about the business may carry a picture', () => {
	assert.equal(imageSuppressionReason({ ...turnInput, message: 'Can you tell me more about your services?' }), null);
});

check('a sign-off never carries a picture', () => {
	assert.equal(imageSuppressionReason({ ...turnInput, message: 'thats it.' }), 'sign_off');
	assert.equal(imageSuppressionReason({ ...turnInput, message: 'No thank you' }), 'sign_off');
	assert.equal(imageSuppressionReason({ ...turnInput, message: 'thanks!' }), 'sign_off');
});

check('non-answers, the whole-KB dump and question-less turns carry none', () => {
	assert.equal(imageSuppressionReason({ ...turnInput, noAnswer: true, message: 'what is your fax number' }), 'no_answer');
	assert.equal(imageSuppressionReason({ ...turnInput, wholeKb: true, message: 'show me products' }), 'unranked_fallback');
	assert.equal(imageSuppressionReason({ ...turnInput, hasQuestionToAnswer: false, message: 'hello' }), 'no_question');
});

// ── chunksPickedByModel: only the pictures the model picked ──
const hoursChunk: KnowledgeChunk = { id: 'hours', content: 'We are open 9 to 5, Sunday to Thursday.' };
const blankChunk: KnowledgeChunk = { id: 'blank', content: '   ' };

check('numbers index the list the model was shown — blanks are dropped first', () => {
	const chunks = [blankChunk, hoursChunk, imageChunk];
	assert.deepEqual(chunksInPromptOrder(chunks).map((c) => c.id), ['hours', 'img-1']);
	assert.deepEqual(chunksPickedByModel(chunks, [2]).map((c) => c.id), ['img-1']);
	assert.deepEqual(chunksPickedByModel(chunks, [1]).map((c) => c.id), ['hours']);
});

check('picking the hours line shows no picture from a nearby image line', () => {
	const chunks = [hoursChunk, imageChunk];
	const used = chunksPickedByModel(chunks, [1]);
	assert.equal(applyShowImage('We are open 9 to 5.', used, false).text, 'We are open 9 to 5.');
});

check('picking the image line shows that picture, even when the facts came from a text twin', () => {
	const chunks = [hoursChunk, imageChunk];
	const used = chunksPickedByModel(chunks, [2]);
	assert.equal(applyShowImage('Here are our services.', used, false).text, `Here are our services.\n\n![](${IMG})`);
});

check('unknown, repeated or missing line numbers pick nothing extra — and null means none', () => {
	const chunks = [hoursChunk, imageChunk];
	assert.deepEqual(chunksPickedByModel(chunks, [9, 0, -1, 1.5]).map((c) => c.id), []);
	assert.deepEqual(chunksPickedByModel(chunks, [2, 2]).map((c) => c.id), ['img-1']);
	assert.deepEqual(chunksPickedByModel(chunks, null), []);
	assert.deepEqual(chunksPickedByModel(chunks, []), []);
});

console.log(`rich-media: ${passed} passed`);

#!/usr/bin/env node
/**
 * Local test environment for the chat widget.
 *
 * Simulates the production three-origin setup on localhost:
 *   - site  (default :5502) — a fake customer website embedding the widget
 *     ("outside script"); serves a generated index.html plus script.js read
 *     live from public/widget/ with API/WS/frame URLs patched to localhost.
 *   - frame (default :3001) — the widget iframe host; serves frame.html
 *     verbatim from public/widget/.
 *   - the worker itself must be running separately: `npm run dev` (:8787).
 *
 * Files are read from public/widget on every request, so edits to the real
 * widget source are picked up on browser refresh — nothing is copied.
 *
 * Usage:
 *   node local-test/serve.mjs [--token widget_xxx] [--worker http://localhost:8787]
 *                             [--site-port 5502] [--frame-port 3001]
 *   npm run test:widget
 *
 * The widget token must reference an active row in chatbot_scripts (with an
 * active team) in the Supabase project the worker's dev env points at.
 */

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
// The embed script lives in widget/src (built to widget/dist by
// scripts/build-widget.mjs); frame.html is still served verbatim from
// public/widget.
const WIDGET_SCRIPT_SRC = resolve(__dirname, '../../../widget/src/script.js');
const WIDGET_SRC_DIR = resolve(__dirname, '../../../public/widget');

// ── CLI args ────────────────────────────────────────────────────────────────
function arg(name, fallback) {
	const index = process.argv.indexOf(`--${name}`);
	return index !== -1 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const TOKEN = arg('token', process.env.WIDGET_TOKEN ?? 'widget_f519ea6ccfdb1277207f0f4b');
const WORKER_HTTP = arg('worker', 'http://localhost:8787').replace(/\/$/, '');
const WORKER_WS = WORKER_HTTP.replace(/^http/, 'ws');
const SITE_PORT = Number(arg('site-port', 5502));
const FRAME_PORT = Number(arg('frame-port', 3001));
const FRAME_ORIGIN = `http://localhost:${FRAME_PORT}`;

// ── Live-patched widget script ──────────────────────────────────────────────
// The script reads its three hosts from RC_WIDGET_API_BASE / RC_WIDGET_WS_BASE /
// RC_WIDGET_FRAME_ORIGIN, which esbuild `define`s at build time. Serving the
// raw source, those identifiers are simply declared ahead of it.
function buildPatchedScript() {
	const source = readFileSync(WIDGET_SCRIPT_SRC, 'utf8');
	const defines =
		`const RC_WIDGET_API_BASE = ${JSON.stringify(WORKER_HTTP)};\n` +
		`const RC_WIDGET_WS_BASE = ${JSON.stringify(WORKER_WS)};\n` +
		`const RC_WIDGET_FRAME_ORIGIN = ${JSON.stringify(FRAME_ORIGIN)};\n`;
	return defines + source;
}

function buildIndexHtml() {
	return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Chat widget — local test</title>
  <style>
    body { font-family: -apple-system, system-ui, sans-serif; margin: 40px auto; max-width: 640px; line-height: 1.5; }
    code { background: #f2f2f2; padding: 2px 5px; border-radius: 4px; }
  </style>
</head>
<body>
  <h1>Widget local test page</h1>
  <p>This page plays the role of a customer website embedding the chat widget.</p>
  <ul>
    <li>Worker: <code>${WORKER_HTTP}</code> (run <code>npm run dev</code> in workers/rc-widget-websocket)</li>
    <li>Frame host: <code>${FRAME_ORIGIN}</code></li>
    <li>Widget token: <code>${TOKEN}</code></li>
  </ul>
  <p>The chat bubble should appear bottom-right. Open it and send a message; it lands in the ChatRoom Durable Object on the local worker.</p>

  <script>
    window.ReplyCleverly = { token: ${JSON.stringify(TOKEN)} };
  </script>
  <script src="./script.js"></script>
</body>
</html>
`;
}

// ── Servers ─────────────────────────────────────────────────────────────────
const COMMON_HEADERS = { 'Cache-Control': 'no-store' };

function send(res, status, body, contentType) {
	res.writeHead(status, {
		...COMMON_HEADERS,
		'Content-Type': contentType,
	});
	res.end(body);
}

function handleError(res, error) {
	console.error(error);
	send(res, 500, `serve.mjs error: ${error.message}\n`, 'text/plain');
}

const siteServer = createServer((req, res) => {
	try {
		const path = new URL(req.url, `http://localhost:${SITE_PORT}`).pathname;
		if (path === '/' || path === '/index.html') {
			return send(res, 200, buildIndexHtml(), 'text/html; charset=utf-8');
		}
		if (path === '/script.js') {
			return send(res, 200, buildPatchedScript(), 'text/javascript; charset=utf-8');
		}
		return send(res, 404, 'Not found\n', 'text/plain');
	} catch (error) {
		handleError(res, error);
	}
});

const frameServer = createServer((req, res) => {
	try {
		const path = new URL(req.url, FRAME_ORIGIN).pathname;
		// script.js requests `${FRAME_ORIGIN}/widget/frame.html` (matches the R2
		// object key); `/frame.html` is accepted too for older embeds.
		if (path === '/widget/frame.html' || path === '/frame.html') {
			const html = readFileSync(join(WIDGET_SRC_DIR, 'frame.html'), 'utf8');
			return send(res, 200, html, 'text/html; charset=utf-8');
		}
		return send(res, 404, 'Not found\n', 'text/plain');
	} catch (error) {
		handleError(res, error);
	}
});

// Fail fast if the widget sources are missing or the patch no longer applies.
buildPatchedScript();
readFileSync(join(WIDGET_SRC_DIR, 'frame.html'));

siteServer.listen(SITE_PORT, () => {
	console.log(`site  → http://localhost:${SITE_PORT}  (token: ${TOKEN})`);
});
frameServer.listen(FRAME_PORT, () => {
	console.log(`frame → ${FRAME_ORIGIN}/widget/frame.html`);
});
console.log(`worker expected at ${WORKER_HTTP} — start it with: npm run dev`);

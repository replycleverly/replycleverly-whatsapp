// Build the embeddable chat widget: bundle + minify widget/src/script.js into
// widget/dist/script.js. The three backend hosts are injected here (esbuild
// `define`) so dev and prod builds differ only by env vars — the source keeps
// production defaults as fallbacks.
//
//   RC_WIDGET_API_BASE      HTTPS base for the widget worker (config/messages)
//   RC_WIDGET_WS_BASE       WSS base for the live socket
//   RC_WIDGET_FRAME_ORIGIN  origin of the widget iframe (postMessage target)
//
// Run: npm run build:widget   (CI runs this before deploy:widget)
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

// Production defaults — kept in sync with the fallbacks in widget/src/script.js.
const DEFAULTS = {
  RC_WIDGET_API_BASE: "https://rc-widget-websocket-production.replycleverly.workers.dev",
  RC_WIDGET_WS_BASE: "wss://rc-widget-websocket-production.replycleverly.workers.dev",
  RC_WIDGET_FRAME_ORIGIN: "https://cdn.replycleverly.xyz",
};

// esbuild `define` needs each value as a JSON-encoded string literal. Every
// identifier the source references MUST be defined here or it becomes an
// undefined global at runtime — so we always emit all three.
const define = Object.fromEntries(
  Object.entries(DEFAULTS).map(([key, fallback]) => {
    const value = process.env[key]?.trim() || fallback;
    return [key, JSON.stringify(value)];
  }),
);

const result = await build({
  entryPoints: [resolve(root, "widget/src/script.js")],
  outfile: resolve(root, "widget/dist/script.js"),
  bundle: true,
  minify: true,
  format: "iife",
  // Broad target — the widget lands on arbitrary customer sites, some old.
  target: ["es2018"],
  legalComments: "none",
  define,
  metafile: true,
  logLevel: "info",
});

const out = result.metafile.outputs["widget/dist/script.js"];
const bytes = out ? out.bytes : 0;
console.log(
  `widget built → widget/dist/script.js (${(bytes / 1024).toFixed(1)} KB minified)`,
);
for (const [key] of Object.entries(DEFAULTS)) {
  const source = process.env[key]?.trim() ? "env" : "default";
  console.log(`  ${key} = ${JSON.parse(define[key])} (${source})`);
}

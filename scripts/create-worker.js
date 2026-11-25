#!/usr/bin/env node
/**
 * Create Cloudflare Workers for the projects under workers/ via the REST API,
 * connect them to GitHub with Workers Builds (native git integration), and
 * upload their runtime secrets.
 *
 * Usage:
 *   node scripts/create-worker.js billing-cron audit-archive   # specific workers/<dir>s
 *   node scripts/create-worker.js --all                        # every dir under workers/
 *
 * Configuration comes from scripts/env.txt (local, gitignored) or, in CI,
 * either $WORKERS_ENV holding the full env.txt content, or GitHub-native
 * environment secrets/variables dumped via $WORKERS_SECRETS_JSON /
 * $WORKERS_VARS_JSON (= toJSON(secrets)/toJSON(vars); see the provision
 * workflow). In JSON mode, RC_BILLING_CRON__CRON_SECRET means "secret
 * CRON_SECRET for worker rc-billing-cron"; unprefixed keys are script
 * config. Top-level keys can also be plain environment variables.
 * env.txt format (see env.example.txt):
 *   - top-level KEY=VALUE lines configure this script (Cloudflare/GitHub auth)
 *   - a [worker-name] section (the "name" from that worker's wrangler.jsonc)
 *     holds KEY=VALUE pairs uploaded as that worker's runtime secrets
 *   - section keys starting with "_" are per-worker config, not secrets:
 *     _DEPLOY_COMMAND   overrides the trigger's deploy command (e.g. to pass
 *                       `--env staging` for workers whose config lives in a
 *                       named environment)
 *     _PATH_INCLUDES    comma-separated build watch paths (default
 *                       workers/<dir>/*) — wildcards only at start/end
 *     _PATH_EXCLUDES    comma-separated paths that never trigger a build
 *                       (default *.md)
 *
 * What it does per worker (idempotent — safe to re-run):
 *   1. Reads workers/<dir>/wrangler.jsonc for the worker name.
 *   2. Creates the Worker if it doesn't exist (a placeholder script; the real
 *      code ships on the first git build). Existing Workers are never touched.
 *   3. Uploads the [worker-name] env values as runtime secrets.
 *   4. Connects the GitHub repo (PUT /builds/repos/connections) and creates a
 *      production build trigger scoped to /workers/<dir> that runs
 *      `npx wrangler deploy` on pushes to PRODUCTION_BRANCH.
 *
 * One-time prerequisite (Cloudflare limitation): the Cloudflare GitHub App
 * must be installed once via the dashboard — any Worker → Settings → Builds
 * → Connect → GitHub. After that, everything here works headlessly.
 *
 * API token needs: Account → Workers Scripts:Edit and Workers Builds
 * Configuration:Edit.
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const WORKERS_DIR = path.join(ROOT, "workers");
const ENV_FILE = path.join(__dirname, "env.txt");
const CF_API = "https://api.cloudflare.com/client/v4";

const PLACEHOLDER_MODULE = `export default {
  fetch() {
    return new Response("Placeholder worker — real code deploys via Workers Builds on the next push.", { status: 503 });
  },
};
`;

function fail(msg) {
  console.error(`\nERROR: ${msg}`);
  process.exit(1);
}

/** Top-level KEY=VALUE lines + [worker-name] sections. */
function parseEnv(text) {
  const global = {};
  const sections = {};
  let current = global;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const section = line.match(/^\[(.+)\]$/);
    if (section) {
      current = sections[section[1].trim()] ??= {};
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && value) current[key] = value;
  }
  return { global, sections };
}

/**
 * Config sources, in order:
 *   1. $WORKERS_ENV — the full env.txt content in one variable (CI: store
 *      scripts/env.txt as a single GitHub Actions secret)
 *   2. scripts/env.txt — local runs
 * Top-level keys additionally fall back to individual process.env vars, and
 * GITHUB_OWNER/GITHUB_REPO to $GITHUB_REPOSITORY (set by GitHub Actions).
 */
function loadEnv() {
  const parsed = process.env.WORKERS_ENV
    ? parseEnv(process.env.WORKERS_ENV)
    : fs.existsSync(ENV_FILE)
      ? parseEnv(fs.readFileSync(ENV_FILE, "utf8"))
      : { global: {}, sections: {} };
  // GitHub-native mode: the workflow dumps the secrets/vars contexts as JSON.
  // Keys like RC_BILLING_CRON__CRON_SECRET go to section "RC_BILLING_CRON"
  // (matched against the worker name, uppercased with _ for non-alphanumerics);
  // everything else is top-level config. env.txt entries win on conflict.
  for (const src of ["WORKERS_VARS_JSON", "WORKERS_SECRETS_JSON"]) {
    if (!process.env[src]) continue;
    let ctx;
    try {
      ctx = JSON.parse(process.env[src]);
    } catch {
      fail(`$${src} is not valid JSON`);
    }
    for (const [key, value] of Object.entries(ctx)) {
      if (typeof value !== "string" || !value) continue;
      const sep = key.indexOf("__");
      if (sep > 0) {
        const section = (parsed.sections[key.slice(0, sep)] ??= {});
        section[key.slice(sep + 2)] ??= value;
      } else {
        parsed.global[key] ??= value;
      }
    }
  }
  for (const key of [
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "GITHUB_OWNER",
    "GITHUB_REPO",
    "GITHUB_TOKEN",
    "PRODUCTION_BRANCH",
  ]) {
    if (!parsed.global[key] && process.env[key]) {
      parsed.global[key] = process.env[key];
    }
  }
  if (
    (!parsed.global.GITHUB_OWNER || !parsed.global.GITHUB_REPO) &&
    process.env.GITHUB_REPOSITORY
  ) {
    const [owner, repo] = process.env.GITHUB_REPOSITORY.split("/");
    parsed.global.GITHUB_OWNER ||= owner;
    parsed.global.GITHUB_REPO ||= repo;
  }
  return parsed;
}

/** Good enough for wrangler.jsonc: strip comments and trailing commas. */
function parseJsonc(text) {
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/([,{[\s])\/\/[^"\n]*$/gm, "$1")
    .replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(stripped);
}

function makeCfClient(token, accountId) {
  return async function cf(method, apiPath, { body, formData } = {}) {
    const res = await fetch(`${CF_API}/accounts/${accountId}${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: formData ?? (body ? JSON.stringify(body) : undefined),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.success === false) {
      const errors = (json.errors || [])
        .map((e) => `${e.code}: ${e.message}`)
        .join("; ");
      throw new Error(
        `${method} ${apiPath} → ${res.status}${errors ? ` — ${errors}` : ""}`,
      );
    }
    return json.result;
  };
}

async function githubRepo(owner, repo, token) {
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
    headers: {
      "User-Agent": "create-worker-script",
      Accept: "application/vnd.github+json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) {
    fail(
      `GitHub lookup of ${owner}/${repo} failed (${res.status}). ` +
        `If the repo is private, set GITHUB_TOKEN in scripts/env.txt.`,
    );
  }
  const json = await res.json();
  return {
    repoId: String(json.id),
    repoName: json.name,
    ownerId: String(json.owner.id),
    ownerLogin: json.owner.login,
    defaultBranch: json.default_branch,
  };
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--all");
  const all = process.argv.includes("--all");

  const dirs = all
    ? fs
        .readdirSync(WORKERS_DIR)
        .filter((d) =>
          fs.existsSync(path.join(WORKERS_DIR, d, "wrangler.jsonc")),
        )
    : args;
  if (dirs.length === 0) {
    fail(
      "Nothing to do. Usage: node scripts/create-worker.js <workers-dir>... | --all",
    );
  }
  for (const dir of dirs) {
    if (!fs.existsSync(path.join(WORKERS_DIR, dir, "wrangler.jsonc"))) {
      fail(`workers/${dir}/wrangler.jsonc not found`);
    }
  }

  const { global: cfg, sections } = loadEnv();
  for (const key of [
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "GITHUB_OWNER",
    "GITHUB_REPO",
  ]) {
    if (!cfg[key]) {
      fail(
        `${key} is not set. Provide it in scripts/env.txt, as an env var, ` +
          `or via $WORKERS_ENV (full env.txt content).`,
      );
    }
  }

  const cf = makeCfClient(cfg.CLOUDFLARE_API_TOKEN, cfg.CLOUDFLARE_ACCOUNT_ID);

  console.log(`Looking up GitHub repo ${cfg.GITHUB_OWNER}/${cfg.GITHUB_REPO}…`);
  const repo = await githubRepo(
    cfg.GITHUB_OWNER,
    cfg.GITHUB_REPO,
    cfg.GITHUB_TOKEN,
  );
  const branch = cfg.PRODUCTION_BRANCH || repo.defaultBranch;

  console.log("Connecting repo to Cloudflare Workers Builds…");
  let connection;
  try {
    connection = await cf("PUT", "/builds/repos/connections", {
      body: {
        provider_type: "github",
        provider_account_id: repo.ownerId,
        provider_account_name: repo.ownerLogin,
        repo_id: repo.repoId,
        repo_name: repo.repoName,
      },
    });
  } catch (err) {
    fail(
      `${err.message}\nIf this is the first time: install the Cloudflare GitHub App once via ` +
        `dashboard → any Worker → Settings → Builds → Connect → GitHub, then re-run.`,
    );
  }
  const repoConnectionUuid =
    connection.repo_connection_uuid ?? connection.uuid ?? connection.id;
  if (!repoConnectionUuid) {
    fail(
      `Could not find a connection uuid in response: ${JSON.stringify(connection)}`,
    );
  }

  const tokens = await cf("GET", "/builds/tokens");
  const tokenList = Array.isArray(tokens) ? tokens : (tokens?.tokens ?? []);
  const buildTokenUuid = tokenList[0]?.build_token_uuid ?? tokenList[0]?.uuid;
  if (!buildTokenUuid) {
    fail(
      "No Workers Builds token found on this account. Install the Cloudflare GitHub App " +
        "once via the dashboard (Settings → Builds → Connect) to provision one.",
    );
  }

  for (const dir of dirs) {
    await setUpWorker({
      cf,
      dir,
      sections,
      branch,
      repoConnectionUuid,
      buildTokenUuid,
    });
  }
  console.log("\nAll done.");
}

async function setUpWorker({
  cf,
  dir,
  sections,
  branch,
  repoConnectionUuid,
  buildTokenUuid,
}) {
  const wrangler = parseJsonc(
    fs.readFileSync(path.join(WORKERS_DIR, dir, "wrangler.jsonc"), "utf8"),
  );
  const name = wrangler.name;
  console.log(`\n=== workers/${dir} → worker "${name}"`);

  const scripts = await cf("GET", "/workers/scripts");
  let script = scripts.find((s) => s.id === name);

  if (script) {
    console.log("  worker already exists — leaving its code untouched");
  } else {
    console.log("  creating worker (placeholder script)…");
    const metadata = {
      main_module: "index.mjs",
      compatibility_date: wrangler.compatibility_date || "2026-01-01",
    };
    const formData = new FormData();
    formData.append(
      "metadata",
      new Blob([JSON.stringify(metadata)], { type: "application/json" }),
    );
    formData.append(
      "index.mjs",
      new Blob([PLACEHOLDER_MODULE], {
        type: "application/javascript+module",
      }),
      "index.mjs",
    );
    await cf("PUT", `/workers/scripts/${name}`, { formData });
    script = (await cf("GET", "/workers/scripts")).find((s) => s.id === name);
  }
  if (!script?.tag) fail(`Could not resolve the tag for worker "${name}"`);

  const namePrefix = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const section = { ...sections[namePrefix], ...sections[name] };
  const config = {};
  const secrets = {};
  for (const [key, value] of Object.entries(section)) {
    (key.startsWith("_") ? config : secrets)[key] = value;
  }
  const secretNames = Object.keys(secrets);
  if (secretNames.length === 0) {
    console.log(`  no [${name}] section in env.txt — skipping secrets`);
  }
  for (const key of secretNames) {
    console.log(`  setting secret ${key}`);
    await cf("PUT", `/workers/scripts/${name}/secrets`, {
      body: { name: key, text: secrets[key], type: "secret_text" },
    });
  }

  const triggersRes = await cf("GET", `/builds/workers/${script.tag}/triggers`);
  const triggers = Array.isArray(triggersRes)
    ? triggersRes
    : (triggersRes?.triggers ?? []);
  const triggerName = `deploy-${name}`;
  if (triggers.some((t) => t.trigger_name === triggerName)) {
    console.log("  build trigger already exists — skipping");
    return;
  }

  console.log(
    `  creating build trigger (branch "${branch}", root /workers/${dir})…`,
  );
  await cf("POST", "/builds/triggers", {
    body: {
      external_script_id: script.tag,
      repo_connection_uuid: repoConnectionUuid,
      build_token_uuid: buildTokenUuid,
      trigger_name: triggerName,
      build_command: "",
      deploy_command: config._DEPLOY_COMMAND || "npx wrangler deploy",
      root_directory: `/workers/${dir}`,
      branch_includes: [branch],
      branch_excludes: [],
      path_includes: config._PATH_INCLUDES
        ? config._PATH_INCLUDES.split(",").map((p) => p.trim())
        : [`workers/${dir}/*`],
      // README/docs changes shouldn't burn build minutes
      path_excludes: config._PATH_EXCLUDES
        ? config._PATH_EXCLUDES.split(",").map((p) => p.trim())
        : ["*.md"],
    },
  });
  console.log("  connected — pushes to the branch now build & deploy it");
}

main().catch((err) => fail(err.stack || err.message));

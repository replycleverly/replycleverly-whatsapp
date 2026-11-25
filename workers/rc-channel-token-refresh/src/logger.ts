/**
 * Structured logging for Workers Logs.
 *
 * Every line is emitted as ONE JSON object, never a formatted string:
 *
 *   log.info("message_posted", { convId, teamId, durationMs: 42 });
 *   // → { event: "message_posted", level: "info", component: "chat_room",
 *   //     convId: "…", teamId: "…", durationMs: 42 }
 *
 * Cloudflare indexes each key of that object as its own field, so the logs can
 * be filtered in the dashboard / Logs Engine with plain field queries
 * (`$.event = "message_posted"`, `$.status = "error"`, `$.durationMs > 1000`)
 * instead of substring-matching a human sentence.
 *
 * Conventions — keep these stable, they are what makes the logs queryable:
 *   event      snake_case name of what happened, unique enough to grep for.
 *              Past tense for outcomes (`message_posted`, `insert_failed`),
 *              plain verb for starts (`posting_message`).
 *   component  which subsystem emitted it (bound once per module).
 *   fn         the enclosing function, when it narrows things usefully.
 *   status     "success" | "error" | "skipped" — set it on the line that ends
 *              an operation so success/failure rates are one query.
 *   durationMs how long the operation took (see `startTimer`).
 *   error      an Error or a message; Errors are expanded into
 *              error/errorName/errorStack (JSON.stringify(new Error) is `{}`).
 *
 * Identifiers (convId, teamId, visitorId, agentId, messageId …) go in as their
 * own fields — never interpolated into the event name — so one conversation can
 * be pulled out of the stream with `$.convId = "…"`.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

/** Extra key/values merged into the emitted JSON object. */
export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  /** Derive a logger that stamps `fields` onto every line (e.g. per-request ids). */
  child(fields: LogFields): Logger;
}

const MAX_STACK_CHARS = 2000;

/** Console method per level, so Workers Logs records the right severity. */
const sinks: Record<LogLevel, (payload: unknown) => void> = {
  debug: (payload) => console.debug(payload),
  info: (payload) => console.info(payload),
  warn: (payload) => console.warn(payload),
  error: (payload) => console.error(payload),
};

/** Errors serialize to `{}` through JSON — flatten them into readable fields. */
function expandError(key: string, value: Error, out: LogFields): void {
  const prefix = key === "error" ? "error" : key;
  out[prefix] = value.message || value.name;
  out[`${prefix}Name`] = value.name;
  if (typeof value.stack === "string" && value.stack.length > 0) {
    out[`${prefix}Stack`] = value.stack.slice(0, MAX_STACK_CHARS);
  }
  const cause = (value as Error & { cause?: unknown }).cause;
  if (cause !== undefined) {
    out[`${prefix}Cause`] = cause instanceof Error ? cause.message : cause;
  }
}

/** Drop undefined keys and flatten Errors so the line stays a flat, queryable object. */
function normalize(fields: LogFields | undefined, out: LogFields): void {
  if (!fields) return;
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (value instanceof Error) {
      expandError(key, value, out);
      continue;
    }
    out[key] = value;
  }
}

function emit(level: LogLevel, component: string, base: LogFields, event: string, fields?: LogFields): void {
  const payload: LogFields = { event, level, component };
  normalize(base, payload);
  normalize(fields, payload);
  sinks[level](payload);
}

/**
 * Bind a logger to a subsystem. Create one per module:
 *
 *   const log = createLogger("chat_room");
 */
export function createLogger(component: string, base: LogFields = {}): Logger {
  return {
    debug: (event, fields) => emit("debug", component, base, event, fields),
    info: (event, fields) => emit("info", component, base, event, fields),
    warn: (event, fields) => emit("warn", component, base, event, fields),
    error: (event, fields) => emit("error", component, base, event, fields),
    child: (fields) => createLogger(component, { ...base, ...fields }),
  };
}

/**
 * Start a stopwatch for the `durationMs` field:
 *
 *   const elapsed = startTimer();
 *   …
 *   log.info("embedding_generated", { durationMs: elapsed(), status: "success" });
 */
export function startTimer(): () => number {
  const startedAt = Date.now();
  return () => Date.now() - startedAt;
}

/**
 * Truncated single-line copy of user-authored text (message bodies, prompts) so
 * a log line stays readable and bounded: `{ content: preview(text) }`.
 */
export function preview(text: string | null | undefined, max = 200): string | null {
  if (typeof text !== "string") return null;
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length === 0) return null;
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** Message of an unknown thrown value, for `{ error: toErrorMessage(err) }`. */
export function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

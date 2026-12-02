/**
 * Keep database query text and bound values out of logs and responses.
 *
 * drizzle-orm 0.44 and later wrap driver errors in DrizzleQueryError, whose message is
 * "Failed query: <sql> params: <every bound value>". Those values can be API keys, emails,
 * names and so on. Postgres errors also carry a `detail` such as "Key (email)=(a@b.c) already exists".
 * This module reduces such errors to a short, value-free summary.
 */

/** Postgres error code, whether the error is the driver error or a drizzle wrapper around it. */
export function dbErrorCode(err: any): string | undefined {
  const code = err?.cause?.code ?? err?.code;
  return typeof code === "string" ? code : undefined;
}

export function isDbError(err: any): boolean {
  if (!err || typeof err !== "object") return false;
  if (err.name === "DrizzleQueryError") return true;
  if (typeof err.query === "string" && "params" in err) return true;
  const inner = err.cause ?? err;
  // pg DatabaseError: has a severity and may carry row values in `detail`.
  return typeof inner?.severity === "string" || typeof inner?.detail === "string";
}

/** One line with no SQL text, no parameters and no row values. */
export function summarizeDbError(err: any): string {
  const inner = err?.cause ?? err;
  const parts = [`${err?.name ?? "Error"} (database)`];
  const code = dbErrorCode(err);
  if (code) parts.push(`code=${code}`);
  if (typeof inner?.constraint === "string") parts.push(`constraint=${inner.constraint}`);
  if (typeof inner?.table === "string") parts.push(`table=${inner.table}`);
  return parts.join(" ");
}

/** Cut query text and parameters out of a string. */
export function stripQueryDetail(text: string): string {
  const at = text.indexOf("Failed query:");
  if (at === -1) return text;
  return text.slice(0, at) + "Failed query: [SQL and parameters removed]";
}

function sanitizeArg(arg: unknown, depth = 0): unknown {
  if (typeof arg === "string") return stripQueryDetail(arg);
  // Plain objects and arrays (for example `{ error: err.message }`), a few levels deep.
  if (depth < 3 && Array.isArray(arg)) return arg.map((v) => sanitizeArg(v, depth + 1));
  if (depth < 3 && arg && typeof arg === "object" && Object.getPrototypeOf(arg) === Object.prototype) {
    return Object.fromEntries(Object.entries(arg).map(([k, v]) => [k, sanitizeArg(v, depth + 1)]));
  }
  if (arg instanceof Error || isDbError(arg)) {
    if (isDbError(arg)) return summarizeDbError(arg);
    const msg = (arg as Error).message;
    if (typeof msg === "string" && msg.includes("Failed query:")) return stripQueryDetail(msg);
  }
  return arg;
}

let installed = false;
/**
 * Wrap console.log/warn/error so database errors and "Failed query" text are summarised before
 * they are written, wherever in the app they are logged. Call once, before routes are registered.
 */
export function installSafeConsole(): void {
  if (installed) return;
  installed = true;
  for (const method of ["log", "info", "warn", "error"] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => original(...args.map(sanitizeArg));
  }
}

/** Message that is safe to send to a client. Only errors that mark themselves exposable keep their text. */
export function clientSafeMessage(err: any, status: number): string {
  if (status >= 500) return "Internal Server Error";
  return err?.expose === true && typeof err?.message === "string" ? err.message : "Request failed";
}

import type { ErrorRequestHandler } from "express";

/** Final Express error handler: safe client message, summarised log line, no rethrow. */
export const globalErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  const status = Number(err?.status || err?.statusCode) || 500;
  if (res.headersSent) return next(err);
  res.status(status).json({ message: clientSafeMessage(err, status) });
  console.error("[error]", isDbError(err) ? summarizeDbError(err) : String(err?.message ?? err));
};

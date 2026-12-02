import type { RequestHandler } from "express";

/** Mask an email for logs: first character and domain only. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

/** Strip emails and long token-like strings from text before it is logged. */
export function redactForLog(text: unknown): string {
  return String(text ?? "")
    // Only the address itself is replaced, so a path such as /api/x/a@b.co keeps its prefix.
    .replace(/[A-Za-z0-9._%+\-]+(?:@|%40)[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/[A-Za-z0-9_\-]{24,}/g, "[token]")
    .slice(0, 200);
}

/**
 * The Postgres error code of a failed query. Newer drizzle versions wrap the driver error in a
 * DrizzleQueryError and move the code to `cause`; older ones leave it on the error itself.
 */
export function dbErrorCode(err: unknown): string | undefined {
  const e = err as { cause?: { code?: unknown }; code?: unknown } | null | undefined;
  const code = e?.cause?.code ?? e?.code;
  return typeof code === "string" ? code : undefined;
}

/**
 * One safe line for an error: name, database code and a redacted message. Database errors from
 * drizzle carry the SQL and every bound value ("Failed query: ... params: ..."), so everything from
 * there on is dropped. Never log the error object itself.
 */
export function describeError(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { name?: string; message?: unknown };
    const code = dbErrorCode(err);
    const raw = typeof e.message === "string" ? e.message : "";
    const msg = raw.replace(/Failed query:[\s\S]*/i, "Failed query").replace(/\bparams:[\s\S]*/i, "");
    return redactForLog(`${e.name ?? "Error"}${code ? ` [${code}]` : ""}: ${msg}`);
  }
  return redactForLog(err);
}

/** console.error with the error reduced to describeError(). */
export function logError(message: string, err?: unknown): void {
  console.error(message, describeError(err));
}

/**
 * Log one line per /api request: method, route, status and duration.
 * Response bodies are never logged. The route template (for example
 * /api/owner-response/:token) is logged instead of the raw path when the request matched a route,
 * so tokens and codes in a path do not reach the logs. Query strings are never logged.
 */
export function requestLogger(write: (line: string) => void): RequestHandler {
  return (req, res, next) => {
    const start = Date.now();
    const rawPath = req.path;
    res.on("finish", () => {
      if (!rawPath.startsWith("/api")) return;
      const route = typeof req.route?.path === "string" ? `${req.baseUrl}${req.route.path}` : redactForLog(rawPath);
      write(`${req.method} ${route} ${res.statusCode} in ${Date.now() - start}ms`);
    });
    next();
  };
}

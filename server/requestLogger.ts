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
    .replace(/[^\s@<>"']+@[^\s@<>"']+/g, "[email]")
    .replace(/[A-Za-z0-9_\-]{24,}/g, "[token]")
    .slice(0, 200);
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

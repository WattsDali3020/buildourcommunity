import { Request, Response, NextFunction } from "express";

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

// One store per limiter, so two limiters on the same path never count each other's requests.
const rateLimitStores: Array<Map<string, RateLimitEntry>> = [];

interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
  /** Requests for which this limiter does nothing (for example a path with its own limiter). */
  skip?: (req: Request) => boolean;
  /** Do not count requests that end in a 4xx/5xx response (except this limiter's own 429). */
  skipFailedRequests?: boolean;
  /** "path" (default): one bucket per IP and normalised path. "ip": one bucket per IP for every route using this limiter. */
  keyBy?: "path" | "ip";
}

/**
 * Normalise a request path into a rate-limit key so spelling variants share one bucket:
 * lower case, repeated and trailing slashes removed, percent-escapes decoded, and id-like
 * segments (any segment with a digit, or 20+ letters/digits) collapsed to ":id" so that
 * changing the id in the path does not give a fresh bucket.
 */
export function normalizeRateLimitPath(rawPath: string): string {
  let path = rawPath;
  try { path = decodeURIComponent(path); } catch { /* keep the raw path */ }
  const segments = path
    .toLowerCase()
    .split("/")
    .filter(Boolean)
    .map((seg) => (/\d/.test(seg) || /^[a-z0-9_-]{20,}$/.test(seg) ? ":id" : seg));
  return "/" + segments.join("/");
}

export function rateLimit(options: RateLimitOptions) {
  const { windowMs, maxRequests, message = "Too many requests, please try again later", skip, skipFailedRequests, keyBy = "path" } = options;
  const rateLimitStore = new Map<string, RateLimitEntry>();
  rateLimitStores.push(rateLimitStore);
  
  return (req: Request, res: Response, next: NextFunction) => {
    if (skip && skip(req)) return next();
    const key = keyBy === "ip" ? `${req.ip}` : `${req.ip}-${normalizeRateLimitPath(req.path)}`;
    const now = Date.now();
    
    const entry = rateLimitStore.get(key);
    
    let counted: RateLimitEntry;
    if (!entry || now > entry.resetTime) {
      counted = { count: 1, resetTime: now + windowMs };
      rateLimitStore.set(key, counted);
    } else {
      if (entry.count >= maxRequests) {
        return res.status(429).json({ error: message });
      }
      entry.count++;
      counted = entry;
    }

    if (skipFailedRequests) {
      res.on("finish", () => {
        if (res.statusCode >= 400 && counted.count > 0) counted.count--;
      });
    }
    return next();
  };
}

// Rejected purchase requests (validation, price mismatch, and so on) do not use up the allowance.
export const purchaseRateLimit = rateLimit({
  windowMs: 60 * 1000,
  maxRequests: 10,
  skipFailedRequests: true,
  message: "Too many purchase attempts, please wait a minute",
});

export const voteRateLimit = rateLimit({
  windowMs: 60 * 1000,
  maxRequests: 20,
  message: "Too many votes, please wait a minute",
});

export const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: "Too many authentication attempts, please try again later",
});

// Sign-in start and callback. Looser than authRateLimit because several people can share one IP.
export const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  maxRequests: 40,
  keyBy: "ip",
  message: "Too many sign-in attempts, please try again later",
});

// Access-code and invite-code guessing on private offerings (every attempt counts, wrong or right).
export const accessGuessRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  keyBy: "ip",
  message: "Too many access attempts, please try again later",
});

// RevitaScore key lookups: a per-IP ceiling on top of each key's own daily quota.
export const apiKeyLookupRateLimit = rateLimit({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyBy: "ip",
  message: "Too many requests, please try again later",
});

// The purchase routes have their own limiter above; rejected purchase POSTs must not lock out a valid one.
const PURCHASE_PATH = /^\/api\/purchases?(\/.*)?$/i;

export const globalWriteRateLimit = rateLimit({
  skip: (req) => PURCHASE_PATH.test(req.path),
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: "Too many requests, please try again later",
});

setInterval(() => {
  const now = Date.now();
  for (const store of rateLimitStores) {
    const keys = Array.from(store.keys());
    for (const key of keys) {
      const entry = store.get(key);
      if (entry && now > entry.resetTime) {
        store.delete(key);
      }
    }
  }
}, 60 * 1000);

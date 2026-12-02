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
}

export function rateLimit(options: RateLimitOptions) {
  const { windowMs, maxRequests, message = "Too many requests, please try again later", skip, skipFailedRequests } = options;
  const rateLimitStore = new Map<string, RateLimitEntry>();
  rateLimitStores.push(rateLimitStore);
  
  return (req: Request, res: Response, next: NextFunction) => {
    if (skip && skip(req)) return next();
    const key = `${req.ip}-${req.path}`;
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

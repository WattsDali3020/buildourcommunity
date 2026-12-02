import type { NextFunction, Request, Response } from "express";
import { getUser } from "./replit_integrations/auth/storage";

/**
 * Small, dependency-free guards used by the security hotfix.
 * Nothing here reads a secret or touches the database schema.
 */

// Payment methods the server can actually verify as paid before crediting tokens.
// "card" is verified later by Stripe (confirm route / webhook); "usdc" stays pending
// until reconciled. Anything else must never credit tokens.
export const SUPPORTED_PAYMENT_METHODS = ["card", "usdc"] as const;

export function isSupportedPaymentMethod(value: unknown): boolean {
  return typeof value === "string" && (SUPPORTED_PAYMENT_METHODS as readonly string[]).includes(value);
}

export function requireSupportedPaymentMethod(req: Request, res: Response, next: NextFunction): void {
  if (!isSupportedPaymentMethod(req.body?.paymentMethod)) {
    res.status(400).json({ error: "Unsupported payment method" });
    return;
  }
  next();
}

// Owner-response links are signed with nothing today, so they are switched off
// until a signed-token design is approved. The handlers stay in the source tree.
export const OWNER_RESPONSE_LINKS_ENABLED = false;

export function ownerResponseUnavailable(_req: Request, res: Response, next: NextFunction): void {
  if (!OWNER_RESPONSE_LINKS_ENABLED) {
    res.status(503).json({ error: "This link is temporarily unavailable." });
    return;
  }
  next();
}

export function omitAccessCode<T extends object | null | undefined>(offering: T): T {
  if (!offering) return offering;
  const { accessCode: _accessCode, ...rest } = offering as Record<string, unknown>;
  return rest as T;
}

export async function isAdminUserId(userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  const user = await getUser(userId);
  return !!user && user.role === "admin";
}

export function isAdminRequest(req: Request): Promise<boolean> {
  return isAdminUserId(req.session?.userId);
}

const OWNER_FIELDS = [
  "nominatorId",
  "detectedOwnerName",
  "detectedOwnerType",
  "detectedOwnerAddress",
  "detectedOwnerEmail",
  "detectedOwnerPhone",
  "ownerDataSource",
  "ownerDataConfidence",
  "ownerNotifiedAt",
  "ownerNotificationLink",
  "ownerResponseStatus",
] as const;

// Public view of a nomination: no owner or nominator details.
export function toPublicNomination<T extends object>(nomination: T): Partial<T> {
  const copy: Record<string, unknown> = { ...(nomination as Record<string, unknown>) };
  for (const field of OWNER_FIELDS) delete copy[field];
  return copy as Partial<T>;
}

// POST /api/purchases recorded a purchase and credited holdings with no payment step.
// It stays closed until a verified-payment flow is approved.
export const SECURITY_HOTFIX_DIRECT_PURCHASES_DISABLED = true;

import { storage } from "./storage";

// True when the user owns the property behind the offering, or is an admin.
export async function canManageOffering(userId: string | undefined, offeringId: string): Promise<boolean> {
  if (!userId) return false;
  if (await isAdminUserId(userId)) return true;
  const offering = await storage.getTokenOffering(offeringId);
  if (!offering) return false;
  const property = await storage.getProperty(offering.propertyId);
  return !!property && property.ownerId === userId;
}

// True when the user owns the submission, or is an admin.
export async function canReadSubmission(userId: string | undefined, submissionOwnerId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  if (submissionOwnerId && submissionOwnerId === userId) return true;
  return isAdminUserId(userId);
}

// Public view of a wish: no email.
export function toPublicWish(wish: Record<string, any>) {
  const { id, title, description, category, location, zipCode, votes, createdAt } = wish;
  return { id, title, description, category, location, zipCode, votes, createdAt };
}

// Public view of a service bid: no bidder contact email.
export function toPublicServiceBid(bid: Record<string, any>) {
  const { contactEmail: _contactEmail, ...rest } = bid;
  return rest;
}

// Public view of a nomination vote: no voter user id.
export function toPublicVote(vote: Record<string, any>) {
  const { id, nominationId, desiredUse, votedAt } = vote;
  return { id, nominationId, desiredUse, votedAt };
}

// Public view of a professional profile: no licence number, insurance policy number or phone.
export function toPublicProfessional<T extends Record<string, any>>(profile: T) {
  const { licenseNumber: _l, insurancePolicyNumber: _i, phoneNumber: _p, ...rest } = profile;
  return rest;
}

// ---- async error handling (M1) ----
import type { Express, ErrorRequestHandler, RequestHandler } from "express";
import { redactForLog, describeError } from "./requestLogger";

export function isOneOf(value: unknown, allowed: readonly string[]): boolean {
  return typeof value === "string" && allowed.includes(value);
}

function wrapHandler(fn: unknown): unknown {
  if (Array.isArray(fn)) return fn.map(wrapHandler);
  // Skip non-functions and 4-argument error handlers.
  if (typeof fn !== "function" || fn.length >= 4) return fn;
  const wrapped: RequestHandler = (req, res, next) => {
    // Pass control on at most once, even if the handler both calls next() and then fails.
    let passed = false;
    const once: typeof next = (arg?: any) => {
      if (passed) {
        // An error that arrives after control already moved on cannot change the response,
        // but it should not vanish: log it with emails and tokens removed.
        if (arg) console.error("[error after next()]", redactForLog(arg?.message ?? arg));
        return;
      }
      passed = true;
      next(arg);
    };
    try {
      const result = (fn as RequestHandler)(req, res, once) as unknown;
      if (result && typeof (result as Promise<unknown>).catch === "function") {
        (result as Promise<unknown>).catch(once);
      }
    } catch (err) {
      once(err);
    }
  };
  return wrapped;
}

/**
 * Express 4 does not catch rejected promises from async handlers. Wrap the route
 * registration methods so a rejection is passed to next(err) and answered with a 500.
 * Call before any routes are registered.
 */
export function installAsyncErrorHandling(app: Express): void {
  for (const method of ["get", "post", "put", "patch", "delete", "all"] as const) {
    const original = (app as any)[method].bind(app);
    (app as any)[method] = (...args: unknown[]) => {
      // app.get("setting") with a single string argument is the settings getter.
      if (method === "get" && args.length === 1) return original(...args);
      return original(...args.map(wrapHandler));
    };
  }
}

// Final error handler: log the error, answer with a safe message, never rethrow.
export const apiErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status || err?.statusCode) || 500;
  const safeStatus = status >= 400 && status < 600 ? status : 500;
  if (safeStatus >= 500) console.error("[error]", describeError(err));
  // Only errors that mark themselves safe to show (err.expose, e.g. body-parser) keep their text.
  const message = safeStatus >= 500 ? "Internal Server Error" : err?.expose === true && err?.message ? err.message : "Request failed";
  res.status(safeStatus).json({ message });
};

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

import type { NextFunction, Request, Response } from "express";
import { insertWishSchema, type InsertWish } from "@shared/schema";

/**
 * Soft-marketing phase gate.
 *
 * Selected routes return 503 before their handlers run. The handlers stay
 * in the source tree. Set SOFT_MARKETING_WRITES_DISABLED to false to restore
 * them. No environment variable is consulted. Contract files are not part of
 * this gate.
 */
export const SOFT_MARKETING_WRITES_DISABLED = true;

export const UNAVAILABLE_MESSAGE = "This action is not available.";

export type DisabledRoute = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
};

export const DISABLED_ROUTES: readonly DisabledRoute[] = [
  { method: "POST", path: "/api/waitlist" },
  { method: "POST", path: "/api/revitascore/register" },
  { method: "POST", path: "/api/service-bids" },
  { method: "POST", path: "/api/user/kyc" },
  { method: "GET", path: "/api/admin/kyc-pending" },
  { method: "POST", path: "/api/admin/kyc/:userId/approve" },
  { method: "POST", path: "/api/admin/kyc/:userId/reject" },
  { method: "POST", path: "/api/user/wallet" },
  { method: "POST", path: "/api/purchases" },
  { method: "POST", path: "/api/purchases/check-eligibility" },
  { method: "POST", path: "/api/purchase" },
  { method: "POST", path: "/api/purchase/confirm" },
  { method: "POST", path: "/api/webhooks/stripe" },
  { method: "POST", path: "/api/transfers" },
  { method: "POST", path: "/api/refunds" },
  { method: "POST", path: "/api/offerings/:offeringId/process-refunds" },
  { method: "GET", path: "/api/investor-protection/:propertyId" },
  { method: "POST", path: "/api/private-offerings/:offeringId/invites" },
  { method: "POST", path: "/api/private-offerings/invites/:inviteId/accept" },
  { method: "POST", path: "/api/proposals/:id/vote" },
  { method: "GET", path: "/api/users/:userId/holdings" },
  { method: "GET", path: "/api/users/:userId/voting-power/:offeringId" },
  // Added after the S24 security audit (M6): unauthenticated writes, owner-response links, and
  // intake of property and owner details, plus the reads that expose them.
  { method: "POST", path: "/api/wishes/:id/vote" },
  { method: "POST", path: "/api/nominations" },
  { method: "POST", path: "/api/nominations/:id/vote" },
  { method: "GET", path: "/api/nominations" },
  { method: "GET", path: "/api/nominations/:id" },
  { method: "GET", path: "/api/owner-response/:token" },
  { method: "POST", path: "/api/owner-response/:token" },
  { method: "POST", path: "/api/private-offerings/validate-access" },
  { method: "GET", path: "/api/private-offerings/:offeringId/invites" },
  { method: "POST", path: "/api/property-submissions" },
  { method: "GET", path: "/api/property-submissions" },
  { method: "GET", path: "/api/property-submissions/:id" },
  { method: "PATCH", path: "/api/property-submissions/:id" },
  { method: "POST", path: "/api/property-submissions/:id/submit" },
  { method: "GET", path: "/api/property-submissions/:id/documents" },
  { method: "POST", path: "/api/property-submissions/:id/documents" },
  { method: "DELETE", path: "/api/property-submissions/:submissionId/documents/:docId" },
  // Auditor round 3 on #20 (F20-1, F20-2, F20-3): the same data and holes by another door.
  { method: "GET", path: "/api/submissions" },
  { method: "GET", path: "/api/offerings/:offeringId/with-access" },
  { method: "POST", path: "/api/uploads/request-url" },
  // "*" as the last segment matches everything below it (uploaded files are served here without a login).
  { method: "GET", path: "/objects/*" },
];

const compiledRoutes = DISABLED_ROUTES.map((route) => ({
  method: route.method,
  pattern: pathToRegExp(route.path),
}));

function pathToRegExp(path: string): RegExp {
  const segments = path.split("/");
  // A trailing "*" segment matches the bare prefix and everything below it ("/objects", "/objects/",
  // "/objects/a/b"), because the handler is also reached with an empty object path.
  const wildcard = segments[segments.length - 1] === "*";
  const body = (wildcard ? segments.slice(0, -1) : segments)
    .map((segment) => {
      if (segment.startsWith(":")) {
        return "[^/]+";
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  // Express matches paths case-insensitively unless case sensitive routing is on.
  return new RegExp(`^${body}${wildcard ? "(?:/.*)?" : ""}$`, "i");
}

function stripTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function normalizeRequestPath(path: string): string {
  const withoutQuery = path.split("?")[0] ?? path;
  return stripTrailingSlash(withoutQuery);
}

/**
 * The path as the router will see it, plus decoded and cleaned-up spellings of it. Express routes on
 * the raw path, so the raw form is what normally matters; the other spellings only make the gate
 * pause more, never less (a repeated slash, a dot segment or a percent-encoded character cannot
 * slip past it).
 */
function pathCandidates(path: string): string[] {
  const raw = normalizeRequestPath(path);
  const out = new Set<string>([raw]);
  let decoded = raw;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  for (const form of [raw, decoded]) {
    const parts: string[] = [];
    for (const part of form.split("/")) {
      if (part === "" || part === ".") continue;
      if (part === "..") { parts.pop(); continue; }
      parts.push(part);
    }
    out.add(stripTrailingSlash("/" + parts.join("/")));
    out.add(stripTrailingSlash(form.replace(/\/{2,}/g, "/")));
  }
  out.add(stripTrailingSlash(decoded));
  return Array.from(out);
}

function methodForGate(method: string): string {
  const upper = method.toUpperCase();
  // Express dispatches HEAD to the GET handler when no HEAD handler is registered.
  if (upper === "HEAD") return "GET";
  return upper;
}

export function matchesDisabledWrite(method: string, path: string): boolean {
  const normalizedMethod = methodForGate(method);
  const candidates = pathCandidates(path);
  return compiledRoutes.some(
    (route) => route.method === normalizedMethod && candidates.some((candidate) => route.pattern.test(candidate)),
  );
}

export function createSoftMarketingWriteGate(enabled: boolean = SOFT_MARKETING_WRITES_DISABLED) {
  return function softMarketingWriteGate(req: Request, res: Response, next: NextFunction): void {
    if (enabled && matchesDisabledWrite(req.method, req.path)) {
      res.status(503).json({ error: UNAVAILABLE_MESSAGE });
      return;
    }
    next();
  };
}

export const softMarketingWriteGate = createSoftMarketingWriteGate();

function omitWishEmail(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return input;
  }
  const copy = { ...(input as Record<string, unknown>) };
  delete copy.email;
  return copy;
}

/**
 * Wish writes stay available. The email field is dropped before validation
 * and storage so a lead-capture address is not kept.
 */
export function wishRecordForStorage(input: unknown): InsertWish {
  const parsed = insertWishSchema.parse(omitWishEmail(input));
  return { ...parsed, email: null };
}

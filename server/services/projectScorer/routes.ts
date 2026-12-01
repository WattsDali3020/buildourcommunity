/**
 * New routes only. Existing /api/revitascore/:county/:projectType behavior is unchanged.
 * Mounted from registerRoutes only when PROJECT_SCORER_ENABLED=1.
 * No signup, email, KYC, or residency collection.
 */
import type { Express, Request, Response } from "express";
import { EDUCATIONAL_DISCLAIMER } from "./params.ts";
import { scoreProject } from "./score.ts";
import { assertRunRegistryDurable } from "./runRegistry.ts";

const VALIDATION_CODES = new Set([
  "MISSING_INPUT",
  "INVALID_INPUT",
  "RANGE",
  "BAD_DATE",
  "EMPTY_PROGRAM",
  "RENT_NEEDED",
  "SALE_PRICE_NEEDED",
  "AV_MISSING",
  "DISCREPANCY",
  "ACREAGE_CONFLICT",
  "IMPLAUSIBLE_VALUE",
  "IMPLAUSIBLE_FLOOR_DATA_MISSING",
  "PROJECT_ID_REQUIRED",
  "RUN_ID_COLLISION",
  "RUN_REGISTRY_NOT_DURABLE",
]);

export function registerProjectScorerRoutes(app: Express): void {
  if (process.env.PROJECT_SCORER_ENABLED !== "1") return;
  // Refuse at startup in production if the registry is not durable (R3-3 / R3-5).
  assertRunRegistryDurable();

  app.post("/api/project-score", async (req: Request, res: Response) => {
    try {
      // Public POST must ignore a client-supplied now. Tests inject via the function API only.
      const result = scoreProject(req.body, {});
      const status = result.status === "NOT_SCORABLE" && result.reasons.some((r) => VALIDATION_CODES.has(r.code)) ? 400 : 200;
      res.status(status).json({ ...result, disclaimer: EDUCATIONAL_DISCLAIMER });
    } catch (err) {
      console.error("[project-scorer]", err);
      res.status(500).json({
        status: "NOT_SCORABLE",
        reasons: [{ code: "INTERNAL", detail: "scorer failed closed" }],
        disclaimer: EDUCATIONAL_DISCLAIMER,
      });
    }
  });
}

/**
 * New routes only. Existing /api/revitascore/:county/:projectType behavior is unchanged.
 * Mounted from registerRoutes only when PROJECT_SCORER_ENABLED=1.
 * No signup, email, KYC, or residency collection.
 */
import type { Express, Request, Response } from "express";
import { EDUCATIONAL_DISCLAIMER } from "./params.ts";
import { scoreProject } from "./score.ts";
import { assertRunRegistryDurable, RunRegistryNotDurableError } from "./runRegistry.ts";
import { startPmmsAutoUpdate } from "./pmmsLive.ts";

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

/**
 * Auditor note on f0e0098 (report a51d579d): the durable-registry assert used to throw inside
 * registerRoutes and could crash the whole app at boot. It is now caught here so ONLY the scorer
 * routes are disabled: they answer 503 RUN_REGISTRY_NOT_DURABLE and the rest of the app boots.
 * Returns "disabled" | "unavailable" | "mounted" (for tests and logs).
 */
export function registerProjectScorerRoutes(app: Express): "disabled" | "unavailable" | "mounted" {
  if (process.env.PROJECT_SCORER_ENABLED !== "1") return "disabled";
  // Refuse in production if the registry is not durable (R3-3 / R3-5), without taking the app down.
  try {
    assertRunRegistryDurable();
  } catch (err) {
    if (!(err instanceof RunRegistryNotDurableError)) throw err;
    const detail = err.message;
    console.error("[project-scorer] scorer routes disabled at startup:", detail);
    app.post("/api/project-score", (_req: Request, res: Response) => {
      res.status(503).json({
        status: "NOT_SCORABLE",
        reasons: [{ code: "RUN_REGISTRY_NOT_DURABLE", detail }],
        disclaimer: EDUCATIONAL_DISCLAIMER,
      });
    });
    return "unavailable";
  }

  // t922u: PMMS startup pull + weekly refresh, server-side, only behind PROJECT_SCORER_ENABLED=1.
  if (process.env.PROJECT_SCORER_PMMS_AUTO_UPDATE !== "0") startPmmsAutoUpdate();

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
  return "mounted";
}

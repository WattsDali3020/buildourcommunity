/**
 * New routes only. Existing /api/revitascore/:county/:projectType behavior is unchanged.
 * Mounted from registerRoutes only when PROJECT_SCORER_ENABLED=1.
 * No signup, email, KYC, or residency collection.
 */
import type { Express, Request, Response } from "express";
import { EDUCATIONAL_DISCLAIMER } from "./params.ts";
import { scoreProject } from "./score.ts";

export function registerProjectScorerRoutes(app: Express): void {
  if (process.env.PROJECT_SCORER_ENABLED !== "1") return;

  app.post("/api/project-score", async (req: Request, res: Response) => {
    try {
      const result = scoreProject(req.body, { now: typeof req.body?.now === "string" ? undefined : undefined });
      // Do not accept a client-supplied "now" from the public body; tests inject via the function API.
      res.json({ ...result, disclaimer: EDUCATIONAL_DISCLAIMER });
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

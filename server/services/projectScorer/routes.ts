/**
 * New routes only. Existing /api/revitascore/:county/:projectType behavior is unchanged.
 * Mounted from registerRoutes only when PROJECT_SCORER_ENABLED=1.
 * No signup, email, KYC, or residency collection.
 *
 * Daniel S17 (t934u, resolves Auditor F3 option 1):
 *  - POST /api/project-score requires sign-in through the app's EXISTING middleware
 *    (server/replit_integrations/auth isAuthenticated, passed in by server/routes.ts). No new auth,
 *    signup, user fields or personal data. Without a middleware the route fails closed (503).
 *  - A run number is allocated only AFTER the intake passes validation; unauthenticated or rejected
 *    POSTs never touch run_registry.
 *  - Postgres mode: the route really reaches the backend (to_regclass check, retried per request until
 *    it succeeds) and otherwise fails closed with 503; it never reaches the sync allocator that throws.
 */
import type { Express, Request, Response, RequestHandler } from "express";
import { EDUCATIONAL_DISCLAIMER } from "./params.ts";
import { intakeRejected, scoreProject } from "./score.ts";
import { assertRunRegistryDurable, RunRegistryNotDurableError } from "./runRegistry.ts";
import { startPmmsAutoUpdate } from "./pmmsLive.ts";
import { allocateRunSeqPostgres, clearRunRegistryPgDegraded, runRegistryPgDegraded, runRegistryPool, runRegistryTableExists, type PgQueryable } from "./runRegistryPg.ts";
import { calendarStamp, runProjectIdFor } from "./claims.ts";
import { RunIdCollisionError, runRegistryBackend } from "./runRegistry.ts";
import { todayIso } from "./reference.ts";
import type { ScoreResult } from "./types.ts";

/**
 * Postgres mode (Daniel t925u): allocate the run seq atomically in run_registry, then score with it.
 * Fails closed: a missing table / DB error -> RUN_REGISTRY_NOT_DURABLE (HTTP 503);
 * repeated unique violations -> RUN_ID_COLLISION (HTTP 503). Never falls back to the file store.
 */
export async function scoreWithPostgresRegistry(body: unknown, db: PgQueryable, now: string = todayIso()): Promise<{ http: number; result: ScoreResult | Record<string, unknown> }> {
  // S17: validate first; a rejected intake is answered without allocating (no INSERT into run_registry).
  if (intakeRejected(body, now)) {
    const rejected = scoreProject(body, { now });
    return { http: 400, result: rejected };
  }
  const project_id = runProjectIdFor(body);
  const yyyymmdd = calendarStamp(now);
  let seq: number;
  try {
    seq = await allocateRunSeqPostgres(db, project_id, yyyymmdd);
  } catch (err) {
    const code = err instanceof RunIdCollisionError ? "RUN_ID_COLLISION" : "RUN_REGISTRY_NOT_DURABLE";
    return { http: 503, result: { status: "NOT_SCORABLE", reasons: [{ code, detail: (err as Error).message }], disclaimer: EDUCATIONAL_DISCLAIMER } };
  }
  const result = scoreProject(body, { now, preallocatedRun: { project_id, yyyymmdd, seq } });
  const http = result.status === "NOT_SCORABLE" && result.reasons.some((r) => VALIDATION_CODES.has(r.code)) ? 400 : 200;
  return { http, result };
}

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
  "RUN_KIND_REQUIRED",
  "FACT_SOURCE_MISSING",
  "RUN_ID_COLLISION",
  "RUN_REGISTRY_NOT_DURABLE",
]);

/**
 * Auditor note on f0e0098 (report a51d579d): the durable-registry assert used to throw inside
 * registerRoutes and could crash the whole app at boot. It is now caught here so ONLY the scorer
 * routes are disabled: they answer 503 RUN_REGISTRY_NOT_DURABLE and the rest of the app boots.
 * Returns "disabled" | "unavailable" | "mounted" (for tests and logs).
 */
export type ProjectScorerRouteOptions = {
  /** The app's existing sign-in middleware (isAuthenticated). Required; absent -> 503 SCORER_AUTH_NOT_CONFIGURED. */
  requireAuth?: RequestHandler;
  /** Tests only: a Postgres-compatible client (pg-mem / throwaway). Production uses runRegistryPool(). */
  _pgDbForTests?: PgQueryable;
};

/** Run the sign-in middleware, then the handler. Unauthenticated requests never reach the handler. */
function withAuth(requireAuth: RequestHandler | undefined, handler: (req: Request, res: Response) => unknown): RequestHandler {
  return (req, res, next) => {
    if (!requireAuth) {
      res.status(503).json({
        status: "NOT_SCORABLE",
        reasons: [{ code: "SCORER_AUTH_NOT_CONFIGURED", detail: "the scorer route requires the app's sign-in middleware (Daniel S17); none was configured, so it fails closed" }],
        disclaimer: EDUCATIONAL_DISCLAIMER,
      });
      return;
    }
    void requireAuth(req, res, (err?: unknown) => {
      if (err) return next(err);
      void handler(req, res);
    });
  };
}

export function registerProjectScorerRoutes(app: Express, opts: ProjectScorerRouteOptions = {}): "disabled" | "unavailable" | "mounted" {
  if (process.env.PROJECT_SCORER_ENABLED !== "1") return "disabled";
  const { requireAuth } = opts;
  // Refuse in production if the registry is not durable (R3-3 / R3-5), without taking the app down.
  try {
    assertRunRegistryDurable();
  } catch (err) {
    if (!(err instanceof RunRegistryNotDurableError)) throw err;
    const detail = err.message;
    console.error("[project-scorer] scorer routes disabled at startup:", detail);
    app.post(
      "/api/project-score",
      withAuth(requireAuth, (_req: Request, res: Response) => {
        res.status(503).json({
          status: "NOT_SCORABLE",
          reasons: [{ code: "RUN_REGISTRY_NOT_DURABLE", detail }],
          disclaimer: EDUCATIONAL_DISCLAIMER,
        });
      })
    );
    return "unavailable";
  }

  // t922u: PMMS startup pull + weekly refresh, server-side, only behind PROJECT_SCORER_ENABLED=1.
  if (process.env.PROJECT_SCORER_PMMS_AUTO_UPDATE !== "0") startPmmsAutoUpdate();

  // t925u: Postgres registry. Check the table once at startup; the route fails closed until it exists.
  // F3 (second half): the guard only checks configuration; here we confirm the backend is really
  // reachable and the table exists. Until then every request is a 503 (no throw, no file fallback).
  const postgres = runRegistryBackend() === "postgres";
  let pgDb: PgQueryable | null = null;
  let pgReady: Promise<boolean> | null = null;
  const checkPg = (): Promise<boolean> => {
    if (!pgDb) return Promise.resolve(false);
    return runRegistryTableExists(pgDb).catch((err) => {
      console.error("[project-scorer] run_registry check failed:", (err as Error).message);
      return false;
    });
  };
  if (postgres) {
    try {
      pgDb = opts._pgDbForTests ?? runRegistryPool();
    } catch (err) {
      console.error("[project-scorer] postgres registry unavailable:", (err as Error).message);
      pgDb = null;
    }
    pgReady = checkPg();
  }

  app.post("/api/project-score", withAuth(requireAuth, async (req: Request, res: Response) => {
    try {
      if (postgres) {
        // Auditor R2-3: a pool 'error' marked the registry not durable. Answer 503 now and start a
        // fresh table check; later requests wait for it and serve again only if it succeeds.
        const bad = runRegistryPgDegraded();
        if (bad) {
          clearRunRegistryPgDegraded();
          pgReady = checkPg();
          res.status(503).json({
            status: "NOT_SCORABLE",
            reasons: [{ code: "RUN_REGISTRY_NOT_DURABLE", detail: `run_registry connection error at ${bad.at}: ${bad.message}; re-verifying before serving (PROJECT_SCORER_RUN_REGISTRY=postgres)` }],
            disclaimer: EDUCATIONAL_DISCLAIMER,
          });
          return;
        }
        let ready = await pgReady!;
        if (!ready) {
          pgReady = checkPg();
          ready = await pgReady;
        }
        if (!ready || !pgDb) {
          res.status(503).json({
            status: "NOT_SCORABLE",
            reasons: [{ code: "RUN_REGISTRY_NOT_DURABLE", detail: "run_registry table missing or database unavailable (PROJECT_SCORER_RUN_REGISTRY=postgres)" }],
            disclaimer: EDUCATIONAL_DISCLAIMER,
          });
          return;
        }
        const { http, result } = await scoreWithPostgresRegistry(req.body, pgDb);
        res.status(http).json({ ...result, disclaimer: EDUCATIONAL_DISCLAIMER });
        return;
      }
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
  }));
  return "mounted";
}

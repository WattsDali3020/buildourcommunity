/**
 * Postgres-backed run_id sequence (Daniel t925u, Q-DB option 1).
 *
 * Used when PROJECT_SCORER_RUN_REGISTRY=postgres. Needs the run_registry table from
 * migrations/0001_run_registry.sql, which Daniel applies himself, once, after the Auditor
 * reviews it. This module never creates, alters or drops a table.
 *
 * Allocation is one atomic statement (its own transaction in autocommit):
 *   INSERT ... SELECT COALESCE(MAX(seq), 0) + 1 ... RETURNING seq
 * Two concurrent callers can compute the same next seq; the primary key
 * (project_id, run_date, seq) rejects the second with a unique violation (23505), and
 * that caller retries and gets the next number. After PG_ALLOCATE_MAX_ATTEMPTS
 * violations it fails closed with RUN_ID_COLLISION. A committed pair is never reused.
 *
 * Tests run this only against a local throwaway Postgres (PROJECT_SCORER_TEST_PG_URL,
 * 127.0.0.1 only), never DATABASE_URL.
 */
import pg from "pg";
import { RunIdCollisionError, RunRegistryNotDurableError } from "./runRegistry.ts";

export type PgQueryable = { query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }> };

export const PG_ALLOCATE_SQL =
  "INSERT INTO run_registry (project_id, run_date, seq) " +
  "SELECT $1::varchar, $2::varchar, COALESCE(MAX(seq), 0) + 1 FROM run_registry WHERE project_id = $1 AND run_date = $2 " +
  "RETURNING seq";
export const PG_TABLE_CHECK_SQL = "SELECT to_regclass('public.run_registry') IS NOT NULL AS ok";
export const PG_ALLOCATE_MAX_ATTEMPTS = 10;

export async function allocateRunSeqPostgres(db: PgQueryable, projectId: string, yyyymmdd: string, maxAttempts = PG_ALLOCATE_MAX_ATTEMPTS): Promise<number> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { rows } = await db.query(PG_ALLOCATE_SQL, [projectId, yyyymmdd]);
      const seq = Number(rows[0]?.seq);
      if (!Number.isInteger(seq) || seq < 1) {
        throw new RunIdCollisionError(`run_registry returned an invalid seq for ${projectId} on ${yyyymmdd}; failing closed`);
      }
      return seq;
    } catch (err) {
      if (err instanceof RunIdCollisionError) throw err;
      const code = (err as { code?: string }).code;
      if (code === "23505") {
        if (attempt < maxAttempts) continue;
        throw new RunIdCollisionError(
          `run_id sequence collision for ${projectId} on ${yyyymmdd} after ${maxAttempts} attempts; failing closed rather than reusing a committed seq`
        );
      }
      if (code === "42P01") {
        throw new RunRegistryNotDurableError("run_registry table is missing; apply migrations/0001_run_registry.sql (Daniel only) before PROJECT_SCORER_RUN_REGISTRY=postgres (RUN_REGISTRY_NOT_DURABLE)");
      }
      throw new RunRegistryNotDurableError(`run_registry unavailable (${code ?? "error"}): ${(err as Error).message} (RUN_REGISTRY_NOT_DURABLE)`);
    }
  }
  throw new RunIdCollisionError(`run_id allocation for ${projectId} on ${yyyymmdd} did not complete; failing closed`);
}

export async function runRegistryTableExists(db: PgQueryable): Promise<boolean> {
  const { rows } = await db.query(PG_TABLE_CHECK_SQL);
  return rows[0]?.ok === true;
}

/**
 * Auditor R2-3: an idle pooled client that loses its backend (restart, failover, terminated
 * session) makes pg.Pool emit 'error'. Without a listener Node treats that as an unhandled 'error'
 * event and the whole app crashes. The listener logs, and marks the registry NOT durable so the
 * scorer route answers 503 RUN_REGISTRY_NOT_DURABLE and re-verifies the table before serving again.
 * (main's server/db.ts:13 pool has the same gap; that is Daniel's call and is unchanged here.)
 */
let degraded: { at: string; message: string } | null = null;
export function runRegistryPgDegraded(): { at: string; message: string } | null {
  return degraded;
}
export function clearRunRegistryPgDegraded(): void {
  degraded = null;
}
export function markRunRegistryPgDegraded(err: unknown): void {
  degraded = { at: new Date().toISOString(), message: (err as Error)?.message ?? String(err) };
  console.error(`[project-scorer] run_registry pool error; registry marked not durable until re-verified (RUN_REGISTRY_NOT_DURABLE): ${degraded.message}`);
}
/** Attach the R2-3 listener. Exported for tests (a pool that never connects). */
export function attachRunRegistryPoolErrorHandler(p: pg.Pool): pg.Pool {
  p.on("error", (err) => markRunRegistryPgDegraded(err));
  return p;
}
/** Build a pool with the error listener attached. Tests pass a local throwaway URL only. */
export function createRunRegistryPool(connectionString: string, max = 2): pg.Pool {
  return attachRunRegistryPoolErrorHandler(new pg.Pool({ connectionString, max }));
}

let pool: pg.Pool | null = null;
/** Production pool for postgres mode only. Opened lazily; never in the default (file) mode or in tests. */
export function runRegistryPool(): PgQueryable {
  if (!process.env.DATABASE_URL) {
    throw new RunRegistryNotDurableError("PROJECT_SCORER_RUN_REGISTRY=postgres needs DATABASE_URL (RUN_REGISTRY_NOT_DURABLE)");
  }
  if (!pool) pool = createRunRegistryPool(process.env.DATABASE_URL, 2);
  return pool as unknown as PgQueryable;
}

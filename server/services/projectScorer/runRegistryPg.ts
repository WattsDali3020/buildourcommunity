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

let pool: pg.Pool | null = null;
/** Production pool for postgres mode only. Opened lazily; never in the default (file) mode or in tests. */
export function runRegistryPool(): PgQueryable {
  if (!process.env.DATABASE_URL) {
    throw new RunRegistryNotDurableError("PROJECT_SCORER_RUN_REGISTRY=postgres needs DATABASE_URL (RUN_REGISTRY_NOT_DURABLE)");
  }
  if (!pool) pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  return pool as unknown as PgQueryable;
}

-- R3-2 run_registry (approved by Daniel t925u, 2026-12-01, Q-DB option 1).
-- Applied ONCE, by Daniel himself, after the Auditor reviews it and after the merge.
-- Idempotent (IF NOT EXISTS); creates only run_registry; no DROP/ALTER of any table.
-- Apply with psql (see docs/scorer/MERGE_AND_MIGRATE_CHECKLIST.md), NOT `npm run db:push`.
-- Unique (project_id, run_date, seq). run_date is YYYYMMDD in America/New_York.
-- Allocation (runRegistryPg.ts): INSERT ... SELECT COALESCE(MAX(seq),0)+1 ... RETURNING seq;
-- on a unique violation retry, then fail closed (RUN_ID_COLLISION). Never reuse a committed pair.

CREATE TABLE IF NOT EXISTS run_registry (
  project_id varchar(80) NOT NULL,
  run_date varchar(8) NOT NULL,
  seq integer NOT NULL,
  allocated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, run_date, seq)
);

COMMENT ON TABLE run_registry IS 'Durable project-scorer run_id sequence (t910u). run_date is the America/New_York calendar date.';

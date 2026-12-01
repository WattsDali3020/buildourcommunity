-- R3-2 run_registry. Generated for feat/project-scorer-ga.
-- Do NOT apply this migration to a production database from this pass.
-- Unique (project_id, run_date, seq). run_date is YYYYMMDD in America/New_York.
-- Allocate the next seq atomically (INSERT the next unused seq; on a unique
-- violation retry a higher seq, or fail closed). Never reuse a committed pair.

CREATE TABLE IF NOT EXISTS run_registry (
  project_id varchar(80) NOT NULL,
  run_date varchar(8) NOT NULL,
  seq integer NOT NULL,
  allocated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, run_date, seq)
);

COMMENT ON TABLE run_registry IS 'Durable project-scorer run_id sequence (t910u). run_date is the America/New_York calendar date.';

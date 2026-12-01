# Merge and migrate checklist: project scorer run_registry (Daniel t925u)

ANALOG. Educational only, not live, not an offer. **Daniel does every step himself.** No bot runs any
step against DATABASE_URL or production. Times are America/New_York.

**Do not use `npm run db:push` for this.** In an offline check against a throwaway copy of main's
schema (evidence `db_check/`), `drizzle-kit push` emitted more than the new table, even when run from
main itself:
- It dropped and re-added 3 foreign keys whose names Postgres truncated to 63 characters
  (professional_service_areas, project_professional_matches, professional_endorsements).
- It ran `DROP TYPE "public"."user_role"`. That enum lives in shared/models/auth.ts but is not
  exported through shared/schema.ts.
- The DROP failed partway (2BP01) and push is not transactional, so it can leave a half-applied state.

Use the single SQL file below with `psql` instead.

## Expected DDL (the whole migration)
```sql
CREATE TABLE IF NOT EXISTS run_registry (
  project_id varchar(80) NOT NULL,
  run_date varchar(8) NOT NULL,
  seq integer NOT NULL,
  allocated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, run_date, seq)
);
COMMENT ON TABLE run_registry IS 'Durable project-scorer run_id sequence (t910u). run_date is the America/New_York calendar date.';
```
It creates one table and touches nothing else: no DROP and no ALTER. It is safe to run twice.

## Steps
1. **Prerequisites.**
   - The Auditor has passed the final tip of feat/project-scorer-us.
   - The Auditor has passed `server/services/projectScorer/migrations/0001_run_registry.sql`.
   - Daniel has approved the merge.
2. **Back up the Replit database.** Take a Replit DB checkpoint or snapshot, or run `pg_dump "$DATABASE_URL" > backup_YYYYMMDD.sql` from the Replit shell. Confirm the backup exists before going on.
3. **Merge** feat/project-scorer-us into main in GitHub (pull request) or in Replit. Do not deploy yet.
4. **Pull on Replit.** Run `git pull` and confirm that `git log -1` shows the merge commit.
5. **Run the migration once,** in the Replit shell:
   `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f server/services/projectScorer/migrations/0001_run_registry.sql`
   - Expected output, exactly: `CREATE TABLE` then `COMMENT`.
   - If the table already exists you get `NOTICE: relation "run_registry" already exists, skipping`, then `CREATE TABLE` and `COMMENT`. That is fine.
   - Any other output (ERROR, DROP, ALTER): stop and do not continue.
6. **Verify the table:**
   - `psql "$DATABASE_URL" -c "SELECT to_regclass('public.run_registry');"` should return `run_registry`.
   - `psql "$DATABASE_URL" -c "\d run_registry"` should show 4 columns and `"run_registry_pkey" PRIMARY KEY, btree (project_id, run_date, seq)`.
   - `psql "$DATABASE_URL" -c "SELECT count(*) FROM run_registry;"` should return 0.
7. **Configure.** Set the secret `PROJECT_SCORER_RUN_REGISTRY=postgres`. **Keep `PROJECT_SCORER_ENABLED` off** (unset or not `1`) until the smoke test passes.
8. **Smoke test.** On a non-production or preview run, set `PROJECT_SCORER_ENABLED=1`, sign in (the route requires sign-in, Daniel S17), and POST one valid ANALOG intake to `/api/project-score`.
   - The response should have `run_id` `<project_id>-YYYYMMDD-r01`.
   - `SELECT * FROM run_registry;` should show exactly one row.
   - An invalid intake should return 400 with `run_id: null` and add no row.
   - Signed out, the route should return 401.
   - Only then may Daniel turn `PROJECT_SCORER_ENABLED=1` on in production.
9. **Rollback.** Unset `PROJECT_SCORER_ENABLED` (the route goes away) and unset `PROJECT_SCORER_RUN_REGISTRY`. The table can stay; it is harmless. Run `DROP TABLE run_registry;` only if Daniel wants it gone, and run nothing else.
10. **Do NOT set `PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL`.** It brings back r-number reuse on Replit.
11. **Public-copy rules still apply.** Scores are ANALOG, educational only, not live and not an offer. Synthetic fixture values must never appear in public copy, and nothing is a token or securities feature.

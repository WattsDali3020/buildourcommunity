# Merge and migrate checklist: project scorer run_registry (Daniel t925u)

ANALOG. Educational only, not live, not an offer. **Daniel does every step himself.** No bot runs any
step against DATABASE_URL or production. Times are America/New_York.

## Read first: two ways the schema can change without the reviewed SQL

**1. Replit post-merge hook. This is why you must not merge inside Replit (Auditor R2-1).**
- `.replit` lines 44–46 contain `[postMerge] path = "scripts/post-merge.sh"`.
- `scripts/post-merge.sh` line 4 runs `npm run db:push`, which is `drizzle-kit push`.
- Replit runs this hook automatically after a Replit Agent merge. The Auditor reproduced what it would do against the shell's `$DATABASE_URL` database:
  - It creates `run_registry` on its own, outside the reviewed SQL file.
  - It drops and re-adds 3 foreign keys whose names Postgres truncated to 63 characters, on `professional_service_areas`, `project_professional_matches` and `professional_endorsements`.
  - It runs `DROP TYPE "public"."user_role"`, which fails (2BP01; the type is still in use). `user_role` is defined in shared/models/auth.ts but is not exported through shared/schema.ts.
  - It **exits 0 anyway**, so `set -e` does not stop it and the half-applied run looks like success.
- The hook is on main too (79033a1); this branch did not add it. This checklist does **not** edit `.replit` or `scripts/post-merge.sh`.
- Option for Daniel (held, not done): disable the post-merge db:push hook. Either remove the `[postMerge]` block from `.replit`, or remove line 4 from `scripts/post-merge.sh`, in a separate change he reviews himself.

**2. `npm run db:push` by hand.** Do not run it at any point. It does the same as the hook, even when run from main. Use the single SQL file below instead.

## Which database is production (Auditor R2-2)
What the repo shows (verified by reading the files at this tip):
- `drizzle.config.ts` and `server/db.ts:13` read only `process.env.DATABASE_URL`. No other database URL appears in the repo.
- `.replit` line 1 loads `postgresql-16`. Line 42 lists the Replit integration `javascript_database:1.0.0`, which means a Replit-managed Postgres.
- `.replit` lines 15–18 publish as `autoscale`, with build `npm run build` and run `node ./dist/index.cjs`. Neither runs db:push.

What Replit documents (docs.replit.com, "Development and production databases" and "How Publish updates your production database", read 2026-12-01):
- A published app with a Replit-managed database has **two** databases.
- The **Workspace/Shell `$DATABASE_URL` is the development database.**
- Production is changed only when you **Publish**. Replit compares the two schemas, shows the generated SQL under "Generated migrations to apply to production database", and applies it only after you approve.

**UNVERIFIED for this Repl:** whether it actually has a separate production database, or uses an older single shared database. Neither the Auditor nor the Builder can see the Replit Database pane.
- Daniel checks this in Replit's **Database** tool: look for a **Development / Production** switch.
  - If there is one, follow path **A**.
  - If there is only one database, follow path **B**. Then the shell's `$DATABASE_URL` **is** production.
- Also unverified: whether deployment secrets are separate from workspace secrets. Check the Publish pane's secrets before step 10.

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
2. **Back up, and record a baseline,** in the Replit Shell (this is the development database; on path B it is production).
   - Take a Replit checkpoint, or run `pg_dump "$DATABASE_URL" > backup_YYYYMMDD.sql`. Confirm the file exists and is not empty.
   - Record the baseline and keep the output:
     ```
     psql "$DATABASE_URL" -c "SELECT to_regclass('public.run_registry') AS run_registry, (SELECT count(*) FROM pg_type WHERE typname='user_role') AS user_role_types;"
     psql "$DATABASE_URL" -c "SELECT conrelid::regclass AS tbl, conname, oid FROM pg_constraint WHERE contype='f' AND conname LIKE '%professional_id_professional_profi%' ORDER BY 1,2;"
     ```
   - Expected: `run_registry` is empty (NULL) and `user_role_types` = 1. Expect 3 FK rows. Save them with their oids.
3. **Merge ONLY through the GitHub web UI.**
   - Open a pull request feat/project-scorer-us → main on github.com/WattsDali3020/buildourcommunity and press "Merge pull request" there.
   - **Do NOT merge in Replit:** not with the Replit Agent, not in the Git pane, not with an Agent task merge. Those paths can trigger the `[postMerge]` hook (`.replit` 44–46 → `scripts/post-merge.sh` line 4 → `npm run db:push`).
   - Do not publish yet.
4. **Pull in the Replit Shell,** not the Git pane:
   - `git checkout main && git pull --ff-only origin main`
   - `git log -1 --oneline` should show the merge commit.
5. **Confirm the hook did NOT run.** Re-run both baseline queries from step 2.
   - `run_registry` must still be NULL. If it exists now, something ran db:push.
   - `user_role_types` must still be 1.
   - The same 3 FKs must exist with the **same oids**. A dropped and re-added FK keeps its name but gets a new oid; the evidence `db_check/hook_detection_check.log` shows this on a throwaway DB.
   - If any of these differ: stop. Do not continue, and tell the Auditor. The backup from step 2 is the restore point.
6. **Run the migration once,** in the Replit Shell:
   `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f server/services/projectScorer/migrations/0001_run_registry.sql`
   - Expected output, exactly: `CREATE TABLE` then `COMMENT`.
   - If the table already exists: `NOTICE: relation "run_registry" already exists, skipping`, then `CREATE TABLE` and `COMMENT`. On a second run that is fine; after step 5 it should not happen.
   - Anything else (ERROR, DROP, ALTER): stop.
7. **Verify the table:**
   - `psql "$DATABASE_URL" -c "SELECT to_regclass('public.run_registry');"` should return `run_registry`.
   - `psql "$DATABASE_URL" -c "\d run_registry"` should show 4 columns and `"run_registry_pkey" PRIMARY KEY, btree (project_id, run_date, seq)`.
   - `psql "$DATABASE_URL" -c "SELECT count(*) FROM run_registry;"` should return 0.
   - Re-run the step 2 FK and `user_role` query: it should be unchanged.
8. **Configure (workspace).** Set the secret `PROJECT_SCORER_RUN_REGISTRY=postgres`. **Keep `PROJECT_SCORER_ENABLED` off** (unset, or anything but `1`).
9. **Smoke test in the workspace (development database).**
   - Temporarily set `PROJECT_SCORER_ENABLED=1`, restart the app, sign in (the route requires sign-in, Daniel S17), and POST one valid ANALOG intake to `/api/project-score`.
   - The response should have `run_id` `<project_id>-YYYYMMDD-r01`.
   - `SELECT * FROM run_registry;` should show exactly one row.
   - An invalid intake should return 400 with `run_id: null` and add no row.
   - Signed out, the route should return 401.
   - Then unset `PROJECT_SCORER_ENABLED` again.
10. **Production.**
    - **Path A (separate production database):** press Publish.
      - In "Generated migrations to apply to production database", **read the SQL**. It must contain only the creation of `run_registry`: CREATE TABLE with its primary key, and possibly the table COMMENT.
      - If it shows anything else (FK drops or adds, `DROP TYPE`, other tables or columns, or a data-loss warning), **cancel the publish** and ask the Auditor. The dev database may carry older drift.
      - Approve only that SQL.
      - In the deployment's secrets, set `PROJECT_SCORER_RUN_REGISTRY=postgres` with `PROJECT_SCORER_ENABLED` still off. Publish, then repeat step 7's checks on production through the Database tool's Production view.
    - **Path B (single shared database):** steps 6–7 already changed production. Publish normally; the build does not run db:push.
    - Only after the checks pass may Daniel set `PROJECT_SCORER_ENABLED=1` in production.
11. **Rollback.** Unset `PROJECT_SCORER_ENABLED` (the route goes away) and `PROJECT_SCORER_RUN_REGISTRY`. The table can stay; it is harmless. Run `DROP TABLE run_registry;` only if Daniel wants it gone, and run nothing else.
12. **Do NOT set `PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL`.** It brings back r-number reuse on Replit.
13. **Public-copy rules still apply.** Scores are ANALOG, educational only, not live and not an offer. Synthetic fixture values never appear in public copy, and nothing is a token or securities feature.

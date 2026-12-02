/**
 * Postgres run_registry tests (Daniel t925u). Runs ONLY against a local throwaway Postgres:
 *   PROJECT_SCORER_TEST_PG_URL=postgresql://user@127.0.0.1:<port>/postgres npx tsx server/services/projectScorer/pgRegistryTest.ts [outdir]
 * Refuses any non-localhost URL and any URL equal to DATABASE_URL. Creates and drops its own
 * scratch database on that local server. Never touches DATABASE_URL or production.
 */
import pg from "pg";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { allocateRunSeqPostgres, runRegistryTableExists, PG_ALLOCATE_MAX_ATTEMPTS, createRunRegistryPool, runRegistryPgDegraded, clearRunRegistryPgDegraded, type PgQueryable } from "./runRegistryPg.ts";
import { scoreWithPostgresRegistry } from "./routes.ts";
import { RunIdCollisionError, RunRegistryNotDurableError } from "./runRegistry.ts";
import { requiredFacts } from "./provenance.ts";

const url = process.env.PROJECT_SCORER_TEST_PG_URL ?? "";
const host = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
if (!url || !["127.0.0.1", "localhost", "::1"].includes(host) || url === process.env.DATABASE_URL) {
  console.error("Refusing: PROJECT_SCORER_TEST_PG_URL must be a local throwaway Postgres (127.0.0.1/localhost) and must not equal DATABASE_URL.");
  process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(join(here, "migrations", "0001_run_registry.sql"), "utf8");
const results: Array<{ name: string; ok: boolean; detail?: string }> = [];
async function t(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ name, ok: true }); console.log(`ok  - ${name}`); }
  catch (e) { results.push({ name, ok: false, detail: String((e as Error).stack ?? e) }); console.error(`FAIL- ${name}\n${(e as Error).stack ?? e}`); }
}
function assert(c: unknown, m: string): asserts c { if (!c) throw new Error(m); }

/** A valid synthetic intake (same as runTests angierPriced; ANALOG, synthetic AV). S17: only valid intakes allocate. */
function validIntake(project_id: string) {
  const base: Record<string, unknown> = {
    as_of: "2026-12-01", tract_geoid: "13121001702", county_fips: "13121", county_name: "Fulton",
    address: "687 and 707 Angier Ave NE, Atlanta, GA", site_action: "demolish_replace", tenure: "for_sale", structure: "5plus",
    units: { UH: 0, H: 0, PH: 52 },
    acres_reported: [
      { value: 0.638, source: "Fulton Tax Parcels GIS sum (0.158+0.480), queried 2026-11-30", role: "primary" },
      { value: 0.64, source: "Zoning Committee / ordinance text (Nov 2026)" },
      { value: 0.68, source: "Nov 5, 2026 staff report / ZRB agenda, 29,653 sq ft net" },
    ],
    parcels: [{ parcel_id: "ANGIER-687-707", acres: 0.638, tract_geoid: "13121001702", assessed_value: 2_000_000 }],
    assessed_value: 2_000_000, assessed_value_status: "known",
    assessed_value_source: { source: "synthetic test assessed value (never public copy)", tax_year: 2025 },
    valuation_res: 2_000_000, valuation_nonres: 0, abated_share: 0, jobs_status: "not_applicable", run_kind: "ANALOG", project_id, uses: [],
    existing_homes: {
      status: "known",
      counts_reported: [
        { value: 24, source: "City of Atlanta Affordable Housing Impact Statement projection (may change)", role: "primary" },
        { value: 22, source: "Fulton Tax Parcels GIS living units, queried 2026-11-30" },
      ],
      bands: [{ count: 24, occupancy: "occupied", ami_pct_cap: 80 }],
    },
    sale_bands: [{ count: 52, sale_price: 600_000, product: "condo" }],
  };
  const prov: Record<string, unknown> = {};
  for (const f of requiredFacts(base as any)) prov[f] = { value: "synthetic", source: "synthetic unit-test fixture (ANALOG)", date: "2025-01-01", source_type: "synthetic" };
  return { ...base, provenance: prov };
}

async function main() {
  const dbName = `scorer_regtest_${process.pid}`;
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  const testUrl = new URL(url); testUrl.pathname = `/${dbName}`;
  const pool = new pg.Pool({ connectionString: testUrl.toString(), max: 20 });
  const db = pool as unknown as PgQueryable;
  try {
    await t("migration text: CREATE TABLE IF NOT EXISTS run_registry only; no DROP/ALTER; PK on (project_id, run_date, seq)", async () => {
      const sql = migration.replace(/--.*$/gm, "");
      assert(/CREATE TABLE IF NOT EXISTS run_registry\s*\(/.test(sql), "idempotent create");
      assert(!/\b(DROP|ALTER|TRUNCATE|DELETE|UPDATE|INSERT|GRANT|REVOKE)\b/i.test(sql), "no DROP/ALTER/DML");
      assert(/PRIMARY KEY \(project_id, run_date, seq\)/.test(sql), "unique key");
      const tables = Array.from(sql.matchAll(/(?:TABLE(?: IF NOT EXISTS)?|ON TABLE)\s+([a-z_."]+)/gi)).map((m) => m[1]);
      assert(tables.every((x) => x === "run_registry"), JSON.stringify(tables));
    });
    await t("missing table fails closed: RUN_REGISTRY_NOT_DURABLE (503), table check false", async () => {
      assert((await runRegistryTableExists(db)) === false, "table should not exist yet");
      let err: unknown;
      try { await allocateRunSeqPostgres(db, "pg-smoke", "20261201"); } catch (e) { err = e; }
      assert(err instanceof RunRegistryNotDurableError, String(err));
      const r = await scoreWithPostgresRegistry(validIntake("pg-smoke"), db, "2026-12-01");
      assert(r.http === 503 && JSON.stringify(r.result).includes("RUN_REGISTRY_NOT_DURABLE"), JSON.stringify(r));
    });
    await t("migration applies and is idempotent (run twice)", async () => {
      await pool.query(migration);
      await pool.query(migration);
      assert(await runRegistryTableExists(db), "table exists");
      const { rows } = await pool.query("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'run_registry'::regclass AND contype IN ('p','u')");
      assert(rows.length === 1 && rows[0].d === "PRIMARY KEY (project_id, run_date, seq)", JSON.stringify(rows));
    });
    await t("sequential allocation r01, r02, r03; new date restarts at 1; other project independent", async () => {
      const a = [await allocateRunSeqPostgres(db, "seq-test", "20261201"), await allocateRunSeqPostgres(db, "seq-test", "20261201"), await allocateRunSeqPostgres(db, "seq-test", "20261201")];
      assert(JSON.stringify(a) === "[1,2,3]", JSON.stringify(a));
      assert((await allocateRunSeqPostgres(db, "seq-test", "20261202")) === 1, "date restart");
      assert((await allocateRunSeqPostgres(db, "other-project", "20261201")) === 1, "independent project");
    });
    await t("40 concurrent allocations (retry budget 50) get distinct seqs 1..40; 8 concurrent with the default budget get 1..8", async () => {
      const got = await Promise.all(Array.from({ length: 40 }, () => allocateRunSeqPostgres(db, "race-test", "20261201", 50)));
      // Realistic burst with the default retry budget: 8 concurrent callers.
      const burst = await Promise.all(Array.from({ length: 8 }, () => allocateRunSeqPostgres(db, "burst-test", "20261201")));
      assert(new Set(burst).size === 8 && Math.max(...burst) === 8, JSON.stringify(burst));
      const sorted = [...got].sort((x, y) => x - y);
      assert(JSON.stringify(sorted) === JSON.stringify(Array.from({ length: 40 }, (_, i) => i + 1)), JSON.stringify(sorted));
      const { rows } = await pool.query("SELECT count(*)::int AS n, count(DISTINCT seq)::int AS d FROM run_registry WHERE project_id = 'race-test'");
      assert(rows[0].n === 40 && rows[0].d === 40, JSON.stringify(rows));
    });
    await t("a committed (project_id, run_date, seq) cannot be inserted twice (PK rejects with 23505)", async () => {
      let code = "";
      try { await pool.query("INSERT INTO run_registry (project_id, run_date, seq) VALUES ('seq-test','20261201',1)"); } catch (e) { code = (e as { code?: string }).code ?? ""; }
      assert(code === "23505", code);
    });
    await t(`persistent unique violations fail closed with RUN_ID_COLLISION after ${PG_ALLOCATE_MAX_ATTEMPTS} attempts`, async () => {
      let calls = 0;
      const always: PgQueryable = { query: async () => { calls++; throw Object.assign(new Error("duplicate key"), { code: "23505" }); } };
      let err: unknown;
      try { await allocateRunSeqPostgres(always, "x-project", "20261201"); } catch (e) { err = e; }
      assert(err instanceof RunIdCollisionError && calls === PG_ALLOCATE_MAX_ATTEMPTS, `${err} calls=${calls}`);
      const r = await scoreWithPostgresRegistry(validIntake("x-project"), always, "2026-12-01");
      assert(r.http === 503 && JSON.stringify(r.result).includes("RUN_ID_COLLISION"), JSON.stringify(r));
    });
    await t("end to end: route scorer uses the Postgres seq (pg-e2e-20261201-r01 then r02) and the row is stored", async () => {
      const r1 = await scoreWithPostgresRegistry(validIntake("pg-e2e"), db, "2026-12-01");
      const r2 = await scoreWithPostgresRegistry(validIntake("pg-e2e"), db, "2026-12-01");
      assert((r1.result as any).run_id === "pg-e2e-20261201-r01" && (r2.result as any).run_id === "pg-e2e-20261201-r02", `${(r1.result as any).run_id} ${(r2.result as any).run_id}`);
      const { rows } = await pool.query("SELECT seq FROM run_registry WHERE project_id='pg-e2e' AND run_date='20261201' ORDER BY seq");
      assert(rows.map((x) => x.seq).join(",") === "1,2", JSON.stringify(rows));
      assert((r1.result as any).status === "OK", JSON.stringify((r1.result as any).reasons));
    });
    await t("Auditor R2-3: terminating the idle pooled backend (pg_terminate_backend) does not crash Node; registry marked not durable", async () => {
      clearRunRegistryPgDegraded();
      const p = createRunRegistryPool(testUrl.toString(), 1);
      const { rows } = await p.query("SELECT pg_backend_pid() AS pid");
      const pid = rows[0].pid as number;
      // The client is now idle in the pool. Kill its backend from another session.
      await pool.query("SELECT pg_terminate_backend($1)", [pid]);
      const deadline = Date.now() + 5000;
      while (!runRegistryPgDegraded() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      const d = runRegistryPgDegraded();
      assert(d && /terminat/i.test(d.message), `expected degraded after terminate, got ${JSON.stringify(d)}`);
      // Still alive and the pool recovers with a fresh client once re-verified.
      clearRunRegistryPgDegraded();
      assert(await runRegistryTableExists(p as unknown as PgQueryable), "re-verify after reconnect");
      await p.end();
    });
    await t("Daniel S17: rejected intakes (invalid body, missing project_id, bad run_kind) answer 400 and never INSERT into run_registry", async () => {
      const count = async () => (await pool.query("SELECT count(*)::int AS n FROM run_registry")).rows[0].n as number;
      const before = await count();
      for (const bad of [{}, { project_id: "pg-s17" }, { ...validIntake("pg-s17"), project_id: undefined }, { ...validIntake("pg-s17"), run_kind: "LIVE" }]) {
        const r = await scoreWithPostgresRegistry(bad, db, "2026-12-01");
        assert(r.http === 400 && (r.result as any).run_id === null, `${r.http} ${JSON.stringify((r.result as any).reasons)}`);
      }
      assert((await count()) === before, `registry changed: ${before} -> ${await count()}`);
      const ok = await scoreWithPostgresRegistry(validIntake("pg-s17"), db, "2026-12-01");
      assert(ok.http === 200 && (ok.result as any).run_id === "pg-s17-20261201-r01" && (await count()) === before + 1, `${ok.http} ${(ok.result as any).run_id}`);
    });
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.end();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed, ${results.length} total`);
  const out = process.argv[2];
  if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, "pg_registry_test_results.json"), JSON.stringify({ server: "local throwaway Postgres 127.0.0.1 (not DATABASE_URL)", results }, null, 2)); }
  if (failed) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });

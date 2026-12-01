/**
 * Automated tests for the project-level scorer.
 * Run: npm run test:project-scorer
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { scoreProject } from "./score.ts";
import { validateIntake } from "./validate.ts";
import { buildRecord } from "./buildRecord.ts";
import { chooseIndicators, _clearRankCache } from "./reference.ts";
import { loadScorerData, _setDataForTests, _resetData } from "./loadData.ts";
import { DEMOLITION_LOSS_WEIGHTS, EDUCATIONAL_DISCLAIMER } from "./params.ts";
import type { ProjectIntake, ScoreResult } from "./types.ts";

type TestFn = () => void;
const tests: { name: string; fn: TestFn }[] = [];
function test(name: string, fn: TestFn) {
  tests.push({ name, fn });
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function angierBase(over: Partial<ProjectIntake> = {}): ProjectIntake {
  const base: ProjectIntake = {
    as_of: "2026-12-01",
    tract_geoid: "13121001702",
    county_fips: "13121",
    county_name: "Fulton",
    address: "687 and 707 Angier Ave NE, Atlanta, GA",
    site_action: "demolish_replace",
    tenure: "for_sale",
    structure: "5plus",
    units: { UH: 0, H: 0, PH: 52 },
    acres_reported: [
      { value: 0.638, source: "Fulton Tax Parcels GIS sum (0.158+0.480), queried 2026-11-30", role: "primary" },
      { value: 0.64, source: "Zoning Committee / ordinance text (Nov 2026)" },
      { value: 0.68, source: "Nov 5, 2026 staff report / ZRB agenda, 29,653 sq ft net" },
    ],
    parcels: [
      { parcel_id: "ANGIER-687-707", acres: 0.638, tract_geoid: "13121001702", assessed_value: 2_000_000 },
    ],
    assessed_value: 2_000_000,
    assessed_value_status: "known",
    valuation_res: 2_000_000,
    jobs_status: "not_applicable",
    uses: [],
    existing_homes: {
      status: "known",
      counts_reported: [
        { value: 24, source: "City of Atlanta Affordable Housing Impact Statement projection (may change)", role: "primary" },
        { value: 22, source: "Fulton Tax Parcels GIS living units, queried 2026-11-30" },
      ],
      bands: [{ count: 24, occupancy: "occupied", ami_pct_cap: 80 }],
    },
  };
  return { ...base, ...over, existing_homes: over.existing_homes ?? base.existing_homes, parcels: over.parcels ?? base.parcels, acres_reported: over.acres_reported ?? base.acres_reported, units: over.units ?? base.units };
}

// ---- (a) Angier Ave
test("Angier: missing assessed value is NOT_SCORABLE AV_MISSING", () => {
  const r = scoreProject(angierBase({ assessed_value: null, assessed_value_status: "missing", parcels: [{ parcel_id: "ANGIER-687-707", acres: 0.638, tract_geoid: "13121001702" }] }));
  assert(r.status === "NOT_SCORABLE", `expected NOT_SCORABLE, got ${r.status}`);
  assert(r.reasons.some((x) => x.code === "AV_MISSING"), JSON.stringify(r.reasons));
  assert(r.disclaimer === EDUCATIONAL_DISCLAIMER, "disclaimer missing");
});

test("Angier: unknown jobs is NOT_SCORABLE JOBS_UNKNOWN", () => {
  const r = scoreProject(angierBase({ jobs_status: "unknown" }));
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "JOBS_UNKNOWN"), JSON.stringify(r.reasons));
});

test("Angier: clean intake (AV supplied, housing-only jobs n/a, 24 occupied affordable existing) is scorable", () => {
  const r = scoreProject(angierBase(), { includeEngineScore: true, now: "2026-12-01" });
  if (r.status !== "OK") throw new Error(`expected OK, got ${r.status} ${JSON.stringify(r.status === "NOT_SCORABLE" ? r.reasons : r)}`);
  assert(typeof r.score === "number" && r.score >= 0 && r.score <= 69, `preview score ${r.score}`);
  assert(r.current === true, "should be current on 2026-12-01");
  assert(r.disclaimer === EDUCATIONAL_DISCLAIMER, "disclaimer");
  assert(!JSON.stringify(r).includes("projectedAnnualROI"), "must not emit ROI field");
  assert(!JSON.stringify(r).toLowerCase().includes("invest"), "must not say invest");
  assert(r.demolition && Number((r.demolition as any).existing_count) === 24, "demolition of 24 existing");
});

// ---- (c) fixture-leak regression
test("fixture-leak regression: record is built only from intake (no T10 leftover parcel or 1966 year)", () => {
  const intake = angierBase();
  const rec = buildRecord(intake);
  assert(rec.year_built == null, `year_built leaked: ${rec.year_built}`);
  assert(rec.total_units === 52, `units ${rec.total_units}`);
  assert(rec.units.PH === 52 && rec.units.UH === 0, `for-sale PH must not be re-tiered as UH: ${JSON.stringify(rec.units)}`);
  assert(rec.acres.toNumber() === 0.638, `acres ${rec.acres}`);
  // no EXAMPLE-P2 0.2 ac
  const v = validateIntake(intake);
  assert(v.reasons.length === 0, JSON.stringify(v.reasons));
});

// ---- (d) non-GA GEOID
test("non-GA GEOID is rejected with GEOID_NOT_GEORGIA", () => {
  const r = scoreProject(angierBase({ tract_geoid: "36061000700", county_fips: "36061", county_name: "New York" }));
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "GEOID_NOT_GEORGIA"), JSON.stringify(r.reasons));
});

// ---- (e) Richmond name collision
test("Richmond city VA (51760) is not scored as Richmond County GA (13245)", () => {
  const r = scoreProject(
    angierBase({
      tract_geoid: "51760010100",
      county_fips: "51760",
      county_name: "Richmond",
    })
  );
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "GEOID_NOT_GEORGIA"), JSON.stringify(r.reasons));
  assert(!JSON.stringify(r).includes("13245"), "must not have used Georgia Richmond FIPS");
});

test("Richmond County GA (13245) looks up by FIPS, not the name Richmond", () => {
  const v = validateIntake(
    angierBase({
      tract_geoid: "13245010500",
      county_fips: "13245",
      county_name: "Richmond",
    })
  );
  // may be unscoreable for other reasons (tract may or may not exist / AV etc.) but must not be GEOID_NOT_GEORGIA
  assert(!v.reasons.some((x) => x.code === "GEOID_NOT_GEORGIA"), JSON.stringify(v.reasons));
  assert(
    v.reasons.every((x) => !x.detail.includes("51760")),
    "VA FIPS must not appear"
  );
});

// ---- Decision 4: same-county fallback + cross-county guard
test("Decision 4: high-MOE tract field falls back to the same county and is labeled", () => {
  _resetData();
  const data = loadScorerData();
  const geoid = "13121001702";
  const tract = { ...data.tracts[geoid], cv_commute45: 0.95 };
  _setDataForTests({ tracts: { ...data.tracts, [geoid]: tract } });
  _clearRankCache();
  const chosen = chooseIndicators(geoid, "13121");
  assert(chosen.reasons.length === 0, JSON.stringify(chosen.reasons));
  const flag = chosen.flags.find((f) => f.field === "commute45");
  assert(flag && flag.used === "county figure used", `flag=${JSON.stringify(flag)}`);
  assert(flag!.reason === "high MOE", `reason=${flag!.reason}`);
  assert(flag.county_fips === "13121", `county_fips=${flag.county_fips}`);
  const fulton = data.counties["13121"].commute45;
  assert(fulton != null, "Fulton county commute45 missing");
  assert(chosen.vals.commute45.toNumber() === fulton, `used ${chosen.vals.commute45.toNumber()} expected Fulton ${fulton}`);
  const cherokee = data.counties["13057"].commute45;
  assert(Math.abs(chosen.vals.commute45.toNumber() - (cherokee ?? 0)) > 1e-6, "must not have used Cherokee commute45");
  _resetData();
  _clearRankCache();
});

test("Decision 4 cross-county guard: if the project's county figure is missing, do not use Cherokee", () => {
  _resetData();
  const data = loadScorerData();
  const geoid = "13121001702";
  const tract = { ...data.tracts[geoid], commute45: null, cv_commute45: null };
  const fulton = { ...data.counties["13121"], commute45: null };
  _setDataForTests({
    tracts: { ...data.tracts, [geoid]: tract },
    counties: { ...data.counties, "13121": fulton },
  });
  _clearRankCache();
  const chosen = chooseIndicators(geoid, "13121");
  assert(chosen.reasons.some((r) => r.code === "COUNTY_FIGURE_MISSING"), JSON.stringify(chosen.reasons));
  assert(chosen.reasons.some((r) => r.detail.includes("13121")), "reason should name the project county");
  assert(
    chosen.vals.commute45 == null,
    `commute45 should not have been filled (got ${chosen.vals.commute45?.toString()})`
  );
  _resetData();
  _clearRankCache();
});

// ---- Decision 5: freshness
test("Decision 5: before LODES expiry (2026-12-01) the score is current", () => {
  const r = scoreProject(angierBase(), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r));
  assert(r.current === true, "current");
  assert(r.data_outdated.length === 0, JSON.stringify(r.data_outdated));
  assert(!r.data_outdated_label, r.data_outdated_label ?? "");
});

test("Decision 5: after LODES expiry the output flags 'data outdated: LODES 2023'", () => {
  const r = scoreProject(angierBase(), { now: "2027-02-01" });
  // may still be numerically scorable, but must not be silent/current
  assert(r.data_outdated.includes("LODES 2023"), JSON.stringify(r.data_outdated));
  assert(r.data_outdated_label === "data outdated: LODES 2023" || (r.data_outdated_label ?? "").includes("LODES 2023"), r.data_outdated_label ?? "");
  assert(r.current === false, "must not be marked current");
});

// ---- Decision 7: demolition loss
test("Decision 7: Angier 24 occupied units at 50-80% AMI apply the heavier occupied_affordable weight", () => {
  const r = scoreProject(angierBase(), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r));
  const d = r.demolition as any;
  assert(d, "demolition block missing");
  assert(d.method === "NEW-METHOD", d.method);
  assert(d.category_counts.occupied_affordable === 24, JSON.stringify(d.category_counts));
  const expected = 24 * Number(DEMOLITION_LOSS_WEIGHTS.occupied_affordable.toNumber());
  assert(Math.abs(Number(d.weighted_loss) - expected) < 1e-6, `loss ${d.weighted_loss} != ${expected}`);
  assert(d.net_unit_count === 52 - 24, `net ${d.net_unit_count}`);
});

test("Decision 7: 22 existing occupied affordable also applies the heavier weight", () => {
  const r = scoreProject(
    angierBase({
      existing_homes: {
        status: "known",
        counts_reported: [{ value: 22, source: "Fulton GIS living units, queried 2026-11-30", role: "primary" }],
        bands: [{ count: 22, occupancy: "occupied", ami_pct_cap: 80 }],
      },
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r));
  const d = (r as any).demolition;
  assert(d.category_counts.occupied_affordable === 22, JSON.stringify(d.category_counts));
  assert(Math.abs(Number(d.weighted_loss) - 22) < 1e-6, d.weighted_loss);
});

test("Decision 7: unknown existing homes is NOT_SCORABLE 'existing homes unknown'", () => {
  const r = scoreProject(angierBase({ existing_homes: { status: "unknown" } }));
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "EXISTING_HOMES_UNKNOWN"), JSON.stringify(r.reasons));
  assert(r.reasons.some((x) => x.detail.toLowerCase().includes("existing homes unknown")), JSON.stringify(r.reasons));
});

// ---- (b) 200-scenario set
type Tally = { n: number; scorable: number; not_scorable: number; by_reason: Record<string, number>; rows: Record<string, unknown>[] };

function mapScenario(s: any): unknown {
  const fips: string = s.county_fips || (s.tract_geoid || "").slice(0, 5);
  const geoid: string = s.tract_geoid;
  const land = s.land || {};
  const program = s.program || {};
  const acres = (land.acres_reported || []).map((a: any, i: number) => ({
    value: a.value,
    source: a.source || "scenario",
    role: i === 0 ? "primary" : "alternate",
  }));
  const parcels = (land.parcels || []).map((p: any) => ({
    parcel_id: p.parcel_id,
    acres: p.acres,
    tract_geoid: p.tract || geoid,
    assessed_value: p.assessed_value ?? land.assessed_value_total,
    year_built: p.year_built ?? land.year_built ?? null,
  }));
  const demolished = program.existing_units_demolished ?? 0;
  const existing_homes =
    demolished > 0
      ? {
          // count without occupancy/affordability bands is incomplete — fail closed, never guess
          status: "known",
          counts_reported: [{ value: demolished, source: "scenario program.existing_units_demolished (synthetic)", role: "primary" }],
          bands: [], // triggers EXISTING_HOMES_UNKNOWN (no guess of occupancy/tier)
        }
      : { status: "none" };
  return {
    as_of: s.as_of || "2026-12-01",
    tract_geoid: geoid,
    county_fips: fips,
    county_name: s.county_name,
    site_action: program.site_action || "greenfield",
    tenure: program.tenure === "rent" ? "rent" : "for_sale",
    structure: program.structure === "1unit" ? "1unit" : "5plus",
    units: program.units || { UH: 0, H: 0, PH: 0 },
    rents: program.tenure === "rent" && program.rents
      ? Object.entries(program.rents).map(([k, monthly]) => ({
          count: (program.units && (program.units as any)[k]) || 0,
          monthly_rent: monthly as number,
        })).filter((x) => x.count > 0)
      : undefined,
    acres_reported: acres.length ? acres : [{ value: 1, source: "missing-in-scenario", role: "primary" }],
    parcels: parcels.length ? parcels : [{ parcel_id: s.id, acres: 1, tract_geoid: geoid, assessed_value: land.assessed_value_total }],
    assessed_value: land.assessed_value_total,
    assessed_value_status: land.assessed_value_total ? "known" : "missing",
    valuation_res: program.valuation_res ?? 0,
    valuation_nonres: program.valuation_nonres ?? 0,
    abated_share: program.abated_share ?? 0,
    uses: program.uses || [],
    jobs_status: (program.uses && program.uses.length) ? "known" : "not_applicable",
    existing_homes,
  };
}

function runScenarioFile(path: string): Tally {
  const tally: Tally = { n: 0, scorable: 0, not_scorable: 0, by_reason: {}, rows: [] };
  if (!existsSync(path)) {
    throw new Error(`scenario file missing: ${path}`);
  }
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const s = JSON.parse(line);
    tally.n++;
    const r: ScoreResult = scoreProject(mapScenario(s), { now: "2026-12-01" });
    if (r.status === "OK") {
      tally.scorable++;
      tally.rows.push({ id: s.id, status: "OK", score: r.score, county_fips: s.county_fips, tract: s.tract_geoid });
    } else {
      tally.not_scorable++;
      const codes = Array.from(new Set(r.reasons.map((x) => x.code)));
      for (const c of codes) tally.by_reason[c] = (tally.by_reason[c] || 0) + 1;
      tally.rows.push({ id: s.id, status: "NOT_SCORABLE", reasons: codes, county_fips: s.county_fips, tract: s.tract_geoid });
    }
  }
  return tally;
}

test("200-scenario set: run all and tabulate scorable vs not-scorable by reason", () => {
  const dir = "/workspace/artifacts/research/scenario_stress_100_20261201";
  const t1 = runScenarioFile(`${dir}/scenarios.jsonl`);
  const t2 = runScenarioFile(`${dir}/team_scenarios.jsonl`);
  const combined: Tally = {
    n: t1.n + t2.n,
    scorable: t1.scorable + t2.scorable,
    not_scorable: t1.not_scorable + t2.not_scorable,
    by_reason: { ...t1.by_reason },
    rows: [...t1.rows, ...t2.rows],
  };
  for (const [k, v] of Object.entries(t2.by_reason)) combined.by_reason[k] = (combined.by_reason[k] || 0) + v;
  assert(combined.n === 200, `expected 200 scenarios, got ${combined.n}`);
  const outDir = "/workspace/artifacts/builds/project_scorer_20261201";
  mkdirSync(outDir, { recursive: true });
  const summary = {
    n: combined.n,
    scorable: combined.scorable,
    not_scorable: combined.not_scorable,
    by_reason: combined.by_reason,
    random_set: { n: t1.n, scorable: t1.scorable, not_scorable: t1.not_scorable, by_reason: t1.by_reason },
    team_set: { n: t2.n, scorable: t2.scorable, not_scorable: t2.not_scorable, by_reason: t2.by_reason },
    scored_at: "2026-12-01",
    note: "Synthetic projects. Georgia-only scorer: non-GA GEOIDs are NOT_SCORABLE. Demolished homes without occupancy/affordability bands fail closed.",
  };
  writeFileSync(`${outDir}/scenario_200_tally.json`, JSON.stringify(summary, null, 2));
  writeFileSync(`${outDir}/scenario_200_rows.jsonl`, combined.rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  console.log("  [200-scenario tally]", JSON.stringify(summary, null, 2));
});

async function main() {
  let passed = 0;
  let failed = 0;
  const failures: string[] = [];
  for (const t of tests) {
    try {
      t.fn();
      passed++;
      console.log(`ok  - ${t.name}`);
    } catch (e) {
      failed++;
      const msg = e instanceof Error ? e.stack || e.message : String(e);
      failures.push(`${t.name}\n${msg}`);
      console.error(`FAIL- ${t.name}\n${msg}`);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed, ${passed + failed} total`);
  const outDir = "/workspace/artifacts/builds/project_scorer_20261201";
  mkdirSync(outDir, { recursive: true });
  const report = { passed, failed, total: passed + failed, failures };
  writeFileSync(`${outDir}/unit_test_results.json`, JSON.stringify(report, null, 2));
  if (failed) process.exit(1);
}

main();

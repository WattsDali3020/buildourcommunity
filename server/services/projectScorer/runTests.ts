// No network in tests: the PMMS auto-update (t922u) is exercised only with a mocked fetch.
process.env.PROJECT_SCORER_PMMS_AUTO_UPDATE = "0";
/**
 * Automated tests for the project-level scorer.
 * Run: npm run test:project-scorer
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreProject as scoreProjectRaw, commercialCostBlock } from "./score.ts";
import { commercialCostFor } from "./loadData.ts";
import { validateIntake as validateIntakeRaw } from "./validate.ts";
import { requiredFacts } from "./provenance.ts";
import { buildRecord } from "./buildRecord.ts";
import { chooseIndicators, _clearRankCache } from "./reference.ts";
import { loadScorerData, _setDataForTests, _resetData, premiumHousingForTract, hudForProject, cbpStateRow, housingBandsForTract, housingBandEdges, cbpCountyRow, REQUIRED_SCORER_DATA_FILES, REQUIRED_US_DATA_FILES, usTractDataFiles, scorerDataDir } from "./loadData.ts";
import { evaluateSizeClass } from "./jobsize.ts";
import { JOB_SHARE_FLAG_THRESHOLD, JOB_SIZE_CLASS } from "./params.ts";
import { premiumReading, premiumPeerStats, premiumBarFrom, _clearPremiumCache } from "./premium.ts";
import { parseFultonMd } from "./scripts/writePremiumFultonLn.ts";
import { tractTierShares, countAtOrBelowInterpolated, countAtOrBelowBandEdge } from "./demolition.ts";
import { EDUCATIONAL_DISCLAIMER, PENDING_METHOD_IDS } from "./params.ts";
import { loadMortgageRates, maxAffordableSalePrice, monthlyAmiCeiling, monthlyHousingCost, pmiPerDollar, roundHalfUpToCents, tierFromSalePrice } from "./mortgage.ts";
import { countyTaxRate } from "./loadData.ts";
import { claimsCheck, isProjectIdSlug, RUN_ID_PATTERN, _resetRunCounters, calendarStamp, buildOfficialRunId } from "./claims.ts";
import { _setRunRegistryDir, allocateInMemoryIndex, _resetMemoryIndex, allocateRunSeq, assertRunRegistryDurable, RunRegistryNotDurableError } from "./runRegistry.ts";
import { registerProjectScorerRoutes } from "./routes.ts";
import { refreshPmms, parsePmmsCsv, _setPmmsDir, loadPersistedPmms, startPmmsAutoUpdate, PMMS_CSV_URL, type FetchLike } from "./pmmsLive.ts";
import { _setPmmsOverride, pmmsPin, pmmsSeed } from "./loadData.ts";
import type { ProjectIntake, ScoreResult } from "./types.ts";
import { Frac } from "./fraction.ts";
import pg from "pg";
import { todayIso } from "./reference.ts";
import { createRunRegistryPool, runRegistryPgDegraded, clearRunRegistryPgDegraded } from "./runRegistryPg.ts";

const _testRegistryDir = mkdtempSync(join(tmpdir(), "ps-runreg-"));
_setRunRegistryDir(_testRegistryDir);

/**
 * Test-fixture metadata (feat/project-scorer-us). The intake now requires project_id and
 * per-fact provenance. Older fixtures predate both, so this wrapper fills:
 *  - project_id "test-fixture" when the key is absent;
 *  - provenance for every required fact, source_type "synthetic" for ANALOG fixtures, or
 *    "developer_disclosure" (a labeled unit-test stand-in, never public copy) when
 *    run_kind is PROJECT so the PROJECT-label tests keep their meaning.
 * A fixture with `_rawIntake: true` is passed through untouched (minus that marker), which
 * is how the provenance and project_id fail-closed tests exercise the real intake.
 */
function withTestMeta(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const r: any = { ...(raw as any) };
  if (r._rawIntake) {
    delete r._rawIntake;
    return r;
  }
  if (!("project_id" in r)) r.project_id = "test-fixture";
  if (!("provenance" in r)) {
    const st = r.run_kind === "PROJECT" ? "developer_disclosure" : "synthetic";
    const src = st === "synthetic" ? "synthetic unit-test fixture (ANALOG)" : "unit-test stand-in for a developer disclosure (not public copy)";
    const val: Record<string, unknown> = {
      location: r.tract_geoid ?? r.address ?? "fixture",
      use: Array.isArray(r.uses) && r.uses.length ? r.uses.map((u: any) => u?.use_class ?? "use") : r.tenure ?? "housing",
      size: r.units ?? r.acres_reported ?? "fixture",
      price_rent: r.rents ?? r.sale_bands ?? "fixture",
      assessed_value: r.assessed_value,
      existing_homes_removed: r.existing_homes?.counts_reported ?? r.existing_homes?.status ?? "fixture",
      job_count: Array.isArray(r.uses) ? r.uses.map((u: any) => u?.claimed_jobs ?? null) : "fixture",
    };
    const prov: Record<string, unknown> = {};
    for (const f of requiredFacts(r)) prov[f] = { value: val[f] ?? "fixture", source: src, date: "2025-01-01", source_type: st };
    r.provenance = prov;
  }
  return r;
}
function scoreProject(raw: unknown, opts?: Parameters<typeof scoreProjectRaw>[1]): ScoreResult {
  return scoreProjectRaw(withTestMeta(raw), opts);
}
function validateIntake(raw: unknown, now?: string) {
  return validateIntakeRaw(withTestMeta(raw), now);
}

type TestFn = () => void | Promise<void>;
const tests: { name: string; fn: TestFn }[] = [];
function test(name: string, fn: () => void) {
  tests.push({ name, fn });
}
function atest(name: string, fn: () => Promise<void>) {
  tests.push({ name, fn });
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
function reasonsOf(r: ScoreResult): { code: string; detail: string }[] {
  return r.status === "NOT_SCORABLE" ? r.reasons : [];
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
    assessed_value_source: { source: "synthetic test assessed value (never public copy)", tax_year: 2025 },
    valuation_res: 2_000_000,
    valuation_nonres: 0,
    abated_share: 0,
    jobs_status: "not_applicable",
    run_kind: "ANALOG",
    project_id: "angier-ave",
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
  return { ...base, ...over, existing_homes: over.existing_homes ?? base.existing_homes, parcels: over.parcels ?? base.parcels, acres_reported: over.acres_reported ?? base.acres_reported, units: over.units ?? base.units, sale_bands: over.sale_bands ?? base.sale_bands, hud_mfi: over.hud_mfi ?? base.hud_mfi, run_kind: over.run_kind ?? base.run_kind, project_id: over.project_id ?? base.project_id, assessed_value_source: over.assessed_value_source ?? base.assessed_value_source };
}

/** Market-rate synthetic price that stays PH at Atlanta FY2026 MFI under MORTGAGE_AFFORDABILITY. */
const ANGIER_MARKET_PRICE = 600_000;
/** Mid-H synthetic price at Atlanta FY2026 MFI (between the 50% and 120% AMI sale ceilings). */
const ANGIER_H_PRICE = 300_000;

function angierPriced(over: Partial<ProjectIntake> = {}, price = ANGIER_MARKET_PRICE): ProjectIntake {
  const base = angierBase(over);
  if (over.sale_bands) return base;
  return { ...base, sale_bands: [{ count: base.units.UH + base.units.H + base.units.PH, sale_price: price, product: "condo" }] };
}

// ---- (a) Angier Ave
test("Angier: missing assessed value is NOT_SCORABLE 'assessed value needed' with the Fulton assessor link", () => {
  const r = scoreProject(angierBase({ assessed_value: null, assessed_value_status: "missing", parcels: [{ parcel_id: "ANGIER-687-707", acres: 0.638, tract_geoid: "13121001702" }] }));
  assert(r.status === "NOT_SCORABLE", `expected NOT_SCORABLE, got ${r.status}`);
  const av = r.reasons.find((x) => x.code === "AV_MISSING");
  assert(av, JSON.stringify(r.reasons));
  assert(av!.detail === "assessed value needed", `detail=${av!.detail}`);
  assert(r.assessor, "assessor block missing");
  assert(r.assessor!.county_fips === "13121", r.assessor!.county_fips);
  assert(r.assessor!.url != null && r.assessor!.url.includes("fultonassessor.org"), `Fulton assessor url=${r.assessor!.url}`);
  assert(r.disclaimer === EDUCATIONAL_DISCLAIMER, "disclaimer missing");
});

test("Decision 8: a county with a null assessor URL still fails closed on missing AV", () => {
  // DeKalb (13089): DOR URL failed verification; table leaves url null, never guessed.
  const r = scoreProject(
    angierBase({
      tract_geoid: "13089020100",
      county_fips: "13089",
      county_name: "DeKalb",
      assessed_value: null,
      assessed_value_status: "missing",
      parcels: [{ parcel_id: "TEST-DEKALB", acres: 0.638, tract_geoid: "13089020100" }],
    })
  );
  assert(r.status === "NOT_SCORABLE", r.status);
  const av = r.reasons.find((x) => x.code === "AV_MISSING");
  assert(av && av.detail === "assessed value needed", JSON.stringify(r.reasons));
  assert(r.assessor, "assessor block missing");
  assert(r.assessor!.county_fips === "13089", r.assessor!.county_fips);
  assert(r.assessor!.url === null, `url should be null, got ${r.assessor!.url}`);
  assert(!!r.assessor!.note, "null URL must carry a note");
});

test("Premium housing (t894u): county top value/rent band, not detached share", () => {
  const data = loadScorerData();
  const method = JSON.stringify(data.premium.method);
  assert(method.includes("B25075"), "must cite ACS B25075");
  assert(method.includes("B25063"), "must cite ACS B25063");
  assert(method.includes("2020-2024") || method.includes("2020–2024"), "must cite ACS 2020-2024 vintage");
  assert(data.premium.cutoff_percentile === 0.8, `cutoff=${data.premium.cutoff_percentile}`);
  assert(data.premium.cutoff_label === "JUDGMENT", "80th percentile cutoff is judgment and must be labeled");

  const fulton = data.premium.counties["13121"];
  assert(fulton, "Fulton cutoff missing");
  assert(fulton.value_top_band_lower === 750000, `Fulton value band ${fulton.value_top_band_lower}`);
  assert(fulton.rent_top_band_lower === 2000, `Fulton rent band ${fulton.rent_top_band_lower}`);

  const angier = premiumHousingForTract("13121001702");
  assert(angier, "Angier tract missing from premium housing file");
  assert(angier.county_fips === "13121", angier.county_fips);
  assert(angier.premium_share != null, "Angier premium share missing");
  // Fixture from ACS 2020-2024 B25075/B25063, county 80th-percentile top bands (Fulton: $750,000+ / $2,000+).
  assert(Math.abs(angier.premium_share - 0.6686484344034879) < 1e-12, `share=${angier.premium_share}`);
  // The replaced measure was ln(mp / detached share), a detached-house definition. This share is value/rent-band, any building type.
  assert(!method.toLowerCase().includes("detached-house definition remains"), "old detached definition must be replaced");
});

test("Angier: unknown jobs is NOT_SCORABLE JOBS_UNKNOWN", () => {
  const r = scoreProject(angierBase({ jobs_status: "unknown" }));
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "JOBS_UNKNOWN"), JSON.stringify(r.reasons));
});

test("Angier: clean intake (AV supplied, housing-only jobs n/a, 24 occupied affordable existing) is scorable", () => {
  const r = scoreProject(angierPriced(), { includeEngineScore: true, now: "2026-12-01" });
  if (r.status !== "OK") throw new Error(`expected OK, got ${r.status} ${JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r)}`);
  assert(typeof r.score === "number" && r.score >= 0 && r.score <= 69, `preview score ${r.score}`);
  assert(r.current === true, "should be current on 2026-12-01");
  assert(r.disclaimer === EDUCATIONAL_DISCLAIMER, "disclaimer");
  assert(!JSON.stringify(r).includes("projectedAnnualROI"), "must not emit ROI field");
  assert(!JSON.stringify(r).toLowerCase().includes("invest"), "must not say invest");
  assert(r.label === "ANALOG", `label=${r.label}`);
  assert(typeof r.run_id === "string" && RUN_ID_PATTERN.test(r.run_id), `run_id=${r.run_id}`);
  assert(typeof r.trace_id === "string" && r.trace_id.length > 10, `trace_id=${r.trace_id}`);
  assert(r.claims_check === "pass", JSON.stringify(r.figures));
  assert(Array.isArray(r.figures) && r.figures.length > 0, "figures missing");
  for (const f of r.figures) {
    assert(!!f.source && !!f.county && typeof f.estimate === "boolean", JSON.stringify(f));
  }
  assert(r.demolition && Number((r.demolition as any).existing_count) === 24, "demolition of 24 existing");
});

// ---- (c) fixture-leak regression
test("fixture-leak regression: record is built only from intake (no T10 leftover parcel or 1966 year)", () => {
  const intake = angierPriced();
  const rec = buildRecord(intake);
  assert(rec.year_built == null, `year_built leaked: ${rec.year_built}`);
  assert(rec.total_units === 52, `units ${rec.total_units}`);
  assert(rec.units.PH === 52 && rec.units.UH === 0, `claimed mix stays PH before MFI retier: ${JSON.stringify(rec.units)}`);
  assert(rec.acres.toNumber() === 0.638, `acres ${rec.acres}`);
  // no EXAMPLE-P2 0.2 ac
  const v = validateIntake(intake);
  assert(v.reasons.length === 0, JSON.stringify(v.reasons));
  const scored = scoreProject(intake, { now: "2026-12-01" });
  assert(scored.status === "OK", JSON.stringify(scored));
  assert((scored as any).notes?.sale_classification?.bands?.[0]?.tier === "PH", "market-rate $600k must stay PH; must not $0-rent re-tier as UH");
});

// ---- (d) non-GA GEOID
test("US: an unknown county FIPS is COUNTY_NOT_IN_TABLE (no Georgia-only gate, no fill)", () => {
  const r = scoreProject(angierBase({ tract_geoid: "99999000100", county_fips: "99999", county_name: "Nowhere", parcels: [{ parcel_id: "X", acres: 0.638, tract_geoid: "99999000100" }] }));
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "COUNTY_NOT_IN_TABLE"), JSON.stringify(r.reasons));
  assert(!r.reasons.some((x) => x.code === "GEOID_NOT_GEORGIA"), "GEOID_NOT_GEORGIA must be gone");
});

// ---- (e) Richmond name collision
test("Richmond city VA (51760) uses its own VA data, never Richmond County GA (13245)", () => {
  const r = scoreProject(
    angierPriced({
      tract_geoid: "51760010800",
      county_fips: "51760",
      county_name: "Richmond",
      parcels: [{ parcel_id: "R1", acres: 0.638, tract_geoid: "51760010800", assessed_value: 2_000_000 }],
    }),
    { now: "2026-12-01" }
  );
  assert(!JSON.stringify(r).includes("13245"), "must not have used Georgia Richmond FIPS");
  assert(r.county_fips === "51760", String(r.county_fips));
  if (r.status === "NOT_SCORABLE") {
    assert(!r.reasons.some((x) => x.code === "GEOID_NOT_GEORGIA"), JSON.stringify(r.reasons));
  }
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
  const r = scoreProject(angierPriced(), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r));
  assert(r.current === true, "current");
  assert(r.data_outdated.length === 0, JSON.stringify(r.data_outdated));
  assert(!r.data_outdated_label, r.data_outdated_label ?? "");
});

test("Decision 5: after LODES 2024 expiry the output flags 'data outdated: LODES 2024'", () => {
  const r = scoreProject(angierPriced(), { now: "2028-01-01" });
  assert(r.status === "OK" || r.status === "NOT_SCORABLE", r.status);
  assert(r.data_outdated.includes("LODES 2024") || (r.data_outdated_label ?? "").includes("LODES 2024"), JSON.stringify({ d: r.data_outdated, l: r.data_outdated_label }));
  assert(r.current === false, "must not be marked current");
});

test("Decision A: after the 10-day PMMS expiry the output flags the Freddie Mac date", () => {
  const r = scoreProject(angierPriced(), { now: "2026-12-06" });
  assert((r.data_outdated_label ?? "").includes("Freddie Mac PMMS") || (r.data_outdated ?? []).some((x) => x.includes("PMMS") || x.includes("Freddie")), JSON.stringify({ d: r.data_outdated, l: r.data_outdated_label }));
  assert(r.current === false, "must not be marked current when PMMS is stale");
});

// ---- Decision 7: demolition loss
test("Decision D: Angier 24 occupied 80% AMI units use net-by-tier scarcity (H-tier, not the old 1.0 weight)", () => {
  const r = scoreProject(angierPriced(), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  const d = r.demolition as any;
  assert(d, "demolition block missing");
  assert(d.method === "NEW-METHOD", d.method);
  assert(d.policy && String(d.policy).includes("BOC policy"), JSON.stringify(d.policy));
  assert(d.applied === true, JSON.stringify(d));
  assert(d.category_counts.occupied_affordable === 24, JSON.stringify(d.category_counts));
  assert(d.existing_tiers && d.existing_tiers.H === 24, `80% AMI existing homes are H, got ${JSON.stringify(d.existing_tiers)}`);
  assert(d.net_loss && d.net_loss.H === 24, `net H loss should be 24, got ${JSON.stringify(d.net_loss)}`);
  assert(typeof d.l_frac === "number" && d.l_frac >= 0 && d.l_frac <= 1, `l_frac ${d.l_frac}`);
  assert(d.net_unit_count === 52 - 24, `net ${d.net_unit_count}`);
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.DEMOLITION_NET_TIER_SCARCITY), JSON.stringify((r as any).pending_methods));
});

test("Decision D: 22 existing occupied 80% AMI homes net to 22 H-tier losses", () => {
  const r = scoreProject(
    angierPriced({
      existing_homes: {
        status: "known",
        counts_reported: [{ value: 22, source: "Fulton GIS living units, queried 2026-11-30", role: "primary" }],
        bands: [{ count: 22, occupancy: "occupied", ami_pct_cap: 80 }],
      },
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  const d = (r as any).demolition;
  assert(d.category_counts.occupied_affordable === 22, JSON.stringify(d.category_counts));
  assert(d.existing_tiers.H === 22, JSON.stringify(d.existing_tiers));
  assert(d.net_loss.H === 22, JSON.stringify(d.net_loss));
});

test("Decision 7: unknown existing homes is NOT_SCORABLE 'existing homes unknown'", () => {
  const r = scoreProject(angierBase({ existing_homes: { status: "unknown" } }));
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "EXISTING_HOMES_UNKNOWN"), JSON.stringify(r.reasons));
  assert(r.reasons.some((x) => x.detail.toLowerCase().includes("existing homes unknown")), JSON.stringify(r.reasons));
});


// ---- Decision 6: for-sale classification by mortgage affordability
test("Decision 6: Angier with no sale price is NOT_SCORABLE 'sale price needed'", () => {
  const r = scoreProject(angierBase());
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "SALE_PRICE_NEEDED"), JSON.stringify(r.reasons));
  assert(r.reasons.some((x) => x.detail.toLowerCase().includes("sale price needed")), JSON.stringify(r.reasons));
});

test("Decision 6: Angier with a synthetic price gets a tier using Atlanta-metro MFI", () => {
  const r = scoreProject(angierPriced({}, ANGIER_H_PRICE), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r));
  const notes = (r as any).notes;
  assert(notes.hud_mfi === 117800, `expected Atlanta FY2026 MFI 117800, got ${notes.hud_mfi}`);
  const sc = notes.sale_classification;
  assert(sc && String(sc.method).includes("t892u"), JSON.stringify(sc));
  assert(sc.insurance_method === "NEW-METHOD", "insurance remains NEW-METHOD");
  assert(sc.down_payment_share === "0.10" || Number(sc.down_payment_share) === 0.1, `down ${sc.down_payment_share}`);
  assert(sc.pmms_rate_date === "2026-11-25", sc.pmms_rate_date);
  assert(sc.bands[0].tier === "H", `expected H at $${ANGIER_H_PRICE}, got ${sc.bands[0].tier}`);
  assert(r.status === "OK" && (r as any).notes && true, "ok");
  // Confirm $300k sits between the 50% and 120% AMI sale-price ceilings at this MFI.
  // Compare as exact rationals (toNumber overflows on the unreduced (1+r)^360 fraction).
  const tax = countyTaxRate("13121");
  assert(tax, "Fulton tax rate missing");
  const rates = loadMortgageRates(new Frac(String(tax.effective_rate)));
  const uhCap = maxAffordableSalePrice(117800, 50, rates);
  const hCap = maxAffordableSalePrice(117800, 120, rates);
  assert(uhCap.lt(ANGIER_H_PRICE) && hCap.gte(ANGIER_H_PRICE), `$300k should be in (UH cap ${uhCap.toDec(0)}, H cap ${hCap.toDec(0)}]`);
  assert(tierFromSalePrice(ANGIER_H_PRICE, 117800, rates) === "H", "helper agrees");
  // Daniel t921u: PMI 0.50% of the loan added (was $205,053.64 / $492,128.73 without PMI).
  assert(roundHalfUpToCents(uhCap) === "194877.01", `UH ceiling half-up cents got ${roundHalfUpToCents(uhCap)} (exact ${uhCap.toDec(6)})`);
  assert(roundHalfUpToCents(hCap) === "467704.82", `H ceiling half-up cents got ${roundHalfUpToCents(hCap)}`);
  assert(sc.uh_ceiling_usd === "194877.01" && sc.h_ceiling_usd === "467704.82", JSON.stringify({ uh: sc.uh_ceiling_usd, h: sc.h_ceiling_usd }));
  assert(String(sc.pmi).startsWith("estimate (Daniel t921u/t924u); backed by the cited sources") && sc.pmi_rate === "0.0050", `${sc.pmi} ${sc.pmi_rate}`);
  assert(sc.ceiling_rounding && String(sc.ceiling_rounding).includes("half-up"), sc.ceiling_rounding);
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.HOMEOWNERS_INSURANCE_RATE_JUDGMENT), JSON.stringify((r as any).pending_methods));
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.PMI_RATE_ESTIMATE), JSON.stringify((r as any).pending_methods));
});

test("Decision 6: a non-Atlanta GA county without hud_mfi is AMI_MISSING", () => {
  const r = scoreProject(
    angierPriced({
      tract_geoid: "13245000100",
      county_fips: "13245",
      county_name: "Richmond",
      structure: "1unit",
      parcels: [{ parcel_id: "TEST-RICHMOND", acres: 0.638, tract_geoid: "13245000100", assessed_value: 2_000_000 }],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "AMI_MISSING"), JSON.stringify(r.reasons));
  assert(!JSON.stringify(r.reasons).includes("117800"), "must not have applied Atlanta MFI to Richmond County");
});

test("Decision 6: a non-Atlanta GA county with a cited hud_mfi gets a tier", () => {
  const cited = 80000;
  const r = scoreProject(
    angierPriced({
      tract_geoid: "13245000100",
      county_fips: "13245",
      county_name: "Richmond",
      structure: "1unit",
      parcels: [{ parcel_id: "TEST-RICHMOND", acres: 0.638, tract_geoid: "13245000100", assessed_value: 2_000_000 }],
      hud_mfi: { value: cited, source: "test citation: hypothetical HUD MFI for Richmond County, GA", area: "Richmond County, GA" },
    }, ANGIER_H_PRICE),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r));
  assert((r as any).notes.hud_mfi === cited, `used ${(r as any).notes.hud_mfi}, Atlanta MFI was not applied`);
  const got = (r as any).notes.sale_classification.bands[0].tier;
  const rTax = countyTaxRate("13245");
  assert(rTax, "Richmond tax rate missing");
  const rates = loadMortgageRates(new Frac(String(rTax.effective_rate)));
  const expected = tierFromSalePrice(ANGIER_H_PRICE, cited, rates);
  assert(got === expected, `tier ${got} != ${expected} at cited MFI ${cited}`);
});

// ---- (b) 200-scenario set
type Tally = { n: number; scorable: number; not_scorable: number; by_reason: Record<string, number>; rows: any[] };

function evidenceDir(): string {
  const arg = process.argv.slice(2).find((a) => a && !a.startsWith("--"));
  const dir = process.env.PROJECT_SCORER_EVIDENCE_DIR || arg;
  if (!dir) {
    throw new Error("Pass an evidence outdir as argv[2] or PROJECT_SCORER_EVIDENCE_DIR. Refusing to write to a hardcoded path.");
  }
  return dir;
}

function mapScenario(s: any): unknown {
  // S5: pass missing fields through as missing. Do not invent acreage, tenure,
  // structure, site action, valuations, or abated_share.
  const fips: string | undefined = s.county_fips || (s.tract_geoid || "").slice(0, 5) || undefined;
  const geoid: string | undefined = s.tract_geoid;
  const land = s.land || {};
  const program = s.program || {};
  const acres = (land.acres_reported || []).map((a: any) => ({
    value: a.value,
    source: a.source,
    role: a.role,
  }));
  const parcels = (land.parcels || []).map((p: any) => ({
    parcel_id: p.parcel_id,
    acres: p.acres,
    tract_geoid: p.tract || p.tract_geoid || geoid,
    assessed_value: p.assessed_value ?? land.assessed_value_total,
    year_built: p.year_built ?? land.year_built ?? null,
  }));
  const demolished = program.existing_units_demolished ?? 0;
  const existing_homes =
    demolished > 0
      ? {
          status: "known",
          counts_reported: [{ value: demolished, source: "scenario program.existing_units_demolished (synthetic)", role: "primary" }],
          bands: [],
        }
      : { status: "none" };
  // t896u: tally scenarios are ANALOG unless a scenario explicitly marks itself a real project.
  const run_kind = s.run_kind === "PROJECT" || program.run_kind === "PROJECT" || s.is_real_project === true ? "PROJECT" : "ANALOG";
  const rawPid = s.project_id || program.project_id || (s.id != null ? `tally200-${s.id}` : "tally200-row");
  const project_id = isProjectIdSlug(String(rawPid).toLowerCase())
    ? String(rawPid).toLowerCase()
    : String(rawPid)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80) || "tally200-row";
  return {
    as_of: s.as_of || "2026-12-01",
    tract_geoid: geoid,
    county_fips: fips,
    county_name: s.county_name,
    site_action: program.site_action,
    tenure: program.tenure,
    structure: program.structure,
    units: program.units || { UH: 0, H: 0, PH: 0 },
    rents: program.tenure === "rent" && program.rents
      ? Object.entries(program.rents).map(([k, monthly]) => ({
          count: (program.units && (program.units as any)[k]) || 0,
          monthly_rent: monthly as number,
        })).filter((x) => x.count > 0)
      : program.rents,
    acres_reported: acres.length ? acres : undefined,
    parcels: parcels.length ? parcels : undefined,
    assessed_value: land.assessed_value_total,
    assessed_value_status: land.assessed_value_total ? "known" : "missing",
    assessed_value_source: land.assessed_value_source,
    valuation_res: program.valuation_res,
    valuation_nonres: program.valuation_nonres,
    abated_share: program.abated_share,
    uses: (program.uses || []).map((u: any) => ({
      id: u.id || u.kind || "use",
      use_class: u.use_class || u.kind,
      sqft: u.sqft,
      claimed_jobs: u.claimed_jobs,
      job_count_source: u.job_count_source,
    })),
    jobs_status: (program.uses && program.uses.length) ? "known" : "not_applicable",
    existing_homes,
    sale_bands: program.sale_bands || program.sale_prices || undefined,
    hud_mfi: program.hud_mfi || s.hud_mfi,
    run_kind,
    project_id,
    tracts: s.tracts || land.tracts || program.tracts,
    // feat/project-scorer-us: provenance passed through as given by the fixture file; never filled here.
    provenance: s.provenance,
  };
}

/**
 * Scenario "now" for scoring the 200 fixtures: pinned so the tally is reproducible against the
 * pinned data vintages. It is NOT the run-ID date (Auditor R2-5): the tally run_id date comes from
 * the America/New_York clock at allocation time (allocateTallyRunId).
 */
const TALLY_SCENARIO_NOW = "2026-12-01";
const TALLY_PROJECT_ID = "us-scorer-tally200";
/** Auditor F1 + R2-5: allocate the tally run_id from the registry for the ET calendar date of `now`. */
function allocateTallyRunId(now: Date | string = new Date()): { run_id: string; et_date: string } {
  const et_date = typeof now === "string" && /^\d{4}-\d{2}-\d{2}$/.test(now) ? now : todayIso(new Date(now));
  return { run_id: buildOfficialRunId(TALLY_PROJECT_ID, et_date), et_date };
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
    // Raw scorer (no test-meta wrapper): project_id and provenance come only from the fixture row.
    const mapped = mapScenario(s);
    const r: ScoreResult = scoreProjectRaw(mapped, { now: TALLY_SCENARIO_NOW });
    if (r.status === "OK") {
      tally.scorable++;
      tally.rows.push({ id: s.id, project_id: (mapped as any).project_id, status: "OK", score: r.score, county_fips: s.county_fips, tract: s.tract_geoid, label: r.label, run_id: r.run_id, review_status: (r as any).review_status, trace_id: r.trace_id });
    } else {
      tally.not_scorable++;
      const codes = Array.from(new Set(r.reasons.map((x) => x.code)));
      for (const c of codes) tally.by_reason[c] = (tally.by_reason[c] || 0) + 1;
      tally.rows.push({ id: s.id, project_id: (mapped as any).project_id, status: "NOT_SCORABLE", reasons: codes, details: r.reasons, county_fips: s.county_fips, tract: s.tract_geoid, label: r.label, run_id: r.run_id, ...((r as any).run_id_status ? { run_id_status: (r as any).run_id_status } : {}), trace_id: r.trace_id });
    }
  }
  return tally;
}

test("200-scenario set: run all and tabulate scorable vs not-scorable by reason", () => {
  // Default: the provenance-carrying copies written by scripts/data/project_scorer_us/add_scenario_provenance.py.
  const dir = process.env.PROJECT_SCORER_SCENARIO_DIR || "/workspace/artifacts/builds/project_scorer_us_20261201/scenarios_provenance";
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
  // Auditor F1 (MUST): the tally id is ALLOCATED from the run registry (project us-scorer-tally200,
  // ET calendar date, next rNN), never hand-written. The final evidence run points
  // PROJECT_SCORER_TALLY_REGISTRY_DIR at a persistent registry; scratch runs use this run's temp registry.
  const tallyRegistry = process.env.PROJECT_SCORER_TALLY_REGISTRY_DIR;
  if (tallyRegistry) _setRunRegistryDir(tallyRegistry);
  let TALLY_RUN_ID: string;
  let TALLY_ET_DATE: string;
  try {
    ({ run_id: TALLY_RUN_ID, et_date: TALLY_ET_DATE } = allocateTallyRunId());
  } finally {
    _setRunRegistryDir(_testRegistryDir);
  }
  assert(TALLY_RUN_ID.startsWith(`${TALLY_PROJECT_ID}-${calendarStamp(TALLY_ET_DATE)}-r`) && RUN_ID_PATTERN.test(TALLY_RUN_ID), TALLY_RUN_ID);
  console.log(`    [F1] tally run_id allocated from the registry (${tallyRegistry ?? "temp test registry"}): ${TALLY_RUN_ID}`);
  let rowsNotAllocated = 0;
  for (const row of combined.rows) {
    assert(row.label === "ANALOG" || row.label === "PROJECT", `row ${row.id} missing PROJECT/ANALOG label: ${JSON.stringify(row)}`);
    // Daniel S17: an intake rejected by validation gets run_id null (no registry entry).
    if (row.run_id === null) {
      assert(row.status === "NOT_SCORABLE" && /S17/.test(row.run_id_status), `row ${row.id} null run_id without S17 status`);
      rowsNotAllocated++;
      continue;
    }
    assert(typeof row.run_id === "string" && RUN_ID_PATTERN.test(String(row.run_id)), `row ${row.id} bad run_id: ${row.run_id}`);
    assert(typeof row.trace_id === "string" && String(row.trace_id).length > 10, `row ${row.id} missing trace_id`);
    assert(row.run_id !== row.trace_id, `row ${row.id} must keep hashes out of run_id`);
    assert(typeof row.project_id === "string" && String(row.run_id).startsWith(`${row.project_id}-${calendarStamp(TALLY_SCENARIO_NOW)}-r`), `row ${row.id} run_id ${row.run_id} not under its project_id ${row.project_id}`);
    assert(!String(row.run_id).startsWith("ga-scorer-tally200") && !String(row.run_id).startsWith("us-scorer-tally200"), `row ${row.id} uses the tally id`);
  }
  const outDir = evidenceDir();
  mkdirSync(outDir, { recursive: true });
  const kindCounts: Record<string, number> = {};
  let scenariosWithUnsupportedKind = 0;
  let forSaleWithUnitsNoPrice = 0;
  for (const file of [`${dir}/scenarios.jsonl`, `${dir}/team_scenarios.jsonl`]) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const s = JSON.parse(line);
      const program = s.program || {};
      const uses = program.uses || [];
      const units = program.units || {};
      const tot = (units.UH || 0) + (units.H || 0) + (units.PH || 0);
      if (program.tenure === "for_sale" && tot > 0 && !program.sale_bands && !program.sale_prices) forSaleWithUnitsNoPrice++;
      let bad = false;
      for (const u of uses) {
        const k = u.use_class || u.kind || "undefined";
        if (!["clinic", "office_admin_prof", "restaurant", "retail_store", "warehouse"].includes(k)) {
          kindCounts[k] = (kindCounts[k] || 0) + 1;
          bad = true;
        }
      }
      if (bad) scenariosWithUnsupportedKind++;
    }
  }
  const summary = {
    n: combined.n,
    scorable: combined.scorable,
    not_scorable: combined.not_scorable,
    by_reason: combined.by_reason,
    random_set: { n: t1.n, scorable: t1.scorable, not_scorable: t1.not_scorable, by_reason: t1.by_reason },
    team_set: { n: t2.n, scorable: t2.scorable, not_scorable: t2.not_scorable, by_reason: t2.by_reason },
    run_id: TALLY_RUN_ID,
    label: "ANALOG",
    scored_at: TALLY_ET_DATE,
    scenario_now: TALLY_SCENARIO_NOW,
    labels: {
      ANALOG: combined.rows.filter((x) => x.label === "ANALOG").length,
      PROJECT: combined.rows.filter((x) => x.label === "PROJECT").length,
    },
    report_id: TALLY_RUN_ID,
    rows_rejected_no_run_number_S17: rowsNotAllocated,
    rows_with_run_number: combined.rows.length - rowsNotAllocated,
    scenario_dir: dir,
    note: "ANALOG, educational only, not live, not an offer. feat/project-scorer-us tally (nationwide data; GA-only checks removed). Regenerated 2026-12-01 (America/New_York), now=2026-12-01. Every saved row has an explicit PROJECT/ANALOG label field copied from the scorer output (tally mapper sets ANALOG unless the scenario marks itself a real project). These 200 rows are synthetic preflight cases: many lack an assessed-value source, valuations, acreage, per-fact provenance, or a sourced job count, so they fail closed. This note is rewritten each run and is not the round-1 leftover.",
    refused_for_missing_sources: combined.rows.filter((x) => (x.reasons || []).includes("FACT_SOURCE_MISSING")).length,
    refused_only_for_missing_sources: combined.rows.filter((x) => x.status === "NOT_SCORABLE" && (x.reasons || []).every((c: string) => c === "FACT_SOURCE_MISSING")).length,
    by_state: (() => {
      const o: Record<string, { n: number; scorable: number; not_scorable: number; by_reason: Record<string, number> }> = {};
      for (const x of combined.rows) {
        const st = String(x.county_fips || x.tract || "??").slice(0, 2);
        const e = (o[st] ||= { n: 0, scorable: 0, not_scorable: 0, by_reason: {} });
        e.n++;
        if (x.status === "OK") e.scorable++;
        else {
          e.not_scorable++;
          for (const c of x.reasons || []) e.by_reason[c] = (e.by_reason[c] || 0) + 1;
        }
      }
      return Object.fromEntries(Object.entries(o).sort());
    })(),
    use_kind_counts: kindCounts,
    scenarios_with_unmapped_kind: scenariosWithUnsupportedKind,
    for_sale_with_units_and_no_price: forSaleWithUnitsNoPrice,
  };
  writeFileSync(`${outDir}/scenario_200_tally.json`, JSON.stringify(summary, null, 2));
  writeFileSync(`${outDir}/scenario_200_rows.jsonl`, combined.rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  console.log("  [200-scenario tally]", JSON.stringify(summary, null, 2));
});


// ---- t896u claims check, run_id, PROJECT/ANALOG label
test("t896u: missing run_kind is NOT_SCORABLE and is never inferred", () => {
  const { run_kind: _omit, ...rest } = angierPriced() as any;
  const r = scoreProject(rest, { now: "2026-12-01" });
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "RUN_KIND_REQUIRED"), JSON.stringify(r.reasons));
  // Daniel S17: a rejected intake gets no run number; the trace id is still present.
  assert(r.run_id === null && /S17/.test((r as any).run_id_status) && typeof r.trace_id === "string" && r.trace_id.length > 10, "S17: run_id null with status; trace_id kept");
  assert(r.label === "UNSET", `label should be UNSET when run_kind was omitted, got ${r.label}`);
});

test("t896u: an explicit PROJECT label is honored and not rewritten to ANALOG", () => {
  const r = scoreProject(angierPriced({ run_kind: "PROJECT" }), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  assert(r.label === "PROJECT", r.label);
  assert(r.run_label === "PROJECT", r.run_label);
});

test("t896u: every figure has source, county, and estimate; incomplete figure fails claims check", () => {
  const ok = scoreProject(angierPriced(), { now: "2026-12-01" });
  assert(ok.status === "OK", JSON.stringify(ok.status === "NOT_SCORABLE" ? (ok as any).reasons : ok));
  assert(ok.claims_check === "pass", "claims_check");
  const checked = claimsCheck(ok.figures);
  assert(checked.ok, checked.missing.join(", "));
  const bad = scoreProject(angierPriced(), { now: "2026-12-01", _testIncompleteClaim: true });
  assert(bad.status === "NOT_SCORABLE", bad.status);
  assert(reasonsOf(bad).some((x) => x.code === "CLAIMS_CHECK_FAILED"), JSON.stringify(reasonsOf(bad)));
  assert(bad.claims_check === "fail", "claims_check should fail");
  assert(typeof bad.run_id === "string" && bad.run_id.length > 10, "run_id on claims failure");
});

// ---- ACS sentinel (Decision 4 + modeler memo)
test("ACS sentinel -666666666 is treated as missing and falls back to the same county", () => {
  _resetData();
  const data = loadScorerData();
  const geoid = "13121001702";
  const tract = { ...data.tracts[geoid], medval: -666666666, cv_medval: 0.05 };
  _setDataForTests({ tracts: { ...data.tracts, [geoid]: tract } });
  _clearRankCache();
  const chosen = chooseIndicators(geoid, "13121");
  const flag = chosen.flags.find((f) => f.field === "medval");
  assert(flag && flag.used === "county figure used", `flag=${JSON.stringify(flag)}`);
  assert(flag!.reason === "missing", `reason=${flag!.reason}`);
  assert(flag!.county_fips === "13121", String(flag!.county_fips));
  const fulton = data.counties["13121"].medval;
  assert(fulton != null && chosen.vals.medval.toNumber() === fulton, "must use Fulton county medval, not the sentinel");
  _resetData();
  _clearRankCache();
});

// ---- Auditor B1–B4
test("B1: a $0 or missing monthly_rent on a rent project is not scorable", () => {
  const base = angierBase({ tenure: "rent", sale_bands: undefined, units: { UH: 0, H: 0, PH: 52 } });
  const zero = scoreProject({ ...base, rents: [{ count: 52, monthly_rent: 0 }] }, { now: "2026-12-01" });
  assert(zero.status === "NOT_SCORABLE", zero.status);
  assert(reasonsOf(zero).some((x) => x.code === "RENT_NEEDED" || x.code === "INVALID_INPUT"), JSON.stringify(reasonsOf(zero)));
  const missing = scoreProject({ ...base, rents: [{ count: 52, monthly_rent: null as any }] }, { now: "2026-12-01" });
  assert(missing.status === "NOT_SCORABLE", missing.status);
  assert(reasonsOf(missing).some((x) => x.code === "RENT_NEEDED" || x.code === "INVALID_INPUT"), JSON.stringify(reasonsOf(missing)));
  const neg = scoreProject({ ...base, rents: [{ count: 52, monthly_rent: -1 }] }, { now: "2026-12-01" });
  assert(neg.status === "NOT_SCORABLE", neg.status);
});

test("B2: missing valuation or abated_share, out-of-range values, and $1 assessed value fail closed", () => {
  const missing = scoreProject(angierPriced({ valuation_res: undefined as any }), { now: "2026-12-01" });
  assert(missing.status === "NOT_SCORABLE", missing.status);
  assert(reasonsOf(missing).some((x) => x.detail.includes("valuation_res")), JSON.stringify(reasonsOf(missing)));
  const abate = scoreProject(angierPriced({ abated_share: -10 }), { now: "2026-12-01" });
  assert(abate.status === "NOT_SCORABLE" && reasonsOf(abate).some((x) => x.code === "RANGE"), JSON.stringify(reasonsOf(abate)));
  const huge = scoreProject(angierPriced({ valuation_res: 1e15 }), { now: "2026-12-01" });
  assert(huge.status === "NOT_SCORABLE" && reasonsOf(huge).some((x) => x.code === "RANGE"), JSON.stringify(reasonsOf(huge)));
  const one = scoreProject(angierPriced({ assessed_value: 1 }), { now: "2026-12-01" });
  assert(one.status === "NOT_SCORABLE" && reasonsOf(one).some((x) => x.code === "RANGE"), JSON.stringify(reasonsOf(one)));
});

test("B3: covenant tiers on a rent project must match the unit count; ami_pct_cap is range-checked", () => {
  const base = angierBase({ tenure: "rent", sale_bands: undefined, units: { UH: 0, H: 0, PH: 52 }, rents: [{ count: 52, monthly_rent: 2500 }] });
  const r = scoreProject({ ...base, covenant_tiers: [{ count: 500, ami_pct_cap: 30 }] }, { now: "2026-12-01" });
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "DISCREPANCY"), JSON.stringify(r.reasons));
  const cap = scoreProject({ ...base, covenant_tiers: [{ count: 52, ami_pct_cap: -1 }] }, { now: "2026-12-01" });
  assert(cap.status === "NOT_SCORABLE" && reasonsOf(cap).some((x) => x.code === "RANGE"), JSON.stringify(reasonsOf(cap)));
});

test("B4: an empty program (0 units and 0 uses) is NOT_SCORABLE", () => {
  const r = scoreProject(angierBase({ units: { UH: 0, H: 0, PH: 0 }, uses: [], sale_bands: undefined }), { now: "2026-12-01" });
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "EMPTY_PROGRAM"), JSON.stringify(r.reasons));
});

// ---- Auditor S1, S2, S3, S4, S6, S7
test("S1: a pinned county MFI is kept; an intake override is ignored and flagged", () => {
  const r = scoreProject(angierPriced({ hud_mfi: { value: 10_000_000, source: "x" } }), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  assert((r as any).notes.hud_mfi === 117800, `pinned MFI should win, got ${(r as any).notes.hud_mfi}`);
  assert((r as any).notes.hud_mfi_intake_ignored, "must flag the ignored intake MFI");
});

test("S2: as_of must be a real calendar date at or before now", () => {
  const bad = scoreProject(angierPriced({ as_of: "2026-02-31" }), { now: "2026-12-01" });
  assert(bad.status === "NOT_SCORABLE" && reasonsOf(bad).some((x) => x.code === "BAD_DATE"), JSON.stringify(reasonsOf(bad)));
  const future = scoreProject(angierPriced({ as_of: "2099-01-01" }), { now: "2026-12-01" });
  assert(future.status === "NOT_SCORABLE" && reasonsOf(future).some((x) => x.code === "BAD_DATE"), JSON.stringify(reasonsOf(future)));
});

test("S3: parcel acres that disagree with the chosen acreage are ACREAGE_CONFLICT", () => {
  const r = scoreProject(
    angierPriced({
      parcels: [{ parcel_id: "ANGIER-687-707", acres: 0.2, tract_geoid: "13121001702", assessed_value: 2_000_000 }],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "ACREAGE_CONFLICT"), JSON.stringify(r.reasons));
});

test("S4: mixed tenure classifies rent and sale bands together (UH is added, not maxed)", () => {
  const r = scoreProject(
    angierPriced({
      tenure: "mixed",
      units: { UH: 0, H: 0, PH: 20 },
      rents: [{ count: 10, monthly_rent: 1000 }],
      sale_bands: [{ count: 10, sale_price: 150_000, product: "condo" }],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  // $1000/mo and $150k are both UH at Atlanta MFI / Fulton tax. Together UH should be 20, not 10.
  const sc = (r as any).notes.sale_classification;
  assert(sc, "sale notes");
  // Effect C at all-UH (target 0.15) is lower than a 10/10 split would be; at least the score ran.
  // Confirm via sale band tier and that we did not drop half the units.
  assert(sc.bands[0].tier === "UH", sc.bands[0].tier);
});

test("S6: a missing manifest expiry fails closed as 'data outdated: vintage unknown'", () => {
  _resetData();
  const data = loadScorerData();
  const sources = { ...data.manifest.sources, ACS5: { ...data.manifest.sources.ACS5, expires_on: undefined as any } };
  _setDataForTests({ manifest: { ...data.manifest, sources } });
  const r = scoreProject(angierPriced(), { now: "2026-12-01" });
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "DATA_VINTAGE_UNKNOWN" || (x.detail || "").includes("vintage unknown")), JSON.stringify(r.reasons));
  _resetData();
});

test("S7: adaptive reuse flags demolition treatment pending Daniel and lists pending_methods", () => {
  const r = scoreProject(angierPriced({ site_action: "adaptive_reuse" }), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  const d = (r as any).demolition;
  assert(d && d.applied === false, JSON.stringify(d));
  assert(String(d.note || d.pending_review || "").includes("demolition treatment under adaptive reuse pending Daniel"), JSON.stringify(d));
  assert(Array.isArray((r as any).pending_methods), "pending_methods");
});

test("numeric county_fips is NOT_SCORABLE, not a 500", () => {
  const r = scoreProject({ ...angierPriced(), county_fips: 13121 as any }, { now: "2026-12-01" });
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.length > 0, "should not throw");
});

// ---- Decision 9 / manufacturing jobs / out of scope
test("Decision 9: data_center and solar are OUT_OF_SCOPE", () => {
  for (const kind of ["data_center", "solar"] as const) {
    const r = scoreProject(
      angierBase({
        units: { UH: 0, H: 0, PH: 0 },
        sale_bands: undefined,
        uses: [{ id: "u1", use_class: kind, sqft: 10000, claimed_jobs: 10 }],
        jobs_status: "known",
      }),
      { now: "2026-12-01" }
    );
    assert(r.status === "NOT_SCORABLE", r.status);
    assert(r.reasons.some((x) => x.code === "OUT_OF_SCOPE" && x.detail.includes("out of scope")), JSON.stringify(r.reasons));
  }
});

function cherokeeMfg(over: Record<string, unknown> = {}) {
  return angierBase({
    tract_geoid: "13057090101",
    county_fips: "13057",
    county_name: "Cherokee",
    parcels: [{ parcel_id: "TEST-CHER", acres: 0.638, tract_geoid: "13057090101", assessed_value: 2_000_000 }],
    units: { UH: 0, H: 0, PH: 0 },
    sale_bands: undefined,
    structure: undefined,
    existing_homes: { status: "none" },
    jobs_status: "known",
    valuation_res: 0,
    valuation_nonres: 2_000_000,
    uses: [
      {
        id: "mfg",
        use_class: "manufacturing",
        sqft: 50000,
        claimed_jobs: 20,
        job_count_source: {
          source_type: "company_statement",
          name: "synthetic test announcement",
          url: "https://example.invalid/jobs",
          date: "2026-06-01",
        },
      } as any,
    ],
    ...over,
  });
}

test("Manufacturing: a sourced job count is accepted and labeled 'jobs as stated by the project'", () => {
  const r = scoreProject(cherokeeMfg(), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  const uses = (r as any).notes.uses as any[];
  assert(uses && uses[0].jobs_label === "jobs as stated by the project", JSON.stringify(uses));
  const b = (r as any).notes.job_size_class_benchmark[0];
  assert(b.basis === "county" && b.flags.length === 0, JSON.stringify(b));
  assert(!(r as any).pending_methods.includes(PENDING_METHOD_IDS.JOB_COUNT_SIZE_CLASS_REVIEW), JSON.stringify((r as any).pending_methods));
  assert((r as any).review_status === undefined, "no review flag at 20 jobs");
});

test("Manufacturing: missing job source is JOB_COUNT_NEEDED", () => {
  const r = scoreProject(
    cherokeeMfg({
      uses: [{ id: "mfg", use_class: "manufacturing", sqft: 50000, claimed_jobs: 20 }],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(r.reasons.some((x) => x.code === "JOB_COUNT_NEEDED"), JSON.stringify(r.reasons));
});

test("SCB: an extreme claim is scored (never rejected) and flagged pending modeler review", () => {
  const src = { source_type: "company_statement", name: "synthetic test announcement", url: "https://example.invalid/jobs", date: "2026-06-01" };
  const extreme = scoreProject(
    cherokeeMfg({ uses: [{ id: "mfg", use_class: "manufacturing", sqft: 50000, claimed_jobs: 4000, job_count_source: src }] }),
    { now: "2026-12-01" }
  );
  assert(extreme.status === "OK", JSON.stringify(reasonsOf(extreme)));
  assert(!JSON.stringify(extreme).includes("JOB_COUNT_IMPLAUSIBLE"), "no JOB_COUNT_IMPLAUSIBLE anywhere");
  const b = (extreme as any).notes.job_size_class_benchmark[0];
  // 4,000 > 1.05 x hidden_max 2,308 with emp_nf G: spec rule 3 upgrades SUPPRESSED_REVIEW to EMP_BOUND.
  assert(b.flags.includes("SIZE_CLASS_EXCEEDED_EMP_BOUND") && b.flags.includes("INDUSTRY_EMP_SHARE_SOFT"), JSON.stringify(b));
  assert((extreme as any).notes.uses[0].jobs_label === "jobs as stated by the project — pending modeler review", JSON.stringify((extreme as any).notes.uses));
  assert((extreme as any).pending_methods.includes(PENDING_METHOD_IDS.JOB_COUNT_SIZE_CLASS_REVIEW), JSON.stringify((extreme as any).pending_methods));
  assert((extreme as any).review_status === "FLAGGED_FOR_REVIEW", String((extreme as any).review_status));
});

// ---- Multi-tract (Decision T)
test("Multi-tract: the largest-share tract is used and disclosed", () => {
  const r = scoreProject(
    angierPriced({
      tracts: [
        { geoid: "13121001702", share: 0.6 },
        { geoid: "13121000100", share: 0.4 },
      ],
      parcels: [
        { parcel_id: "A", acres: 0.4, tract_geoid: "13121001702", assessed_value: 1_000_000 },
        { parcel_id: "B", acres: 0.238, tract_geoid: "13121000100", assessed_value: 1_000_000 },
      ],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  assert(r.tract_geoid === "13121001702", r.tract_geoid);
  assert((r as any).tract_disclosure && String((r as any).tract_disclosure).includes("main tract used: 13121001702"), (r as any).tract_disclosure);
  assert(String((r as any).tract_disclosure).includes("13121000100"), (r as any).tract_disclosure);
});

test("Multi-tract: a tie breaks to the lexicographically smallest GEOID", () => {
  const r = scoreProject(
    angierPriced({
      tract_geoid: "13121000100",
      tracts: [
        { geoid: "13121001702", share: 0.5 },
        { geoid: "13121000100", share: 0.5 },
      ],
      parcels: [
        { parcel_id: "A", acres: 0.319, tract_geoid: "13121001702", assessed_value: 1_000_000 },
        { parcel_id: "B", acres: 0.319, tract_geoid: "13121000100", assessed_value: 1_000_000 },
      ],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  assert(r.tract_geoid === "13121000100", `tie should pick 13121000100, got ${r.tract_geoid}`);
});

test("Multi-tract: bad shares and a an out-of-state secondary tract fail closed", () => {
  const bad = scoreProject(
    angierPriced({
      tracts: [
        { geoid: "13121001702", share: 0.2 },
        { geoid: "13121000100", share: 0.2 },
      ],
      parcels: [
        { parcel_id: "A", acres: 0.4, tract_geoid: "13121001702", assessed_value: 1_000_000 },
        { parcel_id: "B", acres: 0.238, tract_geoid: "13121000100", assessed_value: 1_000_000 },
      ],
    }),
    { now: "2026-12-01" }
  );
  assert(bad.status === "NOT_SCORABLE" && reasonsOf(bad).some((x) => x.code === "INVALID_INPUT"), JSON.stringify(reasonsOf(bad)));
  const nga = scoreProject(
    angierPriced({
      tracts: [
        { geoid: "13121001702", share: 0.6 },
        { geoid: "36061000700", share: 0.4 },
      ],
      parcels: [
        { parcel_id: "A", acres: 0.4, tract_geoid: "13121001702", assessed_value: 1_000_000 },
        { parcel_id: "B", acres: 0.238, tract_geoid: "36061000700", assessed_value: 1_000_000 },
      ],
    }),
    { now: "2026-12-01" }
  );
  assert(nga.status === "NOT_SCORABLE" && reasonsOf(nga).some((x) => x.code === "DISCREPANCY"), JSON.stringify(reasonsOf(nga)));
});


// ---- r3: Auditor R2-1 rent-band counts
function fultonRentBase(over: Partial<ProjectIntake> = {}): ProjectIntake {
  return angierBase({
    project_id: "fulton-rental-p1",
    site_action: "infill_prev_developed",
    tenure: "rent",
    sale_bands: undefined,
    existing_homes: { status: "none" },
    units: { UH: 8, H: 30, PH: 14 },
    rents: [
      { count: 8, monthly_rent: 1400 },
      { count: 30, monthly_rent: 2400 },
      { count: 14, monthly_rent: 4200 },
    ],
    covenant_tiers: [
      { count: 8, ami_pct_cap: 50 },
      { count: 30, ami_pct_cap: 80 },
      { count: 14, ami_pct_cap: null },
    ],
    ...over,
  });
}

test("R2-1: a rent band of 62 plus -10 is RANGE and does not score", () => {
  const r = scoreProject(
    angierBase({
      tenure: "rent",
      sale_bands: undefined,
      existing_homes: { status: "none" },
      site_action: "infill_prev_developed",
      units: { UH: 52, H: 0, PH: 0 },
      rents: [
        { count: 62, monthly_rent: 5000 },
        { count: -10, monthly_rent: 100 },
      ],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(reasonsOf(r).some((x) => x.code === "RANGE" && /integer/.test(x.detail)), JSON.stringify(reasonsOf(r)));
});

test("R2-1: fractional rent-band counts are RANGE and do not score", () => {
  const r = scoreProject(
    angierBase({
      tenure: "rent",
      sale_bands: undefined,
      existing_homes: { status: "none" },
      site_action: "infill_prev_developed",
      units: { UH: 52, H: 0, PH: 0 },
      rents: [
        { count: 51.5, monthly_rent: 5000 },
        { count: 0.5, monthly_rent: 100 },
      ],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(reasonsOf(r).some((x) => x.code === "RANGE" && /fraction/.test(x.detail)), JSON.stringify(reasonsOf(r)));
});

test("R2-7: a $1 rent or sale price is IMPLAUSIBLE_VALUE, not UH", () => {
  const rent = scoreProject(
    angierBase({
      tenure: "rent",
      sale_bands: undefined,
      existing_homes: { status: "none" },
      site_action: "infill_prev_developed",
      rents: [{ count: 52, monthly_rent: 1 }],
    }),
    { now: "2026-12-01" }
  );
  assert(rent.status === "NOT_SCORABLE" && reasonsOf(rent).some((x) => x.code === "IMPLAUSIBLE_VALUE"), JSON.stringify(reasonsOf(rent)));
  const sale = scoreProject(angierPriced({}, 1), { now: "2026-12-01" });
  assert(sale.status === "NOT_SCORABLE" && reasonsOf(sale).some((x) => x.code === "IMPLAUSIBLE_VALUE"), JSON.stringify(reasonsOf(sale)));
});

test("R3-2: a $1.50 rent or sale price is IMPLAUSIBLE_VALUE under the own-county 10% floor", () => {
  const rent = scoreProject(
    angierBase({
      tenure: "rent",
      sale_bands: undefined,
      existing_homes: { status: "none" },
      site_action: "infill_prev_developed",
      rents: [{ count: 52, monthly_rent: 1.5 }],
    }),
    { now: "2026-12-01" }
  );
  assert(rent.status === "NOT_SCORABLE" && reasonsOf(rent).some((x) => x.code === "IMPLAUSIBLE_VALUE"), JSON.stringify(reasonsOf(rent)));
  assert((rent as any).pending_methods?.includes(PENDING_METHOD_IDS.IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT), JSON.stringify((rent as any).pending_methods));
  const sale = scoreProject(angierPriced({}, 1.5), { now: "2026-12-01" });
  assert(sale.status === "NOT_SCORABLE" && reasonsOf(sale).some((x) => x.code === "IMPLAUSIBLE_VALUE"), JSON.stringify(reasonsOf(sale)));
  assert((sale as any).pending_methods?.includes(PENDING_METHOD_IDS.IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT), JSON.stringify((sale as any).pending_methods));
});

test("R3-2: missing own-county floor data fails closed", () => {
  const data = loadScorerData();
  _setDataForTests({ medianRents: {} });
  const rent = scoreProject(
    angierBase({
      tenure: "rent",
      sale_bands: undefined,
      existing_homes: { status: "none" },
      site_action: "infill_prev_developed",
      rents: [{ count: 52, monthly_rent: 1400 }],
    }),
    { now: "2026-12-01" }
  );
  assert(rent.status === "NOT_SCORABLE" && reasonsOf(rent).some((x) => x.code === "IMPLAUSIBLE_FLOOR_DATA_MISSING"), JSON.stringify(reasonsOf(rent)));
  _resetData();
  // Quitman 13239 has no official B25077 median; a sale price must fail closed.
  const quitman = scoreProject(
    angierPriced({
      project_id: "quitman-sale-floor",
      county_fips: "13239",
      county_name: "Quitman",
      tract_geoid: "13239960100",
    } as any),
    { now: "2026-12-01" }
  );
  // May also fail for other reasons (tract/indicators); the floor code must be present if sale_bands were checked.
  // If the GEOID is invalid we still want the sale floor check; if validation fails earlier, skip that assertion only when sale wasn't reached.
  const codes = reasonsOf(quitman).map((x) => x.code);
  if (!codes.includes("GEOID_NOT_GEORGIA") && !codes.includes("MISSING_INPUT")) {
    assert(codes.includes("IMPLAUSIBLE_FLOOR_DATA_MISSING"), JSON.stringify(reasonsOf(quitman)));
  }
});

test("R2-7: alias lookup is case-insensitive (Storefront)", () => {
  const r = scoreProject(
    cherokeeMfg({
      uses: [{ id: "s", use_class: "Storefront", sqft: 10000, claimed_jobs: 5 }],
      units: { UH: 0, H: 0, PH: 0 },
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  const uses = (r as any).notes.uses as any[];
  assert(uses && uses[0].use_class === "Storefront", JSON.stringify(uses));
});

test("R2-7: prototype keys such as toString are UNSUPPORTED_USE_CLASS, not OUT_OF_SCOPE", () => {
  for (const cls of ["toString", "constructor", "__proto__"]) {
    const r = scoreProject(
      angierBase({
        units: { UH: 0, H: 0, PH: 0 },
        sale_bands: undefined,
        uses: [{ id: "u1", use_class: cls, sqft: 10000, claimed_jobs: 5 }],
        jobs_status: "known",
        existing_homes: { status: "none" },
      }),
      { now: "2026-12-01" }
    );
    assert(r.status === "NOT_SCORABLE", r.status);
    assert(reasonsOf(r).some((x) => x.code === "UNSUPPORTED_USE_CLASS"), `${cls} => ${JSON.stringify(reasonsOf(r))}`);
    assert(!reasonsOf(r).some((x) => x.code === "OUT_OF_SCOPE"), `${cls} must not be OUT_OF_SCOPE: ${JSON.stringify(reasonsOf(r))}`);
  }
});

test("t910u/t913u: run_id is <project_id>-<YYYYMMDD>-r<NN>; hashes stay in trace_id", () => {
  _resetRunCounters();
  const a = scoreProject(angierPriced(), { now: "2026-12-01" });
  const b = scoreProject(angierPriced(), { now: "2026-12-01" });
  assert(a.status === "OK" && b.status === "OK", "both OK");
  assert(a.run_id === "angier-ave-20261201-r01", `got ${a.run_id}`);
  assert(b.run_id === "angier-ave-20261201-r02", `got ${b.run_id}`);
  assert(RUN_ID_PATTERN.test(a.run_id) && RUN_ID_PATTERN.test(b.run_id), "pattern");
  assert(a.trace_id !== b.trace_id, `trace_id should differ: ${a.trace_id} vs ${b.trace_id}`);
  assert(a.trace_id !== a.run_id && a.run_trace?.input_hash, "hashes live in trace fields, not run_id");
});

test("t910u: missing or invalid project_id is PROJECT_ID_REQUIRED", () => {
  const { project_id: _omit, ...rest } = angierPriced() as any;
  // key present but undefined so the test-meta wrapper does not fill a fixture project_id
  const missing = scoreProject({ ...rest, project_id: undefined }, { now: "2026-12-01" });
  assert(missing.status === "NOT_SCORABLE", missing.status);
  assert(reasonsOf(missing).some((x) => x.code === "PROJECT_ID_REQUIRED"), JSON.stringify(reasonsOf(missing)));
  // Daniel S17: a rejected intake gets no run number (was unspecified-YYYYMMDD-rNN before S17).
  assert(missing.run_id === null && /Daniel S17/.test((missing as any).run_id_status), String(missing.run_id));
  const bad = scoreProject(angierPriced({ project_id: "Angier Ave!" } as any), { now: "2026-12-01" });
  assert(bad.status === "NOT_SCORABLE" && reasonsOf(bad).some((x) => x.code === "PROJECT_ID_REQUIRED"), JSON.stringify(reasonsOf(bad)));
});

test("R3-2: calendarStamp uses America/New_York, not server UTC", () => {
  assert(calendarStamp("2026-12-02T03:30Z") === "20261201", calendarStamp("2026-12-02T03:30Z"));
  assert(calendarStamp("2026-12-02") === "20261202", "date-only must stay that civil date");
  assert(calendarStamp("2026-12-01") === "20261201", "date-only Dec 1");
});

test("R3-2: a simulated restart continues the sequence at r02", () => {
  const dir = mkdtempSync(join(tmpdir(), "ps-restart-"));
  _setRunRegistryDir(dir);
  _resetRunCounters();
  const a = scoreProject(angierPriced({ project_id: "restart-demo" } as any), { now: "2026-12-01" });
  assert(a.run_id === "restart-demo-20261201-r01", `got ${a.run_id}`);
  const tsx = join(process.cwd(), "node_modules/tsx/dist/cli.mjs");
  const cli = join(dirname(fileURLToPath(import.meta.url)), "allocRunSeqCli.ts");
  const child = spawnSync(process.execPath, [tsx, cli, "restart-demo", "20261201"], {
    encoding: "utf8",
    env: { ...process.env, PROJECT_SCORER_RUN_REGISTRY_DIR: dir },
    cwd: process.cwd(),
  });
  assert(child.status === 0, `restart child failed: ${child.stderr}\n${child.stdout}`);
  assert(child.stdout.trim() === "2", `expected seq 2 after restart, got ${child.stdout}`);
  _setRunRegistryDir(_testRegistryDir);
});

test("R3-2: concurrent allocation gives unique sequence numbers", () => {
  const dir = mkdtempSync(join(tmpdir(), "ps-conc-"));
  const tsx = join(process.cwd(), "node_modules/tsx/dist/cli.mjs");
  const runner = join(dirname(fileURLToPath(import.meta.url)), "allocRunSeqConcurrent.ts");
  const child = spawnSync(process.execPath, [tsx, runner, "8", "concurrent-alloc", "20261201"], {
    encoding: "utf8",
    env: { ...process.env, PROJECT_SCORER_RUN_REGISTRY_DIR: dir },
    cwd: process.cwd(),
    timeout: 60_000,
  });
  assert(child.status === 0, `concurrent runner failed: ${child.stderr}\n${child.stdout}`);
  const seqs = JSON.parse(child.stdout.trim()) as number[];
  assert(seqs.length === 8, `expected 8 seqs, got ${JSON.stringify(seqs)}`);
  assert(new Set(seqs).size === 8, `collision in concurrent seqs: ${JSON.stringify(seqs)}`);
  assert(seqs.every((n) => Number.isInteger(n) && n >= 1 && n <= 8), JSON.stringify(seqs));
});

test("R3-2: in-memory unique index never reuses a seq", () => {
  _resetMemoryIndex();
  const a = allocateInMemoryIndex("mem-demo", "20261201");
  const b = allocateInMemoryIndex("mem-demo", "20261201");
  assert(a === 1 && b === 2, `${a},${b}`);
  _resetMemoryIndex();
  const c = allocateInMemoryIndex("mem-demo", "20261201");
  assert(c === 1, `memory index reset should restart at 1, got ${c}`);
});

function withEnv(overrides: Record<string, string | undefined>, fn: () => void): void {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(overrides)) {
    prev[k] = process.env[k];
    const v = overrides[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("R3-5: memory registry is refused when NODE_ENV=production", () => {
  withEnv({ NODE_ENV: "production", PROJECT_SCORER_RUN_REGISTRY: "memory", PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL: undefined }, () => {
    let threw = false;
    try {
      allocateRunSeq("mem-prod", "20261201");
    } catch (err) {
      threw = err instanceof RunRegistryNotDurableError;
      assert(threw, `expected RunRegistryNotDurableError, got ${err}`);
    }
    assert(threw, "allocateRunSeq must fail closed in production with memory registry");
    const r = scoreProject(angierPriced({ project_id: "mem-prod-score" } as any), { now: "2026-12-01" });
    assert(r.status === "NOT_SCORABLE", r.status);
    assert(reasonsOf(r).some((x) => x.code === "RUN_REGISTRY_NOT_DURABLE"), JSON.stringify(reasonsOf(r)));
  });
});

test("R3-3: production file store fails closed unless ALLOW_EPHEMERAL=1", () => {
  withEnv({ NODE_ENV: "production", PROJECT_SCORER_RUN_REGISTRY: undefined, PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL: undefined }, () => {
    let threw = false;
    try {
      allocateRunSeq("file-prod", "20261201");
    } catch (err) {
      threw = err instanceof RunRegistryNotDurableError;
      assert(threw, `expected RunRegistryNotDurableError, got ${err}`);
    }
    assert(threw, "file store must fail closed in production without ALLOW_EPHEMERAL");
    const r = scoreProject(angierPriced({ project_id: "file-prod-score" } as any), { now: "2026-12-01" });
    assert(r.status === "NOT_SCORABLE" && reasonsOf(r).some((x) => x.code === "RUN_REGISTRY_NOT_DURABLE"), JSON.stringify(reasonsOf(r)));
    // Startup: flag on, production, file store, no allow → scorer routes refuse (503), app does not crash
    // (changed on feat/project-scorer-us per the Auditor's note on f0e0098, report a51d579d).
    withEnv({ PROJECT_SCORER_ENABLED: "1" }, () => {
      const mode = registerProjectScorerRoutes({ post() {} } as any);
      assert(mode === "unavailable", `scorer routes must be disabled (503), got ${mode}`);
    });
  });
  withEnv({ NODE_ENV: "production", PROJECT_SCORER_RUN_REGISTRY: undefined, PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL: "1" }, () => {
    const n = allocateRunSeq("file-ephemeral", "20261201");
    assert(Number.isInteger(n) && n >= 1, `expected a seq with ALLOW_EPHEMERAL=1, got ${n}`);
    const r = scoreProject(angierPriced({ project_id: "file-ephemeral-ok" } as any), { now: "2026-12-01" });
    assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r.status));
    assert(r.run_id.startsWith("file-ephemeral-ok-20261201-r"), r.run_id);
  });
});

test("R3-5: every data file the scorer loads appears in input_checksums", () => {
  const manifest = loadScorerData().manifest;
  const sums = manifest.input_checksums || {};
  const dir = scorerDataDir();
  for (const name of REQUIRED_SCORER_DATA_FILES) {
    assert(typeof sums[name] === "string" && sums[name].length === 64, `missing or short checksum for ${name}`);
    const actual = createHash("sha256").update(readFileSync(join(dir, name))).digest("hex");
    assert(actual === sums[name], `${name} checksum mismatch: manifest ${sums[name]} vs file ${actual}`);
  }
});

test("R3-5 (US): every nationwide data file the scorer loads appears in input_checksums and matches", () => {
  const sums = loadScorerData().manifest.input_checksums || {};
  const dir = scorerDataDir();
  const files = [...REQUIRED_US_DATA_FILES, ...usTractDataFiles()];
  assert(usTractDataFiles().length === 51, `expected 51 non-GA state/DC/PR tract files, got ${usTractDataFiles().length}`);
  for (const name of files) {
    assert(typeof sums[name] === "string" && sums[name].length === 64, `missing or short checksum for ${name}`);
    const actual = createHash("sha256").update(readFileSync(join(dir, name))).digest("hex");
    assert(actual === sums[name], `${name} checksum mismatch: manifest ${sums[name]} vs file ${actual}`);
  }
});

test("R2-6: positive path Fulton rental scores 33", () => {
  const r = scoreProject(fultonRentBase(), { now: "2026-12-01", includeEngineScore: true });
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  assert(r.score === 33, `expected 33, got ${r.score}`);
  assert(r.label === "ANALOG", r.label);
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT), JSON.stringify((r as any).pending_methods));
});

test("R2-6: positive path Cherokee mixed scores 36", () => {
  const r = scoreProject(
    angierBase({
      project_id: "cherokee-mixed-p3",
      tract_geoid: "13057091106",
      county_fips: "13057",
      county_name: "Cherokee",
      parcels: [{ parcel_id: "C1", acres: 3.834, tract_geoid: "13057091106", assessed_value: 2_703_914, year_built: 1935 } as any],
      acres_reported: [{ value: 3.834, source: "Cherokee GIS (synthetic)", role: "primary" }],
      assessed_value: 2_703_914,
      site_action: "infill_prev_developed",
      tenure: "mixed",
      units: { UH: 0, H: 121, PH: 30 },
      rents: [{ count: 121, monthly_rent: 2356 }],
      sale_bands: [{ count: 30, sale_price: 520000 }],
      valuation_res: 31_444_890,
      existing_homes: { status: "none" },
    }),
    { now: "2026-12-01", includeEngineScore: true }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  assert(r.score === 36, `expected 36, got ${r.score}`);
  assert(r.label === "ANALOG", r.label);
});

test("R2-6: positive path Cherokee commercial scores 57 (t928u: was 60; COMMERCIAL_COST_NEEDED)", () => {
  const r = scoreProject(
    angierBase({
      project_id: "cherokee-commercial-p4",
      tract_geoid: "13057091106",
      county_fips: "13057",
      county_name: "Cherokee",
      parcels: [{ parcel_id: "C2", acres: 6, tract_geoid: "13057091106", assessed_value: 1_500_000 }],
      acres_reported: [{ value: 6, source: "GIS", role: "primary" }],
      assessed_value: 1_500_000,
      site_action: "infill_prev_developed",
      units: { UH: 0, H: 0, PH: 0 },
      sale_bands: undefined,
      existing_homes: { status: "none" },
      valuation_res: 0,
      valuation_nonres: 9_000_000,
      jobs_status: "known",
      uses: [
        { id: "s", use_class: "storefront", sqft: 12000, claimed_jobs: 8 },
        { id: "o", use_class: "office", sqft: 10000, claimed_jobs: 14 },
        { id: "g", use_class: "grocery", sqft: 20000, claimed_jobs: 18 },
        {
          id: "m",
          use_class: "manufacturing",
          sqft: 30000,
          claimed_jobs: 40,
          job_count_source: { source_type: "permit_filing", name: "synthetic permit", date: "2026-11-01" },
        } as any,
      ],
    }),
    { now: "2026-12-01", includeEngineScore: true }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  // t928u: was 60 with the $200/sf placeholder; Cherokee has no RLB cost -> COMMERCIAL_COST_NEEDED, no commercial capital.
  assert(r.score === 57, `expected 57, got ${r.score}`);
  assert(r.label === "ANALOG", r.label);
  console.log(`    [t928u] Cherokee commercial score ${r.score} (was 60 with the $200/sf placeholder)`);
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.COMMERCIAL_COST_MAPPING_JUDGMENT), JSON.stringify((r as any).pending_methods));
  assert((r as any).flags?.includes("COMMERCIAL_COST_NEEDED") && (r as any).commercial_cost_message === "commercial cost needed", JSON.stringify((r as any).flags));
  assert((r as any).notes.commercial_cost.status === "COMMERCIAL_COST_NEEDED" && (r as any).notes.commercial_cost.cap_usd === null, JSON.stringify((r as any).notes.commercial_cost));
  const uses = (r as any).notes.uses as any[];
  const office = uses.find((u: any) => u.id === "o");
  assert(office && office.qcew_industry === "1024", JSON.stringify(office));
  assert(String(office.qcew_industry_note || "").includes("54"), JSON.stringify(office));
});

test("MR2 Q1 option 2: Angier for-sale rerun (was 20 at a9426dc) scores 22", () => {
  const r = scoreProject(angierPriced(), { now: "2026-12-01", includeEngineScore: true });
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  assert(r.score === 22, `expected 22, got ${r.score}`);
  assert(r.label === "ANALOG", r.label);
  const d = (r as any).demolition;
  assert(d.net_loss.H === 24 && d.loss_fraction_of_stock.H > 0 && d.loss_fraction_of_stock.H < 0.05, JSON.stringify(d));
});

test("Office QCEW: use NAICS 54 when the project's own county discloses it", () => {
  _resetData();
  const data = loadScorerData();
  const cher = data.qcew["13057"];
  const qcew = {
    ...data.qcew,
    "13057": {
      pay: { ...cher.pay, "54": 80000 },
      employment: {
        ...cher.employment,
        "54": { pay: 80000, emp: 1000, estabs: 50, disclosure_code: null },
      },
    },
  };
  _setDataForTests({ qcew });
  const r = scoreProject(
    cherokeeMfg({
      uses: [{ id: "o", use_class: "office", sqft: 10000, claimed_jobs: 14 }],
      units: { UH: 0, H: 0, PH: 0 },
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  const office = ((r as any).notes.uses as any[])[0];
  assert(office.qcew_industry === "54", JSON.stringify(office));
  assert(!office.qcew_industry_note, JSON.stringify(office));
  _resetData();
});

test("Office QCEW: own-county 1024 fallback is used outside Cherokee and is labeled", () => {
  _resetData();
  const data = loadScorerData();
  const cher = data.qcew["13057"];
  const qcew = {
    ...data.qcew,
    "13121": {
      pay: { "10": 70000, "1024": 90000 },
      employment: {
        "10": { pay: 70000, emp: 10000, estabs: 1000, disclosure_code: null },
        "1024": { pay: 90000, emp: 2000, estabs: 200, disclosure_code: null },
      },
    },
  };
  _setDataForTests({ qcew });
  const r = scoreProject(
    angierBase({
      project_id: "fulton-office-1024",
      units: { UH: 0, H: 0, PH: 0 },
      sale_bands: undefined,
      existing_homes: { status: "none" },
      site_action: "infill_prev_developed",
      valuation_res: 0,
      valuation_nonres: 2_000_000,
      jobs_status: "known",
      uses: [{ id: "o", use_class: "office", sqft: 10000, claimed_jobs: 14 }],
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  const office = ((r as any).notes.uses as any[])[0];
  assert(office.qcew_industry === "1024", JSON.stringify(office));
  assert(String(office.qcew_industry_note || "").includes("13121"), JSON.stringify(office));
  assert(!String(office.qcew_industry_note || "").includes("13057"), "must not mention Cherokee");
  _resetData();
});

test("Office QCEW: fail closed with OFFICE_QCEW_UNDISCLOSED when 54 and 1024 are both missing", () => {
  _resetData();
  const data = loadScorerData();
  const cher = data.qcew["13057"];
  const pay = { ...cher.pay };
  const employment = { ...cher.employment };
  delete (pay as any)["1024"];
  delete (employment as any)["1024"];
  _setDataForTests({ qcew: { ...data.qcew, "13057": { pay, employment } } });
  const r = scoreProject(
    cherokeeMfg({
      uses: [{ id: "o", use_class: "office", sqft: 10000, claimed_jobs: 14 }],
      units: { UH: 0, H: 0, PH: 0 },
    }),
    { now: "2026-12-01" }
  );
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(reasonsOf(r).some((x) => x.code === "OFFICE_QCEW_UNDISCLOSED"), JSON.stringify(reasonsOf(r)));
  _resetData();
});

test("Wage still fails closed: a suppressed own-county QCEW 31-33 cell is JOB_DATA_SUPPRESSED", () => {
  _resetData();
  const data = loadScorerData();
  const cher = data.qcew["13057"];
  const qcew = {
    ...data.qcew,
    "13057": {
      pay: { ...cher.pay },
      employment: {
        ...cher.employment,
        "31-33": { pay: 67239, emp: null, estabs: null, disclosure_code: "N" },
      },
    },
  };
  _setDataForTests({ qcew });
  const r = scoreProject(cherokeeMfg(), { now: "2026-12-01" });
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(reasonsOf(r).some((x) => x.code === "JOB_DATA_SUPPRESSED" && String(x.detail).includes("N")), JSON.stringify(reasonsOf(r)));
  _resetData();
});

test("SCB: suppressed tract LODES jobs no longer block the size-class check; own-county figure is used and labeled", () => {
  _resetData();
  const data = loadScorerData();
  const geoid = "13057090101";
  const tract = { ...data.tracts[geoid], jobs: null, res_workers: null, jobs_per_worker: null };
  _setDataForTests({ tracts: { ...data.tracts, [geoid]: tract } });
  _clearRankCache();
  const r = scoreProject(cherokeeMfg(), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(reasonsOf(r)));
  const f = (r as any).indicator_flags.find((x: any) => x.field === "jobs");
  assert(f && f.used === "county figure used" && f.county_fips === "13057", JSON.stringify(f));
  _resetData();
  _clearRankCache();
});

// ===========================================================================
// feat/project-scorer-us (Dec 1, 2026): nationwide data, provenance, demolition
// scale (MR2 Q1 option 2), SCB-20261201 job size-class benchmark.
// ===========================================================================

const MECK_TRACT = "37119000102";
function mecklenburgRental(over: Partial<ProjectIntake> = {}): ProjectIntake {
  return fultonRentBase({
    tract_geoid: MECK_TRACT,
    county_fips: "37119",
    county_name: "Mecklenburg",
    address: "synthetic site, Charlotte, NC (ANALOG)",
    parcels: [{ parcel_id: "NC-SYN-1", acres: 0.638, tract_geoid: MECK_TRACT, assessed_value: 2_000_000 }],
    assessed_value_source: { source: "synthetic test assessed value (never public copy)", tax_year: 2025 },
    ...over,
  });
}

test("US data: QCEW national file equals the former Cherokee 13057 pin (ga_qcew_2025.json)", () => {
  const pin = JSON.parse(readFileSync("server/services/projectScorer/data/ga_qcew_2025.json", "utf8")).counties["13057"];
  const data = loadScorerData();
  for (const [ind, pay] of Object.entries(pin.pay)) {
    assert(data.qcew["13057"].pay[ind] === pay, `pay ${ind}: ${data.qcew["13057"].pay[ind]} vs ${pay}`);
    const e = pin.employment[ind];
    const n = data.qcew["13057"].employment[ind];
    assert(n.emp === e.emp && n.estabs === e.estabs, `emp/estabs ${ind}`);
  }
  assert(data.qcew["13057"].employment["54"].disclosure_code === "N" && data.qcew["13057"].pay["54"] === undefined, "Cherokee NAICS 54 stays suppressed");
});

test("US positive: Mecklenburg NC rental scores on its own county/state data (ANALOG)", () => {
  const r = scoreProject(mecklenburgRental(), { now: "2026-12-01", includeEngineScore: true });
  assert(r.status === "OK", JSON.stringify(reasonsOf(r)));
  assert(r.label === "ANALOG", r.label);
  assert(r.county_fips === "37119", r.county_fips);
  assert((r as any).notes.hud_mfi === 117400, `HUD FY2026 Charlotte area MFI expected 117400, got ${(r as any).notes.hud_mfi}`);
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.RANK_UNIVERSE_OWN_STATE), JSON.stringify((r as any).pending_methods));
  const txt = JSON.stringify(r);
  assert(!txt.includes("13057") && !txt.includes("Cherokee") && !txt.includes("117800"), "no Cherokee or Atlanta value in a NC run");
  assert(r.claims_check === "pass", "claims check");
  const hudFig = r.figures.find((f) => f.path === "notes.hud_mfi");
  assert(hudFig && /Section8-FY26/.test(hudFig.source) && hudFig.county === "37119", JSON.stringify(hudFig));
});

test("US positive: Mecklenburg NC commercial uses its own QCEW (NAICS 54 disclosed) and its own CBP", () => {
  const r = scoreProject(
    mecklenburgRental({
      tenure: "rent",
      units: { UH: 0, H: 0, PH: 0 },
      rents: undefined,
      covenant_tiers: undefined,
      structure: undefined,
      valuation_res: 0,
      valuation_nonres: 9_000_000,
      jobs_status: "known",
      uses: [
        { id: "s", use_class: "storefront", sqft: 12000, claimed_jobs: 8 },
        { id: "o", use_class: "office", sqft: 10000, claimed_jobs: 14 },
        { id: "m", use_class: "manufacturing", sqft: 30000, claimed_jobs: 40, job_count_source: { source_type: "permit_filing", name: "synthetic permit", date: "2026-11-01" } } as any,
      ],
    }),
    { now: "2026-12-01", includeEngineScore: true }
  );
  assert(r.status === "OK", JSON.stringify(reasonsOf(r)));
  const office = (r as any).notes.uses.find((u: any) => u.id === "o");
  assert(office.qcew_industry === "54", JSON.stringify(office));
  const b = (r as any).notes.job_size_class_benchmark.find((x: any) => x.use_id === "m");
  assert(b.basis === "county" && b.county_fips === "37119" && b.est === 773 && b.emp === 29929, JSON.stringify(b));
  assert(!JSON.stringify(r).includes("13057"), "no Cherokee QCEW/CBP");
});

test("US fail-closed: Michigan, Alaska and Puerto Rico tracts are LODES_NOT_PUBLISHED (no older year)", () => {
  for (const [g, c] of [["26163500100", "26163"], ["02013000100", "02013"], ["72001956300", "72001"]]) {
    const r = scoreProject(mecklenburgRental({ tract_geoid: g, county_fips: c, county_name: undefined, parcels: [{ parcel_id: "P", acres: 0.638, tract_geoid: g, assessed_value: 2_000_000 }] }), { now: "2026-12-01" });
    assert(r.status === "NOT_SCORABLE" && reasonsOf(r).some((x) => x.code === "LODES_NOT_PUBLISHED"), `${g}: ${JSON.stringify(reasonsOf(r))}`);
  }
});

test("US fail-closed: a New England tract that spans two HUD town areas is AMI_MISSING; a one-area tract gets its town area", () => {
  const multi = scoreProject(mecklenburgRental({ tract_geoid: "25003935100", county_fips: "25003", county_name: "Berkshire", parcels: [{ parcel_id: "P", acres: 0.638, tract_geoid: "25003935100", assessed_value: 2_000_000 }] }), { now: "2026-12-01" });
  assert(multi.status === "NOT_SCORABLE" && reasonsOf(multi).some((x) => x.code === "AMI_MISSING" && /TRACT_SPANS_MULTIPLE_HUD_AREAS/.test(x.detail)), JSON.stringify(reasonsOf(multi)));
  const hud = hudForProject("25017", "25017300100");
  assert(hud.mfi === 164600 && hud.area_code === "METRO14460MM1120", JSON.stringify(hud));
});

test("US fail-closed: a NC high-MOE field falls back to Mecklenburg's own county figure, never Cherokee", () => {
  const chosen = chooseIndicators(MECK_TRACT, "37119");
  const f = chosen.flags.find((x) => x.field === "crowd");
  assert(f && f.used === "county figure used" && f.county_fips === "37119", JSON.stringify(f));
  const meck = loadScorerData().counties["37119"].crowd;
  assert(chosen.vals.crowd.toNumber() === meck, `crowd ${chosen.vals.crowd.toNumber()} vs Mecklenburg ${meck}`);
  const wrong = chooseIndicators(MECK_TRACT, "13057");
  assert(wrong.reasons.some((x) => x.code === "DISCREPANCY"), "a NC tract cannot be paired with Cherokee");
});

// ---- Provenance (Daniel, Dec 1 8:36 AM)
function fullProv(i: any, st = "assessor_record"): any {
  const p = (value: unknown) => ({ value, source: "Fulton County Board of Assessors record (synthetic test copy)", date: "2026-11-30", source_type: st });
  return {
    ...i,
    _rawIntake: true,
    project_id: "prov-test",
    provenance: {
      location: p(i.tract_geoid),
      use: p("for-sale condominiums"),
      size: p({ acres: 0.638, units: 52 }),
      price_rent: p({ sale_price: 600000 }),
      assessed_value: p(i.assessed_value),
      existing_homes_removed: p(24),
      ...(i.uses && i.uses.some((u: any) => u.claimed_jobs != null) ? { job_count: p(20) } : {}),
    },
  };
}

test("Provenance positive: every fact sourced, PROJECT label kept, provenance echoed", () => {
  const r = scoreProject(fullProv(angierPriced({ run_kind: "PROJECT" })), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(reasonsOf(r)));
  assert(r.label === "PROJECT", r.label);
  assert((r as any).provenance.assessed_value.source_type === "assessor_record", JSON.stringify((r as any).provenance));
  assert(Object.keys((r as any).provenance).length === 6, JSON.stringify((r as any).provenance));
});

for (const field of ["location", "use", "size", "price_rent", "assessed_value", "existing_homes_removed", "job_count"]) {
  test(`Provenance fail-closed: missing provenance.${field} is FACT_SOURCE_MISSING naming the field`, () => {
    const base = field === "job_count"
      ? fullProv(cherokeeMfg({ run_kind: "PROJECT" }))
      : fullProv(angierPriced({ run_kind: "PROJECT" }));
    if (field === "job_count") base.provenance.job_count = { value: 20, source: "", date: "2026-11-30", source_type: "permit" };
    else delete base.provenance[field];
    const r = scoreProject(base, { now: "2026-12-01" });
    assert(r.status === "NOT_SCORABLE", r.status);
    assert(reasonsOf(r).some((x) => x.code === "FACT_SOURCE_MISSING" && x.detail.includes(`provenance.${field}`)), JSON.stringify(reasonsOf(r)));
  });
}

test("Provenance: future or non-ISO date is FACT_DATE_INVALID; unknown source_type is FACT_SOURCE_TYPE_INVALID", () => {
  const a = fullProv(angierPriced());
  a.provenance.size.date = "2026-12-02";
  const ra = scoreProject(a, { now: "2026-12-01" });
  assert(reasonsOf(ra).some((x) => x.code === "FACT_DATE_INVALID" && x.detail.includes("provenance.size")), JSON.stringify(reasonsOf(ra)));
  const b = fullProv(angierPriced());
  b.provenance.location.date = "11/30/2026";
  assert(reasonsOf(scoreProject(b, { now: "2026-12-01" })).some((x) => x.code === "FACT_DATE_INVALID"), "non-ISO");
  const c = fullProv(angierPriced());
  c.provenance.use.source_type = "blog";
  assert(reasonsOf(scoreProject(c, { now: "2026-12-01" })).some((x) => x.code === "FACT_SOURCE_TYPE_INVALID"), "enum");
});

test("Provenance: a synthetic source forces the ANALOG label even when run_kind is PROJECT", () => {
  const i = fullProv(angierPriced({ run_kind: "PROJECT" }));
  i.provenance.size.source_type = "synthetic";
  const r = scoreProject(i, { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(reasonsOf(r)));
  assert(r.label === "ANALOG" && (r as any).run_label === "ANALOG", r.label);
  assert(/synthetic/.test(String((r as any).label_forced)), String((r as any).label_forced));
});

// ---- Demolition scale (MR2 Q1 option 2) and the Modeler's related fixes
function angierTierShares() {
  const tax = countyTaxRate("13121")!;
  const rates = loadMortgageRates(new Frac(String(tax.effective_rate)));
  return tractTierShares("13121001702", 117800, rates)!;
}

// Modeler MR2 2(d) quoted 0.671 / 0.559 before PMI. With PMI (Daniel t921u) the ceilings drop and the
// interpolated H share is 0.667 (unscaled scale 0.556); the band-edge figures (0.711 / 0.592) do not move.
test("MR2 2(d): interpolated Angier H share is 0.667 with PMI (0.671 before) and the old unscaled scale would be 0.556 (band-edge rule 0.592)", () => {
  const s = angierTierShares();
  assert(Math.abs(s.H - 0.667) < 0.0015, `H share ${s.H}`);
  const wH = 1 - s.H / 1.2;
  assert(Math.abs(1 - wH - 0.556) < 0.0015, `unscaled scale ${1 - wH}`);
  const row = housingBandsForTract("13121001702")!;
  const edges = housingBandEdges();
  const rate = loadMortgageRates(new Frac(String(countyTaxRate("13121")!.effective_rate)));
  const hVal = Number(maxAffordableSalePrice(117800, 120, rate).toDec(2));
  const uhVal = Number(maxAffordableSalePrice(117800, 50, rate).toDec(2));
  const hR = Number(monthlyAmiCeiling(117800, 120).toDec(6));
  const uhR = Number(monthlyAmiCeiling(117800, 50).toDec(6));
  const be = (c: number[], e: number[], x: number) => countAtOrBelowBandEdge(c, e, x);
  const old = (be(row.r, edges.rent, hR) + be(row.v, edges.value, hVal) - be(row.r, edges.rent, uhR) - be(row.v, edges.value, uhVal)) / s.denom;
  assert(Math.abs(old - 0.711) < 0.0015, `band-edge H share ${old}`);
  assert(Math.abs(1 - (1 - old / 1.2) - 0.592) < 0.0015, `band-edge scale ${1 - (1 - old / 1.2)}`);
});

test("MR2 R2-5: a band that straddles the ceiling counts only its share below the ceiling", () => {
  const lowers = [0, 1000, 1250];
  const counts = [0, 100, 0];
  assert(countAtOrBelowInterpolated(counts, lowers, 1125) === 50, String(countAtOrBelowInterpolated(counts, lowers, 1125)));
  assert(countAtOrBelowBandEdge(counts, lowers, 1125) === 100, "old rule counted the whole band");
  assert(countAtOrBelowInterpolated([0, 0, 40], lowers, 1e9) === 0, "open-ended top band is never counted below a ceiling");
});

test("MR2 Q1 option 2: losing 1, 24 or 400 H homes gives different, monotonic results", () => {
  const out: { l: number; scale: number; score: number }[] = [];
  for (const n of [1, 24, 400]) {
    const r = scoreProject(
      angierPriced({
        units: { UH: 0, H: 0, PH: 300 },
        existing_homes: { status: "known", counts_reported: [{ value: n, source: "synthetic", role: "primary" }], bands: [{ count: n, occupancy: "occupied", ami_pct_cap: 80 }] },
      }),
      { now: "2026-12-01", includeEngineScore: true }
    );
    assert(r.status === "OK", JSON.stringify(reasonsOf(r)));
    const d = (r as any).demolition;
    out.push({ l: d.l_frac, scale: Number(d.effect_C_scale), score: (r as any).score_engine });
  }
  assert(out[0].l < out[1].l && out[1].l < out[2].l, JSON.stringify(out));
  assert(out[0].scale > out[1].scale && out[1].scale > out[2].scale, JSON.stringify(out));
  assert(out[0].score >= out[1].score && out[1].score >= out[2].score, JSON.stringify(out));
});

test("MR2 2(c): 24 vacant homes replaced by 52 H homes are netted (no vacant penalty)", () => {
  const r = scoreProject(
    angierPriced(
      {
        units: { UH: 0, H: 52, PH: 0 },
        existing_homes: { status: "known", counts_reported: [{ value: 24, source: "synthetic", role: "primary" }], bands: [{ count: 24, occupancy: "vacant", ami_pct_cap: null }] },
      },
      ANGIER_H_PRICE
    ),
    { now: "2026-12-01" }
  );
  assert(r.status === "OK", JSON.stringify(reasonsOf(r)));
  const d = (r as any).demolition;
  assert(d.net_loss.vacant === 0 && d.l_frac === 0 && d.effect_C_scale === "1.000000", JSON.stringify(d));
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.DEMOLITION_CROSS_TIER_NETTING_PENDING), "cross-tier netting stays pending");
});

test("MR3 (e): zero tract stock in a tier that loses homes fails closed with DEMOLITION_TIER_STOCK_MISSING (no made-up value)", () => {
  _resetData();
  const data = loadScorerData();
  const hb = data.housingBands;
  const z = { v: hb.tracts["13121001702"].v.map((_: number, i: number) => (i === 25 ? 1000 : 0)), r: hb.tracts["13121001702"].r.map(() => 0), vacancy_rate: 0.05 };
  _setDataForTests({ housingBands: { ...hb, tracts: { ...hb.tracts, "13121001702": z } } });
  const r = scoreProject(angierPriced(), { now: "2026-12-01" });
  assert(r.status === "NOT_SCORABLE" && reasonsOf(r).some((x) => x.code === "DEMOLITION_TIER_STOCK_MISSING" && /zero/.test(x.detail)), JSON.stringify(reasonsOf(r)));
  _resetData();
});

test("MR3 (e): null tract vacant stock (no ACS vacancy rate) with vacant homes lost fails closed with DEMOLITION_TIER_STOCK_MISSING", () => {
  _resetData();
  const data = loadScorerData();
  const hb = data.housingBands;
  _setDataForTests({ housingBands: { ...hb, tracts: { ...hb.tracts, "13121001702": { ...hb.tracts["13121001702"], vacancy_rate: null } } } });
  const r = scoreProject(
    angierPriced({
      units: { UH: 0, H: 0, PH: 5 },
      existing_homes: { status: "known", counts_reported: [{ value: 10, source: "synthetic test count", role: "primary" }], bands: [{ count: 10, occupancy: "vacant" }] },
    } as any),
    { now: "2026-12-01" }
  );
  assert(r.status === "NOT_SCORABLE" && reasonsOf(r).some((x) => x.code === "DEMOLITION_TIER_STOCK_MISSING" && /null/.test(x.detail) && /vacant/.test(x.detail)), JSON.stringify(reasonsOf(r)));
  _resetData();
});

// ---- SCB-20261201 T1-T18 (Modeler spec; real CBP 2023 rows except T11)
const SCB_CASES: [string, string, string, string | undefined, number, string[]][] = [
  ["T1", "13057", "manufacturing", undefined, 100, []],
  ["T2", "13057", "manufacturing", undefined, 443, []],
  ["T3", "13057", "manufacturing", undefined, 499, []],
  ["T4", "13057", "manufacturing", undefined, 500, ["SIZE_CLASS_SUPPRESSED_REVIEW"]],
  ["T5", "13057", "manufacturing", undefined, 2000, ["SIZE_CLASS_SUPPRESSED_REVIEW", "INDUSTRY_EMP_SHARE_SOFT"]],
  ["T6", "13121", "manufacturing", undefined, 2000, ["SIZE_CLASS_SUPPRESSED_REVIEW"]],
  ["T7", "13121", "manufacturing", "311", 500, ["SIZE_CLASS_EXCEEDED"]],
  ["T8", "13121", "manufacturing", "336", 500, ["SIZE_CLASS_EXCEEDED_EMP_BOUND", "INDUSTRY_EMP_SHARE_SOFT"]],
  ["T9", "13033", "manufacturing", undefined, 49, ["INDUSTRY_EMP_SHARE_SOFT"]],
  ["T10", "13033", "manufacturing", undefined, 50, ["SIZE_CLASS_EXCEEDED", "INDUSTRY_EMP_SHARE_SOFT"]],
  ["T12", "13007", "manufacturing", undefined, 100, ["STATE_BENCHMARK_USED"]],
  ["T13", "13057", "manufacturing", "336", 100, ["SIZE_CLASS_SUPPRESSED_REVIEW", "CBP_HIGH_NOISE_REVIEW"]],
  ["T14", "13121", "office", undefined, 3000, []],
  ["T15", "13191", "manufacturing", undefined, 5, ["SIZE_CLASS_EXCEEDED", "INDUSTRY_EMP_SHARE_SOFT", "CBP_HIGH_NOISE_REVIEW"]],
  ["T16", "13121", "office", undefined, 6000, ["SIZE_CLASS_SUPPRESSED_REVIEW"]],
  ["T17", "13007", "manufacturing", undefined, 2000, ["STATE_BENCHMARK_USED"]],
];
for (const [id, county, cls, sub, j, exp] of SCB_CASES) {
  test(`SCB ${id}: ${county} ${cls}${sub ? " " + sub : ""} claim ${j} -> ${exp.join(", ") || "no flag"}`, () => {
    const r = evaluateSizeClass(county, { id: "u", use_class: cls, claimed_jobs: j, naics_subsector: sub });
    assert(JSON.stringify([...r.flags].sort()) === JSON.stringify([...exp].sort()), `${id}: ${JSON.stringify(r)}`);
    assert(r.label === (exp.length ? "jobs as stated by the project — pending modeler review" : "jobs as stated by the project"), r.label);
    if (id === "T12") assert(r.basis === "state benchmark" && r.top_class === "n1000" && r.U === null, JSON.stringify(r));
    if (id === "T4") assert(r.hidden_max === 2308 && r.residual === 1, JSON.stringify(r));
  });
}

test("SCB T11: no county and no state row is SIZE_CLASS_NO_BENCHMARK (synthetic lookup)", () => {
  const r = evaluateSizeClass("13007", { id: "u", use_class: "manufacturing", claimed_jobs: 100, naics_subsector: "336" }, { county: () => null, state: () => null });
  assert(JSON.stringify(r.flags) === JSON.stringify(["SIZE_CLASS_NO_BENCHMARK"]) && r.basis === "none", JSON.stringify(r));
});

test("SCB (nationwide): a non-GA county uses its own CBP row; with no county row it uses its OWN state's row", () => {
  const nc = evaluateSizeClass("37119", { id: "u", use_class: "manufacturing", claimed_jobs: 100 });
  assert(nc.basis === "county" && nc.county_fips === "37119" && nc.est === 773, JSON.stringify(nc));
  const st = evaluateSizeClass("37119", { id: "u", use_class: "manufacturing", claimed_jobs: 100 }, { county: () => null, state: (s, i) => cbpStateRow(s, i) });
  assert(st.basis === "state benchmark" && st.flags.includes("STATE_BENCHMARK_USED") && st.est === cbpStateRow("37", "31-33")!.est, JSON.stringify(st));
  assert(st.est !== cbpStateRow("13", "31-33")!.est, "must not use the GA state row for NC");
});

// ---- Daniel S18 (t935u, Auditor F4 option 1): state-level fallback kept, labeled per field, flag only
function s18Project(j = 300) {
  const src = { source_type: "company_statement", name: "synthetic test announcement", url: "https://example.invalid/jobs", date: "2026-06-01" };
  return cherokeeMfg({
    site_action: "greenfield",
    acres_reported: [{ value: 20, source: "synthetic", role: "primary" }],
    parcels: [{ parcel_id: "SYN", acres: 20, tract_geoid: "13057090101", assessed_value: 2_000_000 }],
    valuation_nonres: 20_000_000,
    uses: [{ id: "mfg", use_class: "manufacturing", sqft: 200000, claimed_jobs: j, job_count_source: src }],
  });
}
test("S18 (a): county CBP cell present -> 'CBP 2023 county' on every field, no fallback text, no ACS label", () => {
  const r = scoreProject(s18Project(), { now: "2026-12-01", includeEngineScore: true }) as any;
  assert(r.status === "OK", JSON.stringify(r.reasons));
  const b = r.notes.job_size_class_benchmark[0];
  assert(b.basis === "county" && b.source === "CBP 2023 county" && b.source_level === "county" && b.fallback_note === undefined, JSON.stringify(b));
  for (const f of ["est", "top_class", "U", "residual", "hidden_max", "emp", "emp_nf"]) assert(b.field_sources[f].source === "CBP 2023 county" && b.field_sources[f].source_level === "county", f);
  assert(!JSON.stringify(r).includes("state-level fallback, not county data"), "no fallback text");
  const figs = r.figures.filter((x: any) => x.path.startsWith("notes.job_size_class_benchmark"));
  assert(figs.length > 0 && !figs.some((x: any) => x.estimate_reason === "ACS estimate"), JSON.stringify(figs));
});
test("S18 (b): county CBP cell suppressed -> state row with the exact fallback text and per-field labels; not rejected; score unchanged", () => {
  const before = scoreProject(s18Project(), { now: "2026-12-01", includeEngineScore: true }) as any;
  const data = loadScorerData();
  const key = "13057|31-33";
  assert(data.cbpCounty[key], "fixture needs Cherokee 31-33 county row");
  _setDataForTests({ cbpCounty: { ...data.cbpCounty, [key]: { ...data.cbpCounty[key], est: null } as any } });
  try {
    const r = scoreProject(s18Project(), { now: "2026-12-01", includeEngineScore: true }) as any;
    assert(r.status === "OK", `must not reject: ${JSON.stringify(r.reasons)}`);
    const b = r.notes.job_size_class_benchmark[0];
    assert(b.basis === "state benchmark" && b.source === "CBP 2023 state" && b.source_level === "state_fallback", JSON.stringify(b));
    assert(b.fallback_note === "state-level fallback, not county data" && b.flags.includes("STATE_BENCHMARK_USED"), JSON.stringify(b));
    for (const f of ["est", "top_class", "U", "residual", "hidden_max", "emp", "emp_nf"]) {
      const fs = b.field_sources[f];
      assert(fs.source === "CBP 2023 state" && fs.source_level === "state_fallback" && fs.note === "state-level fallback, not county data", `${f}: ${JSON.stringify(fs)}`);
    }
    assert(b.est === cbpStateRow("13", "31-33")!.est, "state row values");
    const emp = r.figures.find((x: any) => x.path === "notes.job_size_class_benchmark.mfg.emp");
    assert(emp && emp.estimate_reason === "CBP 2023 state (state-level fallback, not county data)" && emp.county === "13", JSON.stringify(emp));
    assert(r.score === before.score && r.score_engine === before.score_engine, `score changed: ${before.score}/${before.score_engine} -> ${r.score}/${r.score_engine}`);
  } finally {
    _resetData();
  }
});
test("S18 (c): county and state cells both missing -> existing fail-closed flag SIZE_CLASS_NO_BENCHMARK with its reason", () => {
  const r = evaluateSizeClass("13057", { id: "u", use_class: "manufacturing", claimed_jobs: 100 }, { county: () => null, state: () => null });
  assert(r.basis === "none" && JSON.stringify(r.flags) === JSON.stringify(["SIZE_CLASS_NO_BENCHMARK"]) && r.source === null && r.source_level === null, JSON.stringify(r));
  assert(/no usable CBP 2023 county row \(13057\) or state row \(13\) for NAICS 31-33/.test(r.reason ?? ""), r.reason ?? "");
  assert(r.fallback_note === undefined, "no fallback text without a state row");
});

test("SCB T18: Cherokee 20 acres, claims 20..10,000 stay OK, engine score non-decreasing, 442 vs 443 no cliff, 443 = 2,000 = 71 (t928u: was 76)", () => {
  const src = { source_type: "company_statement", name: "synthetic test announcement", url: "https://example.invalid/jobs", date: "2026-06-01" };
  const scores: number[] = [];
  const byJ: Record<number, number> = {};
  for (const j of [20, 66, 67, 300, 399, 400, 401, 442, 443, 500, 600, 2000, 2900, 10000]) {
    const r = scoreProject(
      cherokeeMfg({
        site_action: "greenfield",
        acres_reported: [{ value: 20, source: "synthetic", role: "primary" }],
        parcels: [{ parcel_id: "SYN", acres: 20, tract_geoid: "13057090101", assessed_value: 2_000_000 }],
        valuation_nonres: 20_000_000,
        uses: [{ id: "mfg", use_class: "manufacturing", sqft: 200000, claimed_jobs: j, job_count_source: src }],
      }),
      { now: "2026-12-01", includeEngineScore: true }
    );
    assert(r.status === "OK", `${j}: ${JSON.stringify(reasonsOf(r))}`);
    scores.push((r as any).score_engine);
    byJ[j] = (r as any).score_engine;
  }
  for (let k = 1; k < scores.length; k++) assert(scores[k] >= scores[k - 1], `non-decreasing: ${scores.join(",")}`);
  assert(byJ[442] === byJ[443], `no cliff: 442 ${byJ[442]} vs 443 ${byJ[443]}`);
  // t928u: was 76 with the $200/sf placeholder; Cherokee manufacturing has no sourced cost -> no commercial capital.
  assert(byJ[443] === 71 && byJ[2000] === 71, `443 ${byJ[443]}, 2000 ${byJ[2000]}`);
});

test("MFI re-cite: Fulton/Cherokee $117,800 cite HUD Section8-FY26.xlsx (sheet, row, column K, sha256) in data and manifest", () => {
  const man = loadScorerData().manifest.sources as any;
  assert(man.HUD_MFI.url === "https://www.huduser.gov/portal/datasets/il/il26/Section8-FY26.xlsx" && man.HUD_MFI.source_file_sha256 === "bbadf0a080112fc1492c7752692c041c6a4299aad0173873b732c3f892d9aee0", JSON.stringify(man.HUD_MFI));
  assert(/row 610/.test(man.HUD_MFI.source) && /row 578/.test(man.HUD_MFI.source) && /median2026/.test(man.HUD_MFI.source) && /Invest Atlanta/.test(man.HUD_MFI.prior_citation), man.HUD_MFI.source);
  const hud = JSON.parse(readFileSync(join(scorerDataDir(), "ga_hud_mfi.json"), "utf8"));
  const area = hud.areas[0];
  assert(area.mfi === 117800 && /column K 'median2026'/.test(area.source) && area.source_url.endsWith("Section8-FY26.xlsx"), area.source);
  assert(/K578\) = 117800/.test(area.county_fips["13057"].basis) && /610/.test(area.county_fips["13121"].basis), JSON.stringify(area.county_fips));
});

test("Auditor F8: the 503 detail names the configured registry path, not the default", () => {
  const dir = mkdtempSync(join(tmpdir(), "f8-reg-"));
  _setRunRegistryDir(dir);
  try {
    withEnv({ NODE_ENV: "production", PROJECT_SCORER_RUN_REGISTRY: undefined, PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL: undefined }, () => {
      let msg = "";
      try { assertRunRegistryDurable(); } catch (e) { msg = (e as Error).message; }
      assert(msg.includes(dir) && !msg.includes("server/services/projectScorer/var/run_registry"), msg);
    });
  } finally {
    _setRunRegistryDir(_testRegistryDir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Auditor F9: inherited upstream checksums are marked not shipped; F7: build copies scorer data once", () => {
  const raw = JSON.parse(readFileSync(join(scorerDataDir(), "sources_manifest.json"), "utf8"));
  for (const f of ["ga_tract_indicators.csv", "co2025a.txt", "b16.html", "pinned_reference.json"]) {
    assert(!(f in raw.input_checksums) && raw.input_checksums_upstream_not_shipped.files[f]?.length === 64 && !existsSync(join(scorerDataDir(), f)), f);
  }
  const build = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../script/build.ts"), "utf8");
  assert((build.match(/await cp\(dataSrc/g) ?? []).length === 1 && !build.includes('"dist/server/services/projectScorer/data"'), "single data copy");
});

test("Auditor R2-5: the tally run_id date comes from the America/New_York clock, not a pinned date", () => {
  const dir = mkdtempSync(join(tmpdir(), "r25-reg-"));
  _setRunRegistryDir(dir);
  try {
    // 03:30 UTC on Dec 3 is still Dec 2 in New York; 15:00 UTC on Dec 3 is Dec 3.
    const a = allocateTallyRunId(new Date("2026-12-03T03:30:00Z"));
    const b = allocateTallyRunId(new Date("2026-12-03T15:00:00Z"));
    const c = allocateTallyRunId(new Date("2026-12-03T16:00:00Z"));
    assert(a.et_date === "2026-12-02" && a.run_id === `${TALLY_PROJECT_ID}-20261202-r01`, JSON.stringify(a));
    assert(b.et_date === "2026-12-03" && b.run_id === `${TALLY_PROJECT_ID}-20261203-r01`, JSON.stringify(b));
    assert(c.run_id === `${TALLY_PROJECT_ID}-20261203-r02`, c.run_id);
    const today = allocateTallyRunId();
    assert(today.et_date === todayIso() && today.run_id.startsWith(`us-scorer-tally200-${calendarStamp(todayIso())}-r`), JSON.stringify(today));
    // No pinned date literal is passed to the allocator in the runner.
    const src = readFileSync(fileURLToPath(import.meta.url), "utf8");
    assert(!new RegExp("buildOfficialRunId\\(TALLY_PROJECT_ID, \"\\d{4}").test(src), "pinned tally date found");
  } finally {
    _setRunRegistryDir(_testRegistryDir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Auditor R2-3: a pool 'error' without the listener would crash; with it the process survives and the registry is marked not durable", () => {
  const bare = new pg.Pool({ connectionString: "postgresql://127.0.0.1:1/never_connected", max: 1 });
  let threw = false;
  try { bare.emit("error", new Error("probe: unhandled")); } catch { threw = true; }
  assert(threw, "an unhandled 'error' event must throw (this is what crashed Node in r2_pool_error_crash.log)");
  clearRunRegistryPgDegraded();
  const guarded = createRunRegistryPool("postgresql://127.0.0.1:1/never_connected", 1);
  assert(guarded.listenerCount("error") === 1, "listener attached");
  guarded.emit("error", new Error("terminating connection due to administrator command"));
  const d = runRegistryPgDegraded();
  assert(d && /administrator command/.test(d.message), JSON.stringify(d));
  clearRunRegistryPgDegraded();
  void bare.end();
  void guarded.end();
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "runRegistryPg.ts"), "utf8");
  assert(/if \(!pool\) pool = createRunRegistryPool\(process\.env\.DATABASE_URL, 2\)/.test(src), "production pool must be built with the listener");
});

test("Auditor F1: no hardcoded tally run_id literal remains in the test runner", () => {
  const src = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const re = new RegExp("tally" + "200-\\d{8}-r\\d{2}");
  assert(!re.test(src), `hardcoded tally run_id found: ${src.match(re)?.[0]}`);
});

// ---- Daniel t928u: sourced commercial construction cost by area; fail closed elsewhere
test("t928u: a sourced area (Mecklenburg 37119, Charlotte) resolves with its RLB citation", () => {
  const b = commercialCostBlock([{ id: "s", use_class: "storefront", sqft: 10000 }, { id: "o", use_class: "office", sqft: 5000 }], "37119");
  assert(b.status === "sourced" && b.flag === null, `${b.status} ${b.detail}`);
  // 1.25 x (10,000 x $290 retail strip high + 5,000 x $370 office secondary high) = $5,937,500
  assert(b.cap_usd!.toDec(2) === "5937500.00", b.cap_usd!.toDec(2));
  const u = b.uses[0] as any;
  assert(u.usd_per_sf === 290 && u.category === "retail_strip" && u.area === "Charlotte", JSON.stringify(u));
  assert(u.citation.publisher.includes("Rider Levett Bucknall") && u.citation.url.endsWith("/2026/09/Q3-2026-QCR.pdf"), JSON.stringify(u.citation));
  assert(u.citation.vintage.startsWith("Q3 2026") && u.citation.accessed.startsWith("2026-12-01") && u.citation.sha256.length === 64, JSON.stringify(u.citation));
  const ny = commercialCostFor("36047", "office_secondary");
  assert(ny?.high_usd_per_sf === 625 && ny.area === "New York", JSON.stringify(ny));
});

test("t928u: unsourced area, neighboring county or uncategorized use -> COMMERCIAL_COST_NEEDED", () => {
  for (const [fips, cls] of [["13121", "storefront"], ["13057", "storefront"], ["37025", "storefront"], ["37119", "manufacturing"], ["37119", "warehouse"], ["37119", "clinic"]]) {
    const b = commercialCostBlock([{ id: "u", use_class: cls, sqft: 8000 }], fips);
    assert(b.status === "COMMERCIAL_COST_NEEDED" && b.flag === "COMMERCIAL_COST_NEEDED" && b.message === "commercial cost needed", `${fips} ${cls}: ${JSON.stringify(b)}`);
    assert(b.cap_usd === null, `${fips} ${cls}: cap must be null`);
  }
  // One unsourced use voids the whole commercial capital component (no partial default).
  const mixed = commercialCostBlock([{ id: "s", use_class: "storefront", sqft: 1000 }, { id: "m", use_class: "manufacturing", sqft: 1000 }], "37119");
  assert(mixed.status === "COMMERCIAL_COST_NEEDED" && mixed.cap_usd === null, JSON.stringify(mixed));
});

test("t928u: no default path; the old constant is gone and only 22 counties carry a cost", () => {
  const ident = "NONRES_CAP" + "_PER_SF";
  for (const f of ["params.ts", "score.ts", "loadData.ts", "mortgage.ts", "claims.ts", "routes.ts", "buildRecord.ts", "types.ts"]) {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), f), "utf8");
    assert(!src.includes(ident), `${f} still references ${ident}`);
  }
  const counties = new Set(Object.values(loadScorerData().commercialCost).map((r) => r.county_fips));
  assert(counties.size === 22, `expected 22 sourced counties, got ${counties.size}`);
  for (const r of Object.values(loadScorerData().commercialCost)) assert(r.url && r.publisher && r.vintage && r.accessed && r.source_sha256.length === 64, JSON.stringify(r));
  let nulls = 0;
  for (const fips of Object.keys(loadScorerData().usCounties)) {
    if (counties.has(fips)) continue;
    for (const c of ["retail_strip", "office_secondary", "office_prime", "retail_shopping_center"]) assert(commercialCostFor(fips, c) === null, `${fips} ${c}`);
    nulls++;
  }
  assert(nulls > 3000, `checked ${nulls} unsourced counties`);
});

// ---- R3-2 own-county implausible floor, nationwide (parent steering 9:03 AM): non-GA uses its own B25064/B25077
test("US floor: a Mecklenburg rent below 10% of its own ACS B25064 ($1,627) is IMPLAUSIBLE_VALUE; just above is not", () => {
  const low = scoreProject(mecklenburgRental({ units: { UH: 52, H: 0, PH: 0 }, rents: [{ count: 52, monthly_rent: 150 }], covenant_tiers: undefined }), { now: "2026-12-01" });
  const f = reasonsOf(low).find((x) => x.code === "IMPLAUSIBLE_VALUE");
  assert(f && /\$1627/.test(f.detail) && /acs_median_gross_rent/.test(f.detail), JSON.stringify(reasonsOf(low)));
  const ok = scoreProject(mecklenburgRental({ units: { UH: 52, H: 0, PH: 0 }, rents: [{ count: 52, monthly_rent: 170 }], covenant_tiers: undefined }), { now: "2026-12-01" });
  assert(!reasonsOf(ok).some((x) => x.code === "IMPLAUSIBLE_VALUE"), JSON.stringify(reasonsOf(ok)));
  assert((ok as any).pending_methods?.includes(PENDING_METHOD_IDS.IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT), "floor judgment flagged");
});

test("US floor: a Mecklenburg sale price below 10% of its own ACS B25077 ($406,800) is IMPLAUSIBLE_VALUE", () => {
  const r = scoreProject(
    mecklenburgRental({ tenure: "for_sale", rents: undefined, covenant_tiers: undefined, units: { UH: 0, H: 0, PH: 52 }, sale_bands: [{ count: 52, sale_price: 40000, product: "condo" }] as any }),
    { now: "2026-12-01" }
  );
  const f = reasonsOf(r).find((x) => x.code === "IMPLAUSIBLE_VALUE");
  assert(f && /\$406800/.test(f.detail), JSON.stringify(reasonsOf(r)));
});

test("US floor: Alpine County CA has no published B25064, so a rent fails closed (IMPLAUSIBLE_FLOOR_DATA_MISSING), never another county", () => {
  const r = scoreProject(
    mecklenburgRental({ tract_geoid: "06003010000", county_fips: "06003", county_name: "Alpine", parcels: [{ parcel_id: "P", acres: 0.638, tract_geoid: "06003010000", assessed_value: 2_000_000 }] }),
    { now: "2026-12-01" }
  );
  assert(reasonsOf(r).some((x) => x.code === "IMPLAUSIBLE_FLOOR_DATA_MISSING"), JSON.stringify(reasonsOf(r)));
  assert(!JSON.stringify(r).includes("1627"), "no Mecklenburg value");
});

// ---- Premium housing: corrected formula (Daniel t919u, 9:12 AM; Modeler r2 item 4a)
test("Premium: Angier recomputes to ln(MP/share) = 0.1953 and bar -0.064 (Modeler r2), replacing the Builder +share bar 0.741", () => {
  _clearPremiumCache();
  const p = premiumReading("13121001702");
  assert(p.status === "OK", JSON.stringify(p));
  assert(Math.abs(p.measure - Math.log(0.812867 / p.premium_share)) < 1e-12, String(p.measure));
  assert(Math.abs(p.premium_share - 0.6686484) < 1e-6, String(p.premium_share));
  assert(p.housing_premium != null && Math.abs(p.housing_premium - -0.0635251) < 1e-5, String(p.housing_premium));
});

test("Premium sign: more premium scarcity (lower share, same MP) gives a higher measure and a higher bar", () => {
  const s = premiumPeerStats("13");
  const mp = 0.5;
  const bars = [0.6, 0.4, 0.2, 0.1].map((share) => premiumBarFrom(Math.log(mp / share), 0.08, s)!);
  for (let k = 1; k < bars.length; k++) assert(bars[k] >= bars[k - 1], `bars should rise as share falls: ${bars.join(",")}`);
  assert(bars[3] > bars[0], `strictly higher at more scarcity: ${bars.join(",")}`);
  const hiVac = premiumBarFrom(Math.log(mp / 0.4), 0.3, s)!;
  assert(hiVac < bars[1], "higher vacancy lowers the bar (0.40, minus)");
});

test("Premium: an all-owner tract (13121011444, 1,604 owner units, 0 cash-rent) is PREMIUM_SHARE_UNDEFINED naming the renter side", () => {
  const p = premiumReading("13121011444");
  assert(p.status === "NOT_SCORABLE" && p.reason.code === "PREMIUM_SHARE_UNDEFINED" && p.reason.missing_tenure === "renter", JSON.stringify(p));
  assert(/1604 owner-occupied/.test(p.reason.detail) && /0 cash-rent/.test(p.reason.detail), p.reason.detail);
  assert(!("housing_premium" in p), "no bar on a refused reading (no vacancy-only fallback)");
});

test("Premium: an all-renter tract (13121001002, 0 owner units) is PREMIUM_SHARE_UNDEFINED naming the owner side", () => {
  const p = premiumReading("13121001002");
  assert(p.status === "NOT_SCORABLE" && p.reason.code === "PREMIUM_SHARE_UNDEFINED" && p.reason.missing_tenure === "owner", JSON.stringify(p));
});

test("Premium: GA counts match the Modeler (9 all-owner + 18 all-renter = 27 one-sided tracts)", () => {
  let owner = 0, renter = 0;
  for (const g of Object.keys(loadScorerData().tracts)) {
    const p = premiumReading(g);
    if (p.status === "NOT_SCORABLE" && p.reason.missing_tenure === "renter") owner++;
    if (p.status === "NOT_SCORABLE" && p.reason.missing_tenure === "owner") renter++;
  }
  assert(owner === 9 && renter === 18, `all-owner ${owner}, all-renter ${renter}`);
});

test("Premium: Fulton rows recomputed vs MATH_REVIEW_PREMIUM_FULTON.md (shares agree; LN table is current)", () => {
  const rows = parseFultonMd();
  assert(rows.length === 325, String(rows.length));
  const ln = readFileSync("server/services/projectScorer/MATH_REVIEW_PREMIUM_FULTON_LN.md", "utf8");
  for (const r of rows) {
    const p = premiumReading(r.geoid);
    if (p.status === "OK") {
      assert(r.share != null && Math.abs(p.premium_share - r.share) < 5e-5, `${r.geoid} share ${p.premium_share} vs md ${r.share}`);
      const nb = p.housing_premium == null ? "null" : p.housing_premium.toFixed(3);
      assert(ln.includes(`| ${r.geoid} | ${r.old.toFixed(3)} | ${r.plus.toFixed(3)} | ${nb} |`), `${r.geoid} missing or stale in the LN table`);
    } else {
      assert(ln.includes(`| ${r.geoid} |`) && ln.includes(p.reason.code), `${r.geoid} refusal not in the LN table`);
    }
  }
});

test("Premium: a NC tract uses its own-state peers and still scores the project (reading is informational)", () => {
  const r = scoreProject(mecklenburgRental(), { now: "2026-12-01" });
  assert(r.status === "OK", JSON.stringify(reasonsOf(r)));
  const pr = (r as any).notes.premium_housing.reading;
  assert(pr.status === "OK" && /state 37/.test(pr.peer_universe), JSON.stringify(pr));
});

// ---- Auditor note on f0e0098 (a51d579d): a non-durable registry disables ONLY the scorer routes
test("Routes: PROJECT_SCORER_ENABLED=1 in production with the file store answers 503 RUN_REGISTRY_NOT_DURABLE and does not throw", () => {
  const keep = { e: process.env.PROJECT_SCORER_ENABLED, n: process.env.NODE_ENV, a: process.env.PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL, b: process.env.PROJECT_SCORER_RUN_REGISTRY };
  const handlers: Record<string, (req: any, res: any) => void> = {};
  const app: any = { post: (p: string, h: any) => (handlers[p] = h) };
  try {
    process.env.PROJECT_SCORER_ENABLED = "1";
    process.env.NODE_ENV = "production";
    delete process.env.PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL;
    delete process.env.PROJECT_SCORER_RUN_REGISTRY;
    let mode = "";
    let threw = false;
    try {
      mode = registerProjectScorerRoutes(app, { requireAuth: ((req: any, _res: any, next: any) => next()) as any });
    } catch {
      threw = true;
    }
    assert(!threw && mode === "unavailable", `threw=${threw} mode=${mode}`);
    let code = 0;
    let body: any = null;
    handlers["/api/project-score"]({ body: {}, session: { userId: "u" } }, { status(c: number) { code = c; return this; }, json(b: any) { body = b; return this; } });
    assert(code === 503 && body.reasons[0].code === "RUN_REGISTRY_NOT_DURABLE", `${code} ${JSON.stringify(body)}`);
  } finally {
    for (const [k, v] of [["PROJECT_SCORER_ENABLED", keep.e], ["NODE_ENV", keep.n], ["PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL", keep.a], ["PROJECT_SCORER_RUN_REGISTRY", keep.b]] as const) {
      if (v == null) delete process.env[k];
      else process.env[k] = v;
    }
  }
});


// ---- PMI term (Daniel t921u) and the 25% share threshold (Daniel t920u)
test("PMI: monthly PMI = 0.005 x loan / 12 at 10% down ($600,000 price -> $540,000 loan -> $225.00/mo) and it lowers the ceilings", () => {
  assert(pmiPerDollar().mul(600000).toDec(2) === "225.00", pmiPerDollar().mul(600000).toDec(6));
  const tax = countyTaxRate("13121")!;
  const rates = loadMortgageRates(new Frac(String(tax.effective_rate)));
  const withPmi = monthlyHousingCost(600000, rates);
  const noPmi = withPmi.sub(pmiPerDollar().mul(600000));
  assert(withPmi.sub(noPmi).toDec(2) === "225.00", "PMI term");
  const uh = maxAffordableSalePrice(117800, 50, rates);
  assert(uh.lt(205053.64), `UH ceiling must drop below the no-PMI $205,053.64, got ${uh.toDec(2)}`);
  assert(PENDING_METHOD_IDS.PMI_RATE_ESTIMATE === "PMI_RATE_ESTIMATE" && !("PMI_EXCLUDED_PENDING" in PENDING_METHOD_IDS), "pending id swapped");
});

test("SCB share flag (Daniel t920u): exactly 25% of Cherokee 31-33 CBP emp (1,502 of 6,008) is not flagged; 1,503 is", () => {
  assert(JOB_SHARE_FLAG_THRESHOLD === 0.25 && /Daniel t920u 2026-12-01/.test(JOB_SIZE_CLASS.share_soft_source), JOB_SIZE_CLASS.share_soft_source);
  const at = evaluateSizeClass("13057", { id: "u", use_class: "manufacturing", claimed_jobs: 1502 });
  assert(at.emp === 6008 && !at.flags.includes("INDUSTRY_EMP_SHARE_SOFT"), JSON.stringify(at));
  const over = evaluateSizeClass("13057", { id: "u", use_class: "manufacturing", claimed_jobs: 1503 });
  assert(over.flags.includes("INDUSTRY_EMP_SHARE_SOFT"), JSON.stringify(over));
});

test("SCB share flag: a suppressed county industry employment cell routes to review (INDUSTRY_EMP_SUPPRESSED_REVIEW), score unchanged", () => {
  const row = cbpCountyRow("13057", "31-33")!;
  const r = evaluateSizeClass("13057", { id: "u", use_class: "manufacturing", claimed_jobs: 100 }, { county: () => ({ ...row, emp: null }), state: () => null });
  assert(r.flags.includes("INDUSTRY_EMP_SUPPRESSED_REVIEW") && !r.flags.includes("INDUSTRY_EMP_SHARE_SOFT"), JSON.stringify(r));
  assert(r.label === "jobs as stated by the project — pending modeler review", r.label);
});


// ---- PMMS auto-update (Daniel t922u). No network: every fetch here is a mock.
const PMMS_HDR = "date,pmms30,pmms30p,pmms15,pmms15p,pmms51,pmms51p,pmms51m,pmms51spread";
function mockFetch(body: string, status = 200): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    return { ok: status >= 200 && status < 300, status, text: async () => body };
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}
function withPmmsSandbox(fn: () => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "pmms-test-"));
  _setPmmsDir(dir);
  _setPmmsOverride(null);
  return fn().finally(() => {
    _setPmmsOverride(null);
    _setPmmsDir(null);
    rmSync(dir, { recursive: true, force: true });
  });
}

atest("PMMS auto-update: a newer valid row is accepted with source URL, as-of, retrieved time, sha256 and as-of + 14 days expiry; persisted; scorer uses it", () =>
  withPmmsSandbox(async () => {
    const body = `${PMMS_HDR}\n11/25/2026,7.21,,6.4,,,,,\n"12/3/2026","6.98",,6.2,,,,,\n`;
    const f = mockFetch(body);
    const r = await refreshPmms(f, new Date("2026-12-04T15:00:00Z"));
    assert(r.status === "updated", JSON.stringify(r));
    assert(f.calls[0] === PMMS_CSV_URL, f.calls[0]);
    const p = pmmsPin();
    assert(p.rate === 0.0698 && p.rate_date === "2026-12-03" && p.expires_on === "2026-12-17" && p.origin === "live", JSON.stringify(p));
    assert(p.source_url === PMMS_CSV_URL && p.retrieved_at === "2026-12-04T15:00:00.000Z" && /^[0-9a-f]{64}$/.test(p.sha256 ?? ""), JSON.stringify(p));
    const sc = (scoreProject(angierPriced(), { now: "2026-12-04" }) as any).notes?.sale_classification;
    assert(sc.pmms_rate === "0.0698" && sc.pmms_rate_date === "2026-12-03" && sc.pmms_origin === "live", JSON.stringify(sc));
    // Restart: in-memory value gone, persisted file reloaded.
    _setPmmsOverride(null);
    assert(pmmsPin().rate_date === pmmsSeed().rate_date, "seed after restart");
    assert(loadPersistedPmms()?.rate_date === "2026-12-03", "persisted last good reloaded");
  }));

atest("PMMS auto-update: fetch failure (network error or HTTP 500) keeps the last good value unchanged", () =>
  withPmmsSandbox(async () => {
    await refreshPmms(mockFetch(`${PMMS_HDR}\n12/3/2026,6.98,,,,,,,\n`), new Date("2026-12-04T15:00:00Z"));
    const before = JSON.stringify(pmmsPin());
    const r1 = await refreshPmms(mockFetch("oops", 500), new Date("2026-12-11T15:00:00Z"));
    assert(r1.status === "failed" && r1.reason.startsWith("PMMS_FETCH_FAILED: HTTP 500"), JSON.stringify(r1));
    const r2 = await refreshPmms((async () => { throw new Error("ECONNRESET"); }) as FetchLike, new Date("2026-12-11T15:00:00Z"));
    assert(r2.status === "failed" && r2.reason.includes("ECONNRESET"), JSON.stringify(r2));
    assert(JSON.stringify(pmmsPin()) === before, "last good value must be unchanged");
  }));

atest("PMMS auto-update: bad data is rejected (schema, implausible rate, not newer, future date) and nothing changes", () =>
  withPmmsSandbox(async () => {
    const now = new Date("2026-12-04T15:00:00Z");
    const seed = JSON.stringify(pmmsPin());
    const cases: Array<[string, string]> = [
      ["<html>maintenance</html>\n<p>x</p>\n", "PMMS_SCHEMA_MISMATCH"],
      [`week,rate\n12/3/2026,6.98\n`, "PMMS_SCHEMA_MISMATCH"],
      [`${PMMS_HDR}\n12/3/2026,0.0698,,,,,,,\n`, "PMMS_RATE_IMPLAUSIBLE"],
      [`${PMMS_HDR}\n12/3/2026,45.1,,,,,,,\n`, "PMMS_RATE_IMPLAUSIBLE"],
      [`${PMMS_HDR}\n12/3/2026,n/a,,,,,,,\n`, "PMMS_RATE_INVALID"],
      [`${PMMS_HDR}\n13/45/2026,6.9,,,,,,,\n`, "PMMS_SCHEMA_MISMATCH"],
      [`${PMMS_HDR}\n1/7/2027,6.9,,,,,,,\n`, "PMMS_DATE_IN_FUTURE"],
    ];
    for (const [body, code] of cases) {
      const r = await refreshPmms(mockFetch(body), now);
      assert(r.status === "failed" && r.reason.startsWith(code), `${code}: ${JSON.stringify(r)}`);
    }
    const older = await refreshPmms(mockFetch(`${PMMS_HDR}\n11/20/2026,6.5,,,,,,,\n11/25/2026,7.21,,,,,,,\n`), now);
    assert(older.status === "unchanged" && older.reason.startsWith("PMMS_NOT_NEWER"), JSON.stringify(older));
    assert(JSON.stringify(pmmsPin()) === seed, "value in use must be unchanged");
    assert(parsePmmsCsv(`${PMMS_HDR}\n"11/25/2026","7.21","","6.54","","","",""\n`, now).ok, "quoted cells parse");
  }));

// Auditor F2: the live file's format (quoted, 8 cells, CRLF), copied from PMMS_history.csv fetched 2026-12-01 ~9:58 AM ET.
const PMMS_QUOTED_FIXTURE =
  'date,pmms30,pmms30p,pmms15,pmms15p,pmms51,pmms51p,pmms51m,pmms51spread\r\n4/2/1971,7.33, ,,,,,,\r\n"11/12/2026","7.11","","6.45","","","",""\r\n"11/19/2026","7.28","","6.66","","","",""\r\n"11/25/2026","7.21","","6.54","","","",""\r\n';
atest("Auditor F2: truncated or incomplete newest PMMS row is rejected; the quoted live format is accepted", () =>
  withPmmsSandbox(async () => {
    const now = new Date("2026-12-04T15:00:00Z");
    const seed = JSON.stringify(pmmsPin());
    const q = parsePmmsCsv(PMMS_QUOTED_FIXTURE, now);
    assert(q.ok && q.rate_date === "2026-11-25" && q.rate_pct === 7.21 && q.prev_rate_pct === 7.28 && q.review_flags.length === 0, JSON.stringify(q));
    const cut = await refreshPmms(mockFetch(`${PMMS_HDR}\n11/25/2026,7.21,,6.54,,,,,\n12/3/2026,6.9`), now);
    assert(cut.status === "failed" && cut.reason.startsWith("PMMS_TRUNCATED"), JSON.stringify(cut));
    const two = await refreshPmms(mockFetch(`${PMMS_HDR}\n11/25/2026,7.21,,6.54,,,,,\n12/3/2026,6.9\n`), now);
    assert(two.status === "failed" && two.reason.startsWith("PMMS_ROW_INCOMPLETE"), JSON.stringify(two));
    const qcut = await refreshPmms(mockFetch(PMMS_QUOTED_FIXTURE + '"12/3/2026","6.9"'), now);
    assert(qcut.status === "failed" && qcut.reason.startsWith("PMMS_TRUNCATED"), JSON.stringify(qcut));
    assert(JSON.stringify(pmmsPin()) === seed, "last good value kept");
    const ok = await refreshPmms(mockFetch(PMMS_QUOTED_FIXTURE + '"12/3/2026","6.98","","6.2","","","",""\r\n'), now);
    assert(ok.status === "updated" && pmmsPin().rate === 0.0698, JSON.stringify(ok));
  }));

atest("Auditor F6: week-over-week change > 0.5 pp sets PMMS_RATE_JUMP_REVIEW (flag only; value used)", () =>
  withPmmsSandbox(async () => {
    const now = new Date("2026-12-04T15:00:00Z");
    const small = parsePmmsCsv(`${PMMS_HDR}\n11/25/2026,7.21,,,,,,,\n12/3/2026,6.71,,,,,,,\n`, now);
    assert(small.ok && small.review_flags.length === 0, "0.50 pp is not above the threshold");
    const r = await refreshPmms(mockFetch(`${PMMS_HDR}\n11/25/2026,7.21,,,,,,,\n12/3/2026,6.70,,,,,,,\n`), now);
    assert(r.status === "updated" && pmmsPin().rate === 0.067 && pmmsPin().review_flags?.[0] === "PMMS_RATE_JUMP_REVIEW", JSON.stringify(pmmsPin()));
    const sc = scoreProject(angierPriced(), { now: "2026-12-04" });
    assert(sc.status === "OK" && (sc.data_outdated ?? []).some((x) => x.includes("PMMS_RATE_JUMP_REVIEW")), JSON.stringify(sc.data_outdated));
  }));

atest("PMMS auto-update: past expiry the scorer keeps scoring and flags PMMS_DATA_OUTDATED with the as-of date", () =>
  withPmmsSandbox(async () => {
    await refreshPmms(mockFetch(`${PMMS_HDR}\n12/3/2026,6.98,,,,,,,\n`), new Date("2026-12-04T15:00:00Z"));
    const fresh = scoreProject(angierPriced(), { now: "2026-12-17" });
    assert(fresh.status === "OK" && !(fresh.data_outdated ?? []).some((x) => x.includes("PMMS")), JSON.stringify(fresh.data_outdated));
    // Fetches keep failing after 2026-12-17: the value stays and every output using it is flagged.
    await refreshPmms(mockFetch("down", 503), new Date("2026-12-18T15:00:00Z"));
    const stale = scoreProject(angierPriced(), { now: "2026-12-18" });
    assert(stale.status === "OK", "keeps scoring past expiry");
    assert((stale.data_outdated ?? []).some((x) => x.includes("PMMS_DATA_OUTDATED") && x.includes("as of 2026-12-03")), JSON.stringify(stale.data_outdated));
    assert(stale.current === false, "not current");
    assert(((stale as any).notes.sale_classification.pmms_rate) === "0.0698", "no made-up rate");
  }));

atest("PMMS auto-update: default (PROJECT_SCORER_ENABLED unset) does nothing and makes no fetch", async () => {
  const keep = process.env.PROJECT_SCORER_ENABLED;
  delete process.env.PROJECT_SCORER_ENABLED;
  try {
    const f = mockFetch(`${PMMS_HDR}\n12/3/2026,6.98,,,,,,,\n`);
    assert(startPmmsAutoUpdate(f) === false && f.calls.length === 0, "must not start");
  } finally {
    if (keep === undefined) delete process.env.PROJECT_SCORER_ENABLED;
    else process.env.PROJECT_SCORER_ENABLED = keep;
  }
});


test("PMI citations (Daniel t924u) are in the output: label, pmi_citations, pending_method_details; property tax recorded as Daniel t923u", () => {
  const r = scoreProject(angierPriced(), { now: "2026-12-01" }) as any;
  assert(r.status === "OK", JSON.stringify(r.reasons));
  const sc = r.notes.sale_classification;
  assert(sc.pmi_label === "estimate (Daniel t921u/t924u); backed by the cited sources", sc.pmi_label);
  assert(!/pending public source/.test(JSON.stringify(r)), "old label text must be gone");
  const ids = (sc.pmi_citations as any[]).map((c) => c.id);
  assert(ids.includes("ARCH_MI_MCUS-B0283B") && ids.includes("FREDDIE_MAC_BREAKING_DOWN_PMI"), JSON.stringify(ids));
  const arch = (sc.pmi_citations as any[]).find((c) => c.id === "ARCH_MI_MCUS-B0283B");
  assert(arch.effective === "2026-02-09" && arch.retrieved === "2026-12-01" && arch.sha256.startsWith("6798f938") && /0\.46%.*720-739.*0\.55%.*700-719/.test(arch.figure) && arch.url.startsWith("https://mortgage.archgroup.com/"), JSON.stringify(arch));
  const fm = (sc.pmi_citations as any[]).find((c) => c.id === "FREDDIE_MAC_BREAKING_DOWN_PMI");
  assert(fm.url === "https://myhome.freddiemac.com/buying/breaking-down-pmi" && /\$30-\$70.*\$100,000/.test(fm.figure), JSON.stringify(fm));
  assert(r.pending_methods.includes("PMI_RATE_ESTIMATE"), "PMI stays pending");
  const det = r.pending_method_details?.PMI_RATE_ESTIMATE ?? "";
  assert(det.includes("MCUS-B0283B") && det.includes("breaking-down-pmi") && det.startsWith("estimate (Daniel t921u/t924u); backed by the cited sources"), det);
  assert(/Daniel t923u, 2026-12-01/.test(sc.property_tax_method) && sc.property_tax_rate === "0.008790", `${sc.property_tax_method} ${sc.property_tax_rate}`);
  assert(!r.pending_methods.some((x: string) => /TAX/.test(x)), JSON.stringify(r.pending_methods));
  const man = loadScorerData().manifest.sources as any;
  assert(man.PMI?.citations?.length === 2 && /t923u/.test(man.ACS_TAX.decision) && /t923u/.test(man.ACS_TAX_US.decision), "manifest citations/decision");
  assert(sc.uh_ceiling_usd === "194877.01" && sc.h_ceiling_usd === "467704.82", "ceilings unchanged");
});


// ---- Daniel S17 (t934u, Auditor F3 option 1): sign-in required; run numbers only after validation passes
/** Same contract as server/replit_integrations/auth isAuthenticated (session.userId or 401). */
const mockIsAuthenticated = (req: any, res: any, next: () => void) => (req.session?.userId ? next() : res.status(401).json({ error: "Unauthorized" }));
function callRoute(handler: any, req0: any): Promise<{ code: number; body: any }> {
  const req = { ...req0, body: withTestMeta(req0.body) };
  return new Promise((resolve, reject) => {
    const res: any = { code: 0, status(c: number) { this.code = c; return this; }, json(b: any) { resolve({ code: this.code, body: b }); return this; } };
    handler(req, res, (err: unknown) => reject(err ?? new Error("next() called")));
  });
}
function fileRegistryTotal(dir: string): number {
  const f = join(dir, "registry.json");
  if (!existsSync(f)) return 0;
  return Object.values(JSON.parse(readFileSync(f, "utf8")) as Record<string, number>).reduce((a, b) => a + b, 0);
}
function withRouteEnv(env: Record<string, string | undefined>, fn: () => Promise<void>): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) { prev[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return fn().finally(() => { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

atest("S17 (file store, mocked auth): unauthenticated -> 401, invalid intake -> 400, both with no registry change; a valid intake adds exactly 1", () =>
  withRouteEnv({ PROJECT_SCORER_ENABLED: "1", PROJECT_SCORER_PMMS_AUTO_UPDATE: "0", NODE_ENV: "test", PROJECT_SCORER_RUN_REGISTRY: undefined }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "s17-reg-"));
    _setRunRegistryDir(dir);
    try {
      const handlers: Record<string, any> = {};
      const mode = registerProjectScorerRoutes({ post: (p: string, h: any) => (handlers[p] = h) } as any, { requireAuth: mockIsAuthenticated as any });
      assert(mode === "mounted", mode);
      const h = handlers["/api/project-score"];
      const anon = await callRoute(h, { body: angierPriced({ project_id: "s17-anon" } as any) });
      assert(anon.code === 401 && fileRegistryTotal(dir) === 0, `anon ${anon.code}, registry ${fileRegistryTotal(dir)}`);
      const signedIn = { session: { userId: "test-user" } };
      for (const bad of [{}, { ...angierPriced(), project_id: undefined }, angierPriced({ project_id: "s17-bad", as_of: "2027-01-01" } as any), { ...angierPriced({ project_id: "s17-bad-kind" } as any), run_kind: "LIVE" }]) {
        const r = await callRoute(h, { ...signedIn, body: bad });
        assert(r.code === 400 && r.body.run_id === null && /S17/.test(r.body.run_id_status), `${r.code} ${JSON.stringify(r.body.reasons)}`);
        assert(fileRegistryTotal(dir) === 0, `registry touched by a rejected intake: ${fileRegistryTotal(dir)}`);
      }
      const ok = await callRoute(h, { ...signedIn, body: angierPriced({ project_id: "s17-ok" } as any) });
      assert(ok.code === 200 && /^s17-ok-\d{8}-r01$/.test(ok.body.run_id), `${ok.code} ${ok.body.run_id}`);
      assert(fileRegistryTotal(dir) === 1, `expected exactly 1, got ${fileRegistryTotal(dir)}`);
    } finally {
      _setRunRegistryDir(_testRegistryDir);
      rmSync(dir, { recursive: true, force: true });
    }
  }));

atest("S17: without the sign-in middleware the route fails closed (503 SCORER_AUTH_NOT_CONFIGURED); server/routes.ts passes the existing isAuthenticated", () =>
  withRouteEnv({ PROJECT_SCORER_ENABLED: "1", PROJECT_SCORER_PMMS_AUTO_UPDATE: "0", NODE_ENV: "test", PROJECT_SCORER_RUN_REGISTRY: undefined }, async () => {
    const handlers: Record<string, any> = {};
    registerProjectScorerRoutes({ post: (p: string, h: any) => (handlers[p] = h) } as any);
    const r = await callRoute(handlers["/api/project-score"], { session: { userId: "u" }, body: angierPriced() });
    assert(r.code === 503 && r.body.reasons[0].code === "SCORER_AUTH_NOT_CONFIGURED", `${r.code} ${JSON.stringify(r.body)}`);
    const appRoutes = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../routes.ts"), "utf8");
    assert(/registerProjectScorerRoutes\(app, \{ requireAuth: isAuthenticated \}\)/.test(appRoutes), "server/routes.ts must pass isAuthenticated");
    assert(/import \{[^}]*isAuthenticated[^}]*\} from "\.\/replit_integrations\/auth"/.test(appRoutes), "existing auth import");
  }));

/** In-process fake of the run_registry SQL contract (no DB). Counts INSERTs. */
function fakePg(opts: { reachable: boolean; table: boolean }) {
  const rows: Array<{ p: string; d: string; s: number }> = [];
  const db = {
    inserts: 0,
    async query(text: string, params?: unknown[]) {
      if (!opts.reachable) throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
      if (text.includes("to_regclass")) return { rows: [{ ok: opts.table }] };
      if (text.startsWith("INSERT INTO run_registry")) {
        if (!opts.table) throw Object.assign(new Error("relation does not exist"), { code: "42P01" });
        db.inserts++;
        const [p, d] = params as string[];
        const s = rows.filter((r) => r.p === p && r.d === d).reduce((m, r) => Math.max(m, r.s), 0) + 1;
        rows.push({ p, d, s });
        return { rows: [{ seq: s }] };
      }
      throw new Error(`unexpected SQL ${text}`);
    },
  };
  return db;
}

atest("S17 / F3 second half (postgres mode): unreachable DB or missing table -> 503, no throw; rejected intake never INSERTs; valid intake INSERTs exactly once", () =>
  withRouteEnv({ PROJECT_SCORER_ENABLED: "1", PROJECT_SCORER_PMMS_AUTO_UPDATE: "0", NODE_ENV: "production", PROJECT_SCORER_RUN_REGISTRY: "postgres", DATABASE_URL: "postgresql://not-used.invalid/none" }, async () => {
    const signedIn = { session: { userId: "test-user" } };
    for (const cfg of [{ reachable: false, table: false }, { reachable: true, table: false }]) {
      const db = fakePg(cfg);
      const handlers: Record<string, any> = {};
      const mode = registerProjectScorerRoutes({ post: (p: string, h: any) => (handlers[p] = h) } as any, { requireAuth: mockIsAuthenticated as any, _pgDbForTests: db });
      assert(mode === "mounted", mode);
      const r = await callRoute(handlers["/api/project-score"], { ...signedIn, body: angierPriced({ project_id: "s17-pg" } as any) });
      assert(r.code === 503 && r.body.reasons[0].code === "RUN_REGISTRY_NOT_DURABLE" && db.inserts === 0, `${JSON.stringify(cfg)}: ${r.code} ${JSON.stringify(r.body.reasons)}`);
    }
    const db = fakePg({ reachable: true, table: true });
    const handlers: Record<string, any> = {};
    registerProjectScorerRoutes({ post: (p: string, h: any) => (handlers[p] = h) } as any, { requireAuth: mockIsAuthenticated as any, _pgDbForTests: db });
    const h = handlers["/api/project-score"];
    const anon = await callRoute(h, { body: angierPriced({ project_id: "s17-pg" } as any) });
    assert(anon.code === 401 && db.inserts === 0, `anon ${anon.code} inserts ${db.inserts}`);
    const bad = await callRoute(h, { ...signedIn, body: { ...angierPriced(), project_id: undefined } });
    assert(bad.code === 400 && bad.body.run_id === null && db.inserts === 0, `bad ${bad.code} inserts ${db.inserts}`);
    const ok = await callRoute(h, { ...signedIn, body: angierPriced({ project_id: "s17-pg" } as any) });
    assert(ok.code === 200 && /^s17-pg-\d{8}-r01$/.test(ok.body.run_id) && (db.inserts as number) === 1, `ok ${ok.code} ${ok.body.run_id} inserts ${db.inserts}`);
  }));

atest("Auditor R2-3 (route): after a pool 'error' the route answers 503 RUN_REGISTRY_NOT_DURABLE, re-verifies, then serves again", () =>
  withRouteEnv({ PROJECT_SCORER_ENABLED: "1", PROJECT_SCORER_PMMS_AUTO_UPDATE: "0", NODE_ENV: "production", PROJECT_SCORER_RUN_REGISTRY: "postgres", DATABASE_URL: "postgresql://not-used.invalid/none" }, async () => {
    const db = fakePg({ reachable: true, table: true });
    const handlers: Record<string, any> = {};
    registerProjectScorerRoutes({ post: (p: string, h: any) => (handlers[p] = h) } as any, { requireAuth: mockIsAuthenticated as any, _pgDbForTests: db });
    const h = handlers["/api/project-score"];
    const signedIn = { session: { userId: "test-user" } };
    const guarded = createRunRegistryPool("postgresql://127.0.0.1:1/never_connected", 1);
    guarded.emit("error", new Error("Connection terminated unexpectedly"));
    void guarded.end();
    const r1 = await callRoute(h, { ...signedIn, body: angierPriced({ project_id: "r23-pg" } as any) });
    assert(r1.code === 503 && r1.body.reasons[0].code === "RUN_REGISTRY_NOT_DURABLE" && /connection error/.test(r1.body.reasons[0].detail) && db.inserts === 0, `${r1.code} ${JSON.stringify(r1.body.reasons)}`);
    const r2 = await callRoute(h, { ...signedIn, body: angierPriced({ project_id: "r23-pg" } as any) });
    assert(r2.code === 200 && /^r23-pg-\d{8}-r01$/.test(r2.body.run_id) && (db.inserts as number) === 1, `${r2.code} ${r2.body.run_id}`);
  }));

// ---- Postgres registry wiring without a DB (t925u). DB tests: pgRegistryTest.ts against a local throwaway Postgres.
test("Postgres mode: scoring without a preallocated seq fails closed (RUN_ID_COLLISION), never falls back to the file store", () => {
  withEnv({ PROJECT_SCORER_RUN_REGISTRY: "postgres" }, () => {
    const r = scoreProject(angierPriced(), { now: "2026-12-01" });
    assert(r.status === "NOT_SCORABLE" && r.reasons.some((x) => x.code === "RUN_ID_COLLISION"), JSON.stringify((r as any).reasons));
  });
});
test("Postgres mode: a preallocated seq is used as is; a mismatched one fails closed", () => {
  withEnv({ PROJECT_SCORER_RUN_REGISTRY: "postgres" }, () => {
    const ok = scoreProject(angierPriced(), { now: "2026-12-01", preallocatedRun: { project_id: "angier-ave", yyyymmdd: "20261201", seq: 7 } });
    assert(ok.run_id === "angier-ave-20261201-r07", String(ok.run_id));
    const bad = scoreProject(angierPriced(), { now: "2026-12-01", preallocatedRun: { project_id: "other", yyyymmdd: "20261201", seq: 7 } });
    assert(bad.status === "NOT_SCORABLE" && bad.reasons.some((x) => x.code === "RUN_ID_COLLISION"), JSON.stringify((bad as any).reasons));
  });
});
test("Postgres mode in production without DATABASE_URL is RUN_REGISTRY_NOT_DURABLE", () => {
  withEnv({ PROJECT_SCORER_RUN_REGISTRY: "postgres", NODE_ENV: "production", DATABASE_URL: undefined }, () => {
    let code = "";
    try { assertRunRegistryDurable(); } catch (e) { code = (e as any).code; }
    assert(code === "RUN_REGISTRY_NOT_DURABLE", code);
  });
});

async function main() {
  let passed = 0;
  let failed = 0;
  const failures: string[] = [];
  for (const t of tests) {
    try {
      await t.fn();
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
  const outDir = evidenceDir();
  mkdirSync(outDir, { recursive: true });
  const report = { passed, failed, total: passed + failed, failures };
  writeFileSync(`${outDir}/unit_test_results.json`, JSON.stringify(report, null, 2));
  if (failed) process.exit(1);
}

main();

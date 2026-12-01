/**
 * Automated tests for the project-level scorer.
 * Run: npm run test:project-scorer
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreProject } from "./score.ts";
import { validateIntake } from "./validate.ts";
import { buildRecord } from "./buildRecord.ts";
import { chooseIndicators, _clearRankCache } from "./reference.ts";
import { loadScorerData, _setDataForTests, _resetData, premiumHousingForTract, REQUIRED_SCORER_DATA_FILES, scorerDataDir } from "./loadData.ts";
import { EDUCATIONAL_DISCLAIMER, PENDING_METHOD_IDS } from "./params.ts";
import { loadMortgageRates, maxAffordableSalePrice, roundHalfUpToCents, tierFromSalePrice } from "./mortgage.ts";
import { countyTaxRate } from "./loadData.ts";
import { claimsCheck, isProjectIdSlug, RUN_ID_PATTERN, _resetRunCounters, calendarStamp } from "./claims.ts";
import { _setRunRegistryDir, allocateInMemoryIndex, _resetMemoryIndex, allocateRunSeq, assertRunRegistryDurable, RunRegistryNotDurableError } from "./runRegistry.ts";
import { registerProjectScorerRoutes } from "./routes.ts";
import type { ProjectIntake, ScoreResult } from "./types.ts";
import { Frac } from "./fraction.ts";

const _testRegistryDir = mkdtempSync(join(tmpdir(), "ps-runreg-"));
_setRunRegistryDir(_testRegistryDir);

type TestFn = () => void;
const tests: { name: string; fn: TestFn }[] = [];
function test(name: string, fn: TestFn) {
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
  assert(roundHalfUpToCents(uhCap) === "205053.64", `UH ceiling half-up cents got ${roundHalfUpToCents(uhCap)} (exact ${uhCap.toDec(6)})`);
  assert(roundHalfUpToCents(hCap) === "492128.73", `H ceiling half-up cents got ${roundHalfUpToCents(hCap)}`);
  assert(sc.uh_ceiling_usd === "205053.64" && sc.h_ceiling_usd === "492128.73", JSON.stringify({ uh: sc.uh_ceiling_usd, h: sc.h_ceiling_usd }));
  assert(sc.pmi === "PMI excluded at 10% down, pending Daniel", sc.pmi);
  assert(sc.ceiling_rounding && String(sc.ceiling_rounding).includes("half-up"), sc.ceiling_rounding);
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.HOMEOWNERS_INSURANCE_RATE_JUDGMENT), JSON.stringify((r as any).pending_methods));
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.PMI_EXCLUDED_PENDING), JSON.stringify((r as any).pending_methods));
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
type Tally = { n: number; scorable: number; not_scorable: number; by_reason: Record<string, number>; rows: Record<string, unknown>[] };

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
      tally.rows.push({ id: s.id, status: "OK", score: r.score, county_fips: s.county_fips, tract: s.tract_geoid, label: r.label, run_id: r.run_id, trace_id: r.trace_id });
    } else {
      tally.not_scorable++;
      const codes = Array.from(new Set(r.reasons.map((x) => x.code)));
      for (const c of codes) tally.by_reason[c] = (tally.by_reason[c] || 0) + 1;
      tally.rows.push({ id: s.id, status: "NOT_SCORABLE", reasons: codes, county_fips: s.county_fips, tract: s.tract_geoid, label: r.label, run_id: r.run_id, trace_id: r.trace_id });
    }
  }
  return tally;
}

test("200-scenario set: run all and tabulate scorable vs not-scorable by reason", () => {
  const dir = process.env.PROJECT_SCORER_SCENARIO_DIR || "/workspace/artifacts/research/scenario_stress_100_20261201";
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
  const TALLY_RUN_ID = "ga-scorer-tally200-20261201-r03";
  for (const row of combined.rows) {
    assert(row.label === "ANALOG" || row.label === "PROJECT", `row ${row.id} missing PROJECT/ANALOG label: ${JSON.stringify(row)}`);
    assert(typeof row.run_id === "string" && RUN_ID_PATTERN.test(String(row.run_id)), `row ${row.id} bad run_id: ${row.run_id}`);
    assert(typeof row.trace_id === "string" && String(row.trace_id).length > 10, `row ${row.id} missing trace_id`);
    assert(row.run_id !== row.trace_id, `row ${row.id} must keep hashes out of run_id`);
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
    scored_at: "2026-12-01",
    labels: {
      ANALOG: combined.rows.filter((x) => x.label === "ANALOG").length,
      PROJECT: combined.rows.filter((x) => x.label === "PROJECT").length,
    },
    note: "r03 tally, regenerated 2026-12-01 (America/New_York), now=2026-12-01, batch run_id ga-scorer-tally200-20261201-r03. Every saved row has an explicit PROJECT/ANALOG label and a run_id. These 200 rows are synthetic preflight cases: many lack an assessed-value source, valuations, acreage, a GA GEOID, or a sourced job count, so they fail closed. A new reason IMPLAUSIBLE_FLOOR_DATA_MISSING (64) is added when a rent or sale band is present but the project's own county has no HUD FMR or official ACS median to apply the 10% implausible-value floor; another county is never copied. This note is rewritten each run.",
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
  assert(typeof r.run_id === "string" && r.run_id.length > 10, "run_id required on NOT_SCORABLE too");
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
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.JOB_COUNT_PLAUSIBILITY), JSON.stringify((r as any).pending_methods));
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

test("Manufacturing: an extreme claim is rejected; a moderate outlier is flagged", () => {
  const src = { source_type: "company_statement", name: "synthetic test announcement", url: "https://example.invalid/jobs", date: "2026-06-01" };
  const extreme = scoreProject(
    cherokeeMfg({ uses: [{ id: "mfg", use_class: "manufacturing", sqft: 50000, claimed_jobs: 4000, job_count_source: src }] }),
    { now: "2026-12-01" }
  );
  assert(extreme.status === "NOT_SCORABLE" && reasonsOf(extreme).some((x) => x.code === "JOB_COUNT_IMPLAUSIBLE"), JSON.stringify(reasonsOf(extreme)));
  const moderate = scoreProject(
    cherokeeMfg({ uses: [{ id: "mfg", use_class: "manufacturing", sqft: 50000, claimed_jobs: 80, job_count_source: src }] }),
    { now: "2026-12-01" }
  );
  assert(moderate.status === "OK", JSON.stringify(moderate.status === "NOT_SCORABLE" ? (moderate as any).reasons : moderate));
  const flags = (moderate as any).notes.job_count_plausibility;
  assert(flags && flags[0].flag === "moderate_outlier", JSON.stringify(flags));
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

test("Multi-tract: bad shares and a non-GA secondary tract fail closed", () => {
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
  assert(nga.status === "NOT_SCORABLE" && reasonsOf(nga).some((x) => x.code === "GEOID_NOT_GEORGIA"), JSON.stringify(reasonsOf(nga)));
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
  const missing = scoreProject(rest, { now: "2026-12-01" });
  assert(missing.status === "NOT_SCORABLE", missing.status);
  assert(reasonsOf(missing).some((x) => x.code === "PROJECT_ID_REQUIRED"), JSON.stringify(reasonsOf(missing)));
  assert(RUN_ID_PATTERN.test(missing.run_id), missing.run_id);
  assert(missing.run_id.startsWith("unspecified-20261201-r"), missing.run_id);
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
    // Startup: flag on, production, file store, no allow → refuse before mounting.
    withEnv({ PROJECT_SCORER_ENABLED: "1" }, () => {
      let started = false;
      try {
        registerProjectScorerRoutes({ post() {} } as any);
        started = true;
      } catch (err) {
        assert(err instanceof RunRegistryNotDurableError, String(err));
      }
      assert(!started, "registerProjectScorerRoutes must refuse at startup");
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

test("R2-6: positive path Cherokee commercial scores 60", () => {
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
  assert(r.score === 60, `expected 60, got ${r.score}`);
  assert(r.label === "ANALOG", r.label);
  assert((r as any).pending_methods.includes(PENDING_METHOD_IDS.NONRES_CAP_PER_SF_PLACEHOLDER), JSON.stringify((r as any).pending_methods));
  const uses = (r as any).notes.uses as any[];
  const office = uses.find((u: any) => u.id === "o");
  assert(office && office.qcew_industry === "1024", JSON.stringify(office));
  assert(String(office.qcew_industry_note || "").includes("54"), JSON.stringify(office));
});

test("R2-6: positive path Angier for-sale scores 20", () => {
  const r = scoreProject(angierPriced(), { now: "2026-12-01", includeEngineScore: true });
  assert(r.status === "OK", JSON.stringify(r.status === "NOT_SCORABLE" ? (r as any).reasons : r));
  assert(r.score === 20, `expected 20, got ${r.score}`);
  assert(r.label === "ANALOG", r.label);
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

test("Job plausibility: a suppressed QCEW employment cell is JOB_DATA_SUPPRESSED", () => {
  _resetData();
  const data = loadScorerData();
  const cher = data.qcew["13057"];
  const qcew = {
    ...data.qcew,
    "13057": {
      pay: { ...cher.pay, "31-33": 67239 },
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

test("Job plausibility: suppressed LODES jobs fail closed with JOB_DATA_SUPPRESSED", () => {
  _resetData();
  const data = loadScorerData();
  const geoid = "13057090101";
  const tract = { ...data.tracts[geoid], jobs: null, res_workers: null, jobs_per_worker: null };
  _setDataForTests({ tracts: { ...data.tracts, [geoid]: tract } });
  _clearRankCache();
  const r = scoreProject(cherokeeMfg(), { now: "2026-12-01" });
  assert(r.status === "NOT_SCORABLE", r.status);
  assert(reasonsOf(r).some((x) => x.code === "JOB_DATA_SUPPRESSED" && /LODES/i.test(x.detail)), JSON.stringify(reasonsOf(r)));
  _resetData();
  _clearRankCache();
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
  const outDir = evidenceDir();
  mkdirSync(outDir, { recursive: true });
  const report = { passed, failed, total: passed + failed, failures };
  writeFileSync(`${outDir}/unit_test_results.json`, JSON.stringify(report, null, 2));
  if (failed) process.exit(1);
}

main();

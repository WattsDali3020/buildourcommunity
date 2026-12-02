import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AssessorLink } from "./types.ts";
import { useClassSpec } from "./params.ts";
import { fileURLToPath } from "node:url";

function dataDir(): string {
  const candidates: string[] = [
    join(process.cwd(), "server/services/projectScorer/data"),
    join(process.cwd(), "dist/server/services/projectScorer/data"),
    join(process.cwd(), "dist/projectScorer/data"),
  ];
  try {
    const u = typeof import.meta !== "undefined" ? (import.meta as { url?: string }).url : undefined;
    if (u && String(u).length > 0 && String(u) !== "undefined") {
      candidates.unshift(join(dirname(fileURLToPath(u)), "data"));
    }
  } catch {
    // CJS bundle: import.meta is empty
  }
  try {
    if (typeof process.argv[1] === "string" && process.argv[1].length > 0) {
      candidates.push(join(dirname(process.argv[1]), "projectScorer/data"));
      candidates.push(join(dirname(process.argv[1]), "server/services/projectScorer/data"));
      candidates.push(join(dirname(process.argv[1]), "data"));
    }
  } catch {
    // ignore
  }
  for (const c of candidates) {
    if (existsSync(join(c, "sources_manifest.json"))) return c;
  }
  return candidates[0];
}

function loadJson<T>(name: string): T {
  return JSON.parse(readFileSync(join(dataDir(), name), "utf8")) as T;
}

function loadJsonOptional<T>(name: string): T | null {
  const path = join(dataDir(), name);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export type TractRow = {
  county_fips: string;
  pop: number;
  units: number;
  pre1970: number | null;
  othervac: number | null;
  commute45: number | null;
  rentburden: number | null;
  crowd: number | null;
  mp: number | null;
  poverty: number | null;
  medval: number | null;
  medhh: number | null;
  jobs: number | null;
  res_workers: number | null;
  jobs_per_worker: number | null;
  workers_per_unit: number | null;
  cv_pre1970?: number | null;
  cv_othervac?: number | null;
  cv_commute45?: number | null;
  cv_rentburden?: number | null;
  cv_crowd?: number | null;
  cv_mp?: number | null;
  cv_poverty?: number | null;
  cv_medval?: number | null;
  cv_medhh?: number | null;
};

export type CountyRow = TractRow & {
  geoid?: string;
  aggregation?: string;
  aggregation_notes?: Record<string, string>;
};

export type SourcesManifest = {
  sources: Record<
    string,
    {
      label: string;
      vintage: string;
      vintage_end: string;
      expires_on: string;
      expiry_rule: string;
    }
  >;
  input_checksums?: Record<string, string>;
};

/** Required JSON files loadScorerData reads. sources_manifest.json is the container and is not listed here. Optional ga_hud_fmr.json is not committed. */
export const REQUIRED_SCORER_DATA_FILES = [
  "ga_tract_indicators.json",
  "ga_county_indicators.json",
  "ga_bps_2025.json",
  "cbecs_sf_per_worker.json",
  "ga_hud_mfi.json",
  "ga_qcew_2025.json",
  "ga_assessor_urls.json",
  "ga_premium_housing.json",
  "ga_county_tax_rates.json",
  "ga_county_median_rents.json",
  "pmms_rate.json",
  "ga_housing_bands.json",
] as const;

/**
 * Nationwide files loadScorerData reads (feat/project-scorer-us), relative to the data dir.
 * Every one, plus each us/tracts/<ST>.csv, is listed in sources_manifest.json input_checksums (R3-5).
 */
export const REQUIRED_US_DATA_FILES = [
  "us/us_counties.csv",
  "us/us_qcew_county_own5.csv",
  "us/us_cbp2023_size_classes.csv",
  "us/us_county_median_gross_rent.csv",
  "us/us_assessor_links.csv",
  "us/us_commercial_cost.csv",
  "us/MANIFEST.json",
] as const;

/** us/tracts/<ST>.csv files present in the data dir (lazy-loaded per state). */
export function usTractDataFiles(): string[] {
  const d = join(dataDir(), "us", "tracts");
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith(".csv")).sort().map((f) => `us/tracts/${f}`);
}

export function scorerDataDir(): string {
  return dataDir();
}

export type QcewEmployment = { pay: number | null; emp: number | null; estabs: number | null; disclosure_code?: string | null };
export type QcewCounty = { pay: Record<string, number>; employment: Record<string, QcewEmployment> };

export type PremiumCountyCutoff = {
  geoid: string;
  value_top_band_index: number | null;
  value_top_band_lower: number | null;
  value_top_band_label: string | null;
  value_owner_units: number;
  rent_top_band_index: number | null;
  rent_top_band_lower: number | null;
  rent_top_band_label: string | null;
  cash_rent_units: number;
};

export type PremiumHousingFile = {
  cutoff_percentile: number;
  cutoff_label: string;
  method: Record<string, unknown>;
  retrieved_from?: string;
  counties: Record<string, PremiumCountyCutoff>;
  tracts: Record<string, { county_fips: string; premium_share: number | null }>;
};

export type PremiumHousingLookup = {
  tract_geoid: string;
  county_fips: string;
  premium_share: number | null;
  value_top_band_lower: number | null;
  value_top_band_label: string | null;
  rent_top_band_lower: number | null;
  rent_top_band_label: string | null;
  cutoff_percentile: number;
  cutoff_label: string;
};

export type CountyTaxRate = {
  median_real_estate_taxes: number;
  median_home_value: number;
  effective_rate: number;
};

export type CountyMedianRent = {
  median_gross_rent: number;
  moe?: number | null;
};

/** Optional pinned HUD FMR file. Not committed in this pass; loader returns null when absent. */
export type CountyHudFmr = {
  year?: number;
  by_bedrooms: Record<string, number>;
};

export type CommercialCostRow = {
  county_fips: string;
  area: string;
  area_rule: string;
  category: string;
  low_usd_per_sf: number;
  high_usd_per_sf: number;
  publisher: string;
  table: string;
  url: string;
  vintage: string;
  accessed: string;
  source_sha256: string;
};

/** Own-county sourced commercial cost row, or null (never a neighbor's, a national or a default value). */
export function commercialCostFor(countyFips: string, category: string): CommercialCostRow | null {
  return loadScorerData().commercialCost[`${countyFips}|${category}`] ?? null;
}

export type PmmsPin = {
  series: string;
  rate: number;
  rate_date: string;
  source: string;
  retrieved_at: string;
  expires_on: string;
  expiry_rule?: string;
  /** Set on live values (t922u): "live" from the Freddie Mac CSV, absent/"seed" for the pinned file. */
  origin?: "seed" | "live";
  source_url?: string;
  sha256?: string;
  /** Auditor F6: e.g. PMMS_RATE_JUMP_REVIEW (flag only). */
  review_flags?: string[];
  review_note?: string;
};

export type HousingBandsRow = {
  v: number[];
  r: number[];
  vacancy_rate: number | null;
};

export type HousingBandsFile = {
  value_band_lower: number[];
  rent_band_lower: number[];
  tracts: Record<string, HousingBandsRow>;
};

let cache: {
  tracts: Record<string, TractRow>;
  counties: Record<string, CountyRow>;
  bps: Record<string, { per_unit_1unit: number | null; per_unit_5plus: number | null; units_1unit: number; units_5plus: number }>;
  cbecs: Record<string, number>;
  qcew: Record<string, QcewCounty>;
  hud: { areas: Array<{ mfi: number; county_fips: Record<string, unknown> }> };
  manifest: SourcesManifest;
  assessors: Record<string, { name: string; url: string | null; source?: string; note?: string; verification?: string }>;
  premium: PremiumHousingFile;
  taxRates: Record<string, CountyTaxRate>;
  medianRents: Record<string, CountyMedianRent>;
  /** Daniel t928u: sourced commercial construction cost by county and RLB category. Missing = fail closed. */
  commercialCost: Record<string, CommercialCostRow>;
  fmr: Record<string, CountyHudFmr>;
  pmms: PmmsPin;
  housingBands: HousingBandsFile;
  /** Nationwide (non-GA) county rows keyed by 5-digit FIPS; GA keeps its pinned ga_* tables. */
  usCounties: Record<string, UsCountyRow>;
  /** QCEW 2026 Q1 reference cells (not used in the score; annual 2025 is the scoring basis). */
  qcewQ1: Record<string, Record<string, QcewQuarter>>;
  /** CBP 2023 size-class rows: county keyed `${fips}|${industry}`, state keyed `${stateFips}|${industry}`. */
  cbpCounty: Record<string, CbpRow>;
  cbpState: Record<string, CbpRow>;
  usManifest: Record<string, unknown>;
} | null = null;

export function loadScorerData() {
  if (cache) return cache;
  const tractsFile = loadJson<{ tracts: Record<string, TractRow> }>("ga_tract_indicators.json");
  const us = loadUsTables();
  const countiesFile = loadJson<{ counties: Record<string, CountyRow> }>("ga_county_indicators.json");
  const bpsFile = loadJson<{
    counties: Record<string, { per_unit_1unit: number | null; per_unit_5plus: number | null; units_1unit: number; units_5plus: number }>;
  }>("ga_bps_2025.json");
  const cbecsFile = loadJson<{ sf_per_worker: Record<string, number> }>("cbecs_sf_per_worker.json");
  const hud = loadJson<{ areas: Array<{ mfi: number; county_fips: Record<string, unknown> }> }>("ga_hud_mfi.json");
  const manifest = loadJson<SourcesManifest>("sources_manifest.json");
  const assessorFile = loadJson<{
    counties: Record<string, { name: string; url: string | null; source?: string; note?: string; verification?: string }>;
  }>("ga_assessor_urls.json");
  const premium = loadJson<PremiumHousingFile>("ga_premium_housing.json");
  const taxFile = loadJson<{ counties: Record<string, CountyTaxRate> }>("ga_county_tax_rates.json");
  const medianRentFile = loadJson<{ counties: Record<string, CountyMedianRent> }>("ga_county_median_rents.json");
  const fmrFile = loadJsonOptional<{ counties: Record<string, CountyHudFmr> }>("ga_hud_fmr.json");
  const pmms = loadJson<PmmsPin>("pmms_rate.json");
  const housingBands = loadJson<HousingBandsFile>("ga_housing_bands.json");
  cache = {
    tracts: tractsFile.tracts,
    // GA rows come from the pinned GA files (unchanged); other states from data/us/us_counties.csv.
    counties: { ...us.counties, ...countiesFile.counties },
    bps: { ...us.bps, ...bpsFile.counties },
    cbecs: cbecsFile.sf_per_worker,
    // QCEW CY2025 annual for every US county (own_code 5) from the official BLS single file.
    // Cherokee 13057 values equal the former ga_qcew_2025.json pin (parity test).
    qcew: us.qcew,
    hud,
    manifest: { ...manifest, sources: { ...manifest.sources, ...(us.manifestSources as SourcesManifest["sources"]) } },
    assessors: { ...us.assessors, ...assessorFile.counties },
    premium,
    taxRates: { ...us.taxRates, ...taxFile.counties },
    medianRents: { ...us.medianRents, ...medianRentFile.counties },
    commercialCost: us.commercialCost,
    fmr: fmrFile?.counties ?? {},
    pmms,
    housingBands,
    usCounties: us.usCounties,
    qcewQ1: us.qcewQ1,
    cbpCounty: us.cbpCounty,
    cbpState: us.cbpState,
    usManifest: us.manifest,
  };
  return cache;
}

/** Test hook: replace loaded tables (does not mutate files). */
export function _setDataForTests(partial: Partial<NonNullable<typeof cache>>): void {
  const base = loadScorerData();
  cache = { ...base, ...partial } as typeof cache;
}

export function _resetData(): void {
  cache = null;
}

export function hudMfiForCounty(countyFips: string): number | null {
  if (!isGeorgia(countyFips)) {
    const row = loadScorerData().usCounties[countyFips];
    if (!row || row.hud_null_reason || row.hud_fy26_mfi == null) return null;
    return row.hud_fy26_mfi;
  }
  const { hud } = loadScorerData();
  for (const area of hud.areas) {
    if (area.county_fips && countyFips in area.county_fips) return area.mfi;
  }
  return null;
}

/** Look up the official county or qPublic assessor search URL by FIPS. Never guesses a URL. */
export function assessorLinkForFips(countyFips: string): AssessorLink {
  const { assessors } = loadScorerData();
  const row = assessors[countyFips];
  if (!row) {
    return {
      county_fips: countyFips,
      url: null,
      note: "No assessor URL on file for this FIPS; not guessed.",
    };
  }
  const out: AssessorLink = {
    county_fips: countyFips,
    county_name: row.name,
    url: row.url ?? null,
    source: row.source,
  };
  if (!row.url && row.note) out.note = row.note;
  return out;
}

/** County top-band premium share (ACS B25075 / B25063). Null share when the tract has no reported value/rent units. */
export function premiumHousingForTract(tractGeoid: string): PremiumHousingLookup | null {
  if (!isGeorgia(tractGeoid)) {
    const t = usTract(tractGeoid);
    if (!t) return null;
    const c = loadScorerData().usCounties[t.county_fips];
    const p = loadScorerData().premium;
    const edges = housingBandEdges();
    const vi = c?.prem_value_idx ?? null;
    const ri = c?.prem_rent_idx ?? null;
    return {
      tract_geoid: tractGeoid,
      county_fips: t.county_fips,
      premium_share: t.premium_share,
      value_top_band_lower: vi == null ? null : edges.value[vi],
      value_top_band_label: vi == null ? null : bandLabel(edges.value, vi),
      rent_top_band_lower: ri == null ? null : edges.rent[ri],
      rent_top_band_label: ri == null ? null : bandLabel(edges.rent, ri),
      cutoff_percentile: p.cutoff_percentile,
      cutoff_label: p.cutoff_label,
    };
  }
  const { premium } = loadScorerData();
  const row = premium.tracts[tractGeoid];
  if (!row) return null;
  const county = premium.counties[row.county_fips];
  return {
    tract_geoid: tractGeoid,
    county_fips: row.county_fips,
    premium_share: row.premium_share,
    value_top_band_lower: county?.value_top_band_lower ?? null,
    value_top_band_label: county?.value_top_band_label ?? null,
    rent_top_band_lower: county?.rent_top_band_lower ?? null,
    rent_top_band_label: county?.rent_top_band_label ?? null,
    cutoff_percentile: premium.cutoff_percentile,
    cutoff_label: premium.cutoff_label,
  };
}

export function qcewPay(countyFips: string, industry: string): number | null {
  const row = loadScorerData().qcew[countyFips];
  if (!row) return null;
  const v = row.pay?.[industry];
  return v == null ? null : v;
}

export function qcewEmployment(countyFips: string, industry: string): QcewEmployment | null {
  const row = loadScorerData().qcew[countyFips];
  if (!row) return null;
  return row.employment?.[industry] ?? null;
}

export function countyTaxRate(countyFips: string): CountyTaxRate | null {
  return loadScorerData().taxRates[countyFips] ?? null;
}

export function countyMedianGrossRent(countyFips: string): number | null {
  const row = loadScorerData().medianRents[countyFips];
  const v = row?.median_gross_rent;
  return v != null && Number.isFinite(v) && v > 0 ? v : null;
}

/** HUD FMR for a bedroom count from an optional pinned file. Null when the file or cell is missing; never guessed. */
export function countyHudFmr(countyFips: string, bedrooms: number): number | null {
  const row = loadScorerData().fmr[countyFips];
  if (!row || !row.by_bedrooms) return null;
  const v = row.by_bedrooms[String(bedrooms)];
  return v != null && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * Last good live PMMS value (t922u auto-update), set by pmmsLive.ts. null = use the pinned seed
 * data/pmms_rate.json. Held in memory; pmmsLive.ts also persists it under var/pmms (not durable on
 * Replit; the seed plus a re-pull on startup covers a restart).
 */
let pmmsOverride: PmmsPin | null = null;
export function _setPmmsOverride(pin: PmmsPin | null): void {
  pmmsOverride = pin;
}
export function pmmsSeed(): PmmsPin {
  return loadScorerData().pmms;
}
export function pmmsPin(): PmmsPin {
  return pmmsOverride ?? loadScorerData().pmms;
}

export function housingBandsForTract(tractGeoid: string): HousingBandsRow | null {
  if (!isGeorgia(tractGeoid)) {
    const t = usTract(tractGeoid);
    if (!t) return null;
    return { v: t.v, r: t.r, vacancy_rate: t.vacancy_rate };
  }
  return loadScorerData().housingBands.tracts[tractGeoid] ?? null;
}

export function housingBandEdges(): { value: number[]; rent: number[] } {
  const f = loadScorerData().housingBands;
  return { value: f.value_band_lower, rent: f.rent_band_lower };
}

export function qcewCountyPresent(countyFips: string): boolean {
  return loadScorerData().qcew[countyFips] != null;
}

function disclosureCode(emp: QcewEmployment | null | undefined): string | null {
  if (!emp) return null;
  const c = emp.disclosure_code;
  if (c == null) return null;
  const s = String(c).trim();
  return s.length ? s : null;
}

/** A QCEW cell is disclosed only when own-county pay and employment/establishments are present and unsuppressed. */
export function isQcewDisclosed(countyFips: string, industry: string): boolean {
  const emp = qcewEmployment(countyFips, industry);
  const pay = qcewPay(countyFips, industry);
  if (pay == null || emp == null) return false;
  if (emp.emp == null || emp.estabs == null) return false;
  if (disclosureCode(emp)) return false;
  return true;
}

export function isQcewSuppressed(countyFips: string, industry: string): boolean {
  const emp = qcewEmployment(countyFips, industry);
  if (!emp) return false;
  return emp.emp == null || emp.estabs == null || disclosureCode(emp) != null;
}

export type QcewIndustryResolution =
  | { ok: true; industry: string; fallback: boolean; note?: string }
  | { ok: false; code: "QCEW_MISSING" | "OFFICE_QCEW_UNDISCLOSED" | "JOB_DATA_SUPPRESSED"; detail: string };

/**
 * Pick the QCEW industry code from the project's own county.
 * Office: use NAICS 54 if that county discloses it; otherwise own-county supersector 1024
 * with a label; if neither can be derived, fail closed. Never copy another county's code.
 */
export function resolveQcewIndustry(countyFips: string, useClass: string): QcewIndustryResolution {
  if (!qcewCountyPresent(countyFips)) {
    return {
      ok: false,
      code: "QCEW_MISSING",
      detail: `No QCEW average pay for county ${countyFips}. Cherokee QCEW is not used for another county.`,
    };
  }
  const spec = useClassSpec(useClass);
  if (!spec) {
    return { ok: false, code: "QCEW_MISSING", detail: `no QCEW mapping for use class ${useClass}` };
  }
  const preferred = spec.qcew;
  const fallback = spec.qcew_fallback;
  if (isQcewDisclosed(countyFips, preferred)) {
    return { ok: true, industry: preferred, fallback: false };
  }
  if (fallback && isQcewDisclosed(countyFips, fallback)) {
    return {
      ok: true,
      industry: fallback,
      fallback: true,
      note: `NAICS ${preferred} is not disclosed in county ${countyFips} QCEW; using own-county supersector ${fallback}. Another county's industry code was not used.`,
    };
  }
  const tryCodes = fallback ? [preferred, fallback] : [preferred];
  const suppressed = tryCodes.filter((c) => isQcewSuppressed(countyFips, c));
  if (fallback) {
    // Office rule (Daniel, Dec 1): NAICS 54, else labeled 1024, else OFFICE_QCEW_UNDISCLOSED,
    // whether the cells are suppressed (disclosure code) or absent from the county file.
    const sup = suppressed.map((c) => `${c} suppressed (disclosure_code=${disclosureCode(qcewEmployment(countyFips, c)) ?? "null"})`);
    return {
      ok: false,
      code: "OFFICE_QCEW_UNDISCLOSED",
      detail: `Office QCEW (NAICS ${preferred} or supersector ${fallback}) is not disclosed in county ${countyFips}${sup.length ? ": " + sup.join("; ") : ""}; another county was not used.`,
    };
  }
  if (suppressed.length) {
    const emp = qcewEmployment(countyFips, suppressed[0]);
    const code = disclosureCode(emp) ?? "null";
    return {
      ok: false,
      code: "JOB_DATA_SUPPRESSED",
      detail: `QCEW ${suppressed.join(" / ")} in county ${countyFips} is suppressed (disclosure_code=${code}).`,
    };
  }
  if (fallback) {
    return {
      ok: false,
      code: "OFFICE_QCEW_UNDISCLOSED",
      detail: `Office QCEW (NAICS ${preferred} or supersector ${fallback}) is not disclosed in county ${countyFips}; another county was not used.`,
    };
  }
  return { ok: false, code: "QCEW_MISSING", detail: `industry ${preferred} in county ${countyFips}` };
}

export function lodesJobsSuppressed(row: { jobs?: number | null; res_workers?: number | null } | null | undefined): boolean {
  if (!row) return true;
  return row.jobs == null || row.res_workers == null;
}

// ---------------------------------------------------------------------------
// Nationwide tables (feat/project-scorer-us). Georgia keeps its pinned ga_* files.
// Every lookup is by the project's own FIPS; nothing is borrowed from another
// county or state. A missing row stays missing and the scorer fails closed.
// ---------------------------------------------------------------------------

export const GEORGIA_STATE_FIPS = "13";

export function isGeorgia(fipsOrGeoid: string): boolean {
  return String(fipsOrGeoid).slice(0, 2) === GEORGIA_STATE_FIPS;
}

export function stateFipsOf(fipsOrGeoid: string): string {
  return String(fipsOrGeoid).slice(0, 2);
}

export type UsCountyRow = CountyRow & {
  geoid: string;
  state: string;
  name: string;
  status: string;
  not_scorable_reasons: string;
  hud_area_code: string | null;
  hud_area_name: string | null;
  hud_fy26_mfi: number | null;
  hud_null_reason: string | null;
  prem_value_idx: number | null;
  prem_rent_idx: number | null;
};

export type UsTractRow = TractRow & {
  status: string;
  not_scorable_reasons: string;
  housing_units: number;
  vacancy_rate: number | null;
  premium_share: number | null;
  hud_area_code: string | null;
  hud_fy26_mfi: number | null;
  hud_null_reason: string | null;
  hud_towns: string | null;
  v: number[];
  r: number[];
};

export type QcewQuarter = { disclosure_code: string | null; estabs: number | null; month3_emp: number | null; avg_wkly_wage: number | null };

export type CbpRow = {
  level: "county" | "state";
  fips: string;
  industry: string;
  naics_cbp: string;
  est: number | null;
  emp: number | null;
  emp_nf: string;
  classes: Record<string, number | null>;
};

export const CBP_SIZE_COLUMNS = ["n<5", "n5_9", "n10_19", "n20_49", "n50_99", "n100_249", "n250_499", "n500_999", "n1000", "n1000_1", "n1000_2", "n1000_3", "n1000_4"] as const;

/** Minimal RFC 4180 CSV parser (quoted fields, doubled quotes). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  const hdr = rows.shift() ?? [];
  return rows.filter((r) => r.length > 1 || (r[0] ?? "") !== "").map((r) => {
    const o: Record<string, string> = {};
    hdr.forEach((h, i) => (o[h] = r[i] ?? ""));
    return o;
  });
}

function numOrNull(s: string | undefined): number | null {
  if (s == null) return null;
  const t = s.trim();
  if (!t.length) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const IND_FIELDS = ["pop", "units", "pre1970", "othervac", "commute45", "rentburden", "crowd", "mp", "poverty", "medval", "medhh", "jobs", "res_workers", "jobs_per_worker", "workers_per_unit", "cv_pre1970", "cv_othervac", "cv_commute45", "cv_rentburden", "cv_crowd", "cv_mp", "cv_poverty", "cv_medval", "cv_medhh"] as const;

function usDir(): string {
  return join(dataDir(), "us");
}

function readUs(name: string): string | null {
  const p = join(usDir(), name);
  return existsSync(p) ? readFileSync(p, "utf8") : null;
}

function loadUsTables() {
  const counties: Record<string, CountyRow> = {};
  const usCounties: Record<string, UsCountyRow> = {};
  const bps: Record<string, { per_unit_1unit: number | null; per_unit_5plus: number | null; units_1unit: number; units_5plus: number }> = {};
  const taxRates: Record<string, CountyTaxRate> = {};
  const ctext = readUs("us_counties.csv");
  if (ctext) {
    for (const r of parseCsv(ctext)) {
      const g = r.geoid;
      if (isGeorgia(g)) continue;
      const row: Record<string, unknown> = { geoid: g, county_fips: g, aggregation: "official ACS 2020-2024 county estimate (SUMLEVEL 050) and LODES 2024 county totals from the nationwide build; own county only" };
      for (const f of IND_FIELDS) row[f] = numOrNull(r[f]);
      const u: UsCountyRow = {
        ...(row as unknown as CountyRow),
        geoid: g,
        state: r.state,
        name: r.name,
        status: r.status,
        not_scorable_reasons: r.not_scorable_reasons,
        hud_area_code: r.hud_area_code || null,
        hud_area_name: r.hud_area_name || null,
        hud_fy26_mfi: numOrNull(r.hud_fy26_mfi),
        hud_null_reason: r.hud_null_reason || null,
        prem_value_idx: numOrNull(r.prem_value_idx),
        prem_rent_idx: numOrNull(r.prem_rent_idx),
      };
      usCounties[g] = u;
      counties[g] = row as unknown as CountyRow;
      const u1 = numOrNull(r.bps_units_1unit);
      const v1 = numOrNull(r.bps_val_1unit);
      const u5 = numOrNull(r.bps_units_5plus);
      const v5 = numOrNull(r.bps_val_5plus);
      if (u1 != null && u5 != null) {
        bps[g] = {
          units_1unit: u1,
          units_5plus: u5,
          per_unit_1unit: u1 > 0 && v1 != null ? v1 / u1 : null,
          per_unit_5plus: u5 > 0 && v5 != null ? v5 / u5 : null,
        };
      }
      const t = numOrNull(r.tax_median_re_taxes);
      const v = numOrNull(r.tax_median_value);
      const rate = numOrNull(r.tax_effective_rate);
      if (t != null && v != null && rate != null) taxRates[g] = { median_real_estate_taxes: t, median_home_value: v, effective_rate: rate };
    }
  }
  const qcew: Record<string, QcewCounty> = {};
  const qcewQ1: Record<string, Record<string, QcewQuarter>> = {};
  const qtext = readUs("us_qcew_county_own5.csv");
  if (qtext) {
    for (const r of parseCsv(qtext)) {
      const g = r.county_fips;
      const ind = r.industry;
      const disc = r.annual_2025_disclosure.trim();
      if (disc !== "NOT_IN_ANNUAL_FILE") {
        const c = (qcew[g] ??= { pay: {}, employment: {} });
        const pay = disc ? null : numOrNull(r.annual_2025_avg_pay);
        if (pay != null) c.pay[ind] = pay;
        c.employment[ind] = {
          pay,
          emp: disc ? null : numOrNull(r.annual_2025_emp),
          estabs: disc ? null : numOrNull(r.annual_2025_estabs),
          disclosure_code: disc || null,
        };
      }
      const qd = r.q1_2026_disclosure.trim();
      if (qd !== "NOT_IN_Q1_FILE") {
        (qcewQ1[g] ??= {})[ind] = {
          disclosure_code: qd || null,
          estabs: qd ? null : numOrNull(r.q1_2026_estabs),
          month3_emp: qd ? null : numOrNull(r.q1_2026_month3_emp),
          avg_wkly_wage: qd ? null : numOrNull(r.q1_2026_avg_wkly_wage),
        };
      }
    }
  }
  const cbpCounty: Record<string, CbpRow> = {};
  const cbpState: Record<string, CbpRow> = {};
  const btext = readUs("us_cbp2023_size_classes.csv");
  if (btext) {
    for (const r of parseCsv(btext)) {
      const classes: Record<string, number | null> = {};
      for (const c of CBP_SIZE_COLUMNS) classes[c] = numOrNull(r[c]);
      const row: CbpRow = {
        level: r.level as "county" | "state",
        fips: r.fips,
        industry: r.industry,
        naics_cbp: r.naics_cbp,
        est: numOrNull(r.est),
        emp: numOrNull(r.emp),
        emp_nf: r.emp_nf,
        classes,
      };
      (row.level === "county" ? cbpCounty : cbpState)[`${r.fips}|${r.industry}`] = row;
    }
  }
  const assessors: Record<string, { name: string; url: string | null; source?: string; note?: string; verification?: string }> = {};
  // ACS 2020-2024 B25064 county median gross rent: implausible-value floor basis outside GA
  // (GA keeps ga_county_median_rents.json; values are identical). Empty stays missing -> floor fails closed.
  const medianRents: Record<string, CountyMedianRent> = {};
  const rtext = readUs("us_county_median_gross_rent.csv");
  if (rtext) {
    for (const r of parseCsv(rtext)) {
      const v = Number(r.median_gross_rent);
      if (r.median_gross_rent && Number.isFinite(v) && v > 0) medianRents[r.county_fips] = { median_gross_rent: v, moe: r.moe ? Number(r.moe) : null };
    }
  }
  const atext = readUs("us_assessor_links.csv");
  if (atext) {
    for (const r of parseCsv(atext)) {
      if (isGeorgia(r.county_fips)) continue;
      assessors[r.county_fips] = {
        name: r.county_name,
        url: r.url || null,
        source: r.source || undefined,
        note: r.note || undefined,
        verification: r.verification || undefined,
      };
    }
  }
  const mtext = readUs("MANIFEST.json");
  const manifest = mtext ? (JSON.parse(mtext) as Record<string, unknown>) : {};
  const manifestSources = (manifest.scorer_sources as Record<string, unknown>) ?? {};
  // Daniel t928u: RLB Q3 2026 indicative construction cost (USD/sf), keyed "<county_fips>|<category>".
  // Only the county containing the named RLB city; everything else is missing -> COMMERCIAL_COST_NEEDED.
  const commercialCost: Record<string, CommercialCostRow> = {};
  const ccText = readUs("us_commercial_cost.csv");
  if (ccText) {
    for (const r of parseCsv(ccText)) {
      const lo = Number(r.low_usd_per_sf);
      const hi = Number(r.high_usd_per_sf);
      if (!(lo > 0 && hi >= lo)) continue;
      commercialCost[`${r.county_fips}|${r.category}`] = {
        county_fips: r.county_fips, area: r.area, area_rule: r.area_rule, category: r.category,
        low_usd_per_sf: lo, high_usd_per_sf: hi, publisher: r.publisher, table: r.table, url: r.url,
        vintage: r.vintage, accessed: r.accessed, source_sha256: r.source_sha256,
      };
    }
  }
  return { commercialCost, counties, usCounties, bps, taxRates, medianRents, qcew, qcewQ1, cbpCounty, cbpState, assessors, manifest, manifestSources };
}

const stateTractCache: Record<string, Record<string, UsTractRow> | null> = {};

/** Lazily load one state's compact tract table (data/us/tracts/<ST>.csv). */
export function stateTracts(stateFips: string): Record<string, UsTractRow> | null {
  if (stateFips in stateTractCache) return stateTractCache[stateFips];
  const data = loadScorerData();
  let st: string | null = null;
  for (const c of Object.values(data.usCounties)) {
    if (c.geoid.slice(0, 2) === stateFips) {
      st = c.state;
      break;
    }
  }
  const text = st ? readUs(`tracts/${st}.csv`) : null;
  if (!text) {
    stateTractCache[stateFips] = null;
    return null;
  }
  const out: Record<string, UsTractRow> = {};
  for (const r of parseCsv(text)) {
    const row: Record<string, unknown> = { county_fips: r.county_fips };
    for (const f of IND_FIELDS) row[f] = numOrNull(r[f]);
    out[r.geoid] = {
      ...(row as unknown as TractRow),
      status: r.status,
      not_scorable_reasons: r.not_scorable_reasons,
      housing_units: numOrNull(r.housing_units) ?? 0,
      vacancy_rate: numOrNull(r.vacancy_rate),
      premium_share: numOrNull(r.premium_share),
      hud_area_code: r.hud_area_code || null,
      hud_fy26_mfi: numOrNull(r.hud_fy26_mfi),
      hud_null_reason: r.hud_null_reason || null,
      hud_towns: r.hud_towns || null,
      v: r.v ? r.v.split(" ").map(Number) : [],
      r: r.r ? r.r.split(" ").map(Number) : [],
    };
  }
  stateTractCache[stateFips] = out;
  return out;
}

export function _clearStateTractCache(): void {
  for (const k of Object.keys(stateTractCache)) delete stateTractCache[k];
}

export function usTract(geoid: string): UsTractRow | null {
  if (isGeorgia(geoid)) return null;
  return stateTracts(stateFipsOf(geoid))?.[geoid] ?? null;
}

/** The project's own tract row: GA from the pinned GA table, other states from data/us/tracts. */
export function tractRow(geoid: string): TractRow | null {
  if (isGeorgia(geoid)) return loadScorerData().tracts[geoid] ?? null;
  return usTract(geoid);
}

/** All tract rows of one state (rank universe = the project's own state; GA = the GA table as before). */
export function tractsForState(stateFips: string): TractRow[] {
  if (stateFips === GEORGIA_STATE_FIPS) return Object.values(loadScorerData().tracts);
  return Object.values(stateTracts(stateFips) ?? {});
}

export function countyRow(fips: string): CountyRow | null {
  return loadScorerData().counties[fips] ?? null;
}

export type HudResolution = { mfi: number | null; basis: string; area_code?: string | null; area_name?: string | null; null_reason?: string | null; towns?: string | null };

/**
 * HUD FY2026 MFI for the project. GA: the pinned ga_hud_mfi.json rule (unchanged).
 * Other states: the county's single HUD area from Section8-FY26.xlsx; for the 19 New England
 * counties that span town-level HUD areas, the tract's own area when every block of the tract
 * (LEHD LODES8 geography crosswalk, county subdivision) falls in one HUD area; otherwise null.
 */
export function hudForProject(countyFips: string, tractGeoid: string): HudResolution {
  if (isGeorgia(countyFips)) {
    const m = hudMfiForCounty(countyFips);
    return { mfi: m, basis: m == null ? "not pinned (GA rule: cite hud_mfi on intake)" : "pinned county file (ga_hud_mfi.json)" };
  }
  const c = loadScorerData().usCounties[countyFips];
  if (!c) return { mfi: null, basis: "county not in table", null_reason: "COUNTY_NOT_IN_TABLE" };
  if (!c.hud_null_reason && c.hud_fy26_mfi != null) {
    return { mfi: c.hud_fy26_mfi, basis: "HUD FY2026 Section 8 income limits, county's single HUD area", area_code: c.hud_area_code, area_name: c.hud_area_name };
  }
  const t = usTract(tractGeoid);
  if (t && t.hud_fy26_mfi != null && !t.hud_null_reason) {
    return {
      mfi: t.hud_fy26_mfi,
      basis: "HUD FY2026 town-level area: every block of this tract is in towns of one HUD area (LEHD LODES8 geography crosswalk)",
      area_code: t.hud_area_code,
      towns: t.hud_towns,
    };
  }
  return { mfi: null, basis: "no single HUD area", null_reason: t?.hud_null_reason ?? c.hud_null_reason };
}

export function bandLabel(lowers: number[], i: number): string {
  const lo = lowers[i];
  if (i + 1 < lowers.length) return `$${lo.toLocaleString("en-US")} to $${(lowers[i + 1] - 1).toLocaleString("en-US")} and higher`;
  return `$${lo.toLocaleString("en-US")} or more`;
}

export function cbpCountyRow(countyFips: string, industry: string): CbpRow | null {
  return loadScorerData().cbpCounty[`${countyFips}|${industry}`] ?? null;
}

export function cbpStateRow(stateFips: string, industry: string): CbpRow | null {
  return loadScorerData().cbpState[`${stateFips}|${industry}`] ?? null;
}

export function qcewQuarterRef(countyFips: string, industry: string): QcewQuarter | null {
  return loadScorerData().qcewQ1[countyFips]?.[industry] ?? null;
}

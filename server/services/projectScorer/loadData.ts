import { existsSync, readFileSync } from "node:fs";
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

export type PmmsPin = {
  series: string;
  rate: number;
  rate_date: string;
  source: string;
  retrieved_at: string;
  expires_on: string;
  expiry_rule?: string;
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
  fmr: Record<string, CountyHudFmr>;
  pmms: PmmsPin;
  housingBands: HousingBandsFile;
} | null = null;

export function loadScorerData() {
  if (cache) return cache;
  const tractsFile = loadJson<{ tracts: Record<string, TractRow> }>("ga_tract_indicators.json");
  const countiesFile = loadJson<{ counties: Record<string, CountyRow> }>("ga_county_indicators.json");
  const bpsFile = loadJson<{
    counties: Record<string, { per_unit_1unit: number | null; per_unit_5plus: number | null; units_1unit: number; units_5plus: number }>;
  }>("ga_bps_2025.json");
  const cbecsFile = loadJson<{ sf_per_worker: Record<string, number> }>("cbecs_sf_per_worker.json");
  const hud = loadJson<{ areas: Array<{ mfi: number; county_fips: Record<string, unknown> }> }>("ga_hud_mfi.json");
  const qcewFile = loadJson<{ counties: Record<string, QcewCounty> }>("ga_qcew_2025.json");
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
    counties: countiesFile.counties,
    bps: bpsFile.counties,
    cbecs: cbecsFile.sf_per_worker,
    qcew: qcewFile.counties,
    hud,
    manifest,
    assessors: assessorFile.counties,
    premium,
    taxRates: taxFile.counties,
    medianRents: medianRentFile.counties,
    fmr: fmrFile?.counties ?? {},
    pmms,
    housingBands,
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

export function pmmsPin(): PmmsPin {
  return loadScorerData().pmms;
}

export function housingBandsForTract(tractGeoid: string): HousingBandsRow | null {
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

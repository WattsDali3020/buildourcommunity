import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function dataDir(): string {
  const candidates: string[] = [join(process.cwd(), "server/services/projectScorer/data")];
  try {
    const u = typeof import.meta !== "undefined" ? (import.meta as { url?: string }).url : undefined;
    if (u && String(u).length > 0 && String(u) !== "undefined") {
      candidates.unshift(join(dirname(fileURLToPath(u)), "data"));
    }
  } catch {
    // CJS bundle: import.meta is empty
  }
  for (const c of candidates) {
    if (existsSync(join(c, "sources_manifest.json"))) return c;
  }
  return candidates[0];
}

function loadJson<T>(name: string): T {
  return JSON.parse(readFileSync(join(dataDir(), name), "utf8")) as T;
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
};

let cache: {
  tracts: Record<string, TractRow>;
  counties: Record<string, CountyRow>;
  bps: Record<string, { per_unit_1unit: number | null; per_unit_5plus: number | null; units_1unit: number; units_5plus: number }>;
  cbecs: Record<string, number>;
  qcew: Record<string, Record<string, number>>;
  hud: { areas: Array<{ mfi: number; county_fips: Record<string, unknown> }> };
  manifest: SourcesManifest;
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
  const qcewFile = loadJson<{ counties: Record<string, Record<string, number>> }>("ga_qcew_2025.json");
  const manifest = loadJson<SourcesManifest>("sources_manifest.json");
  cache = {
    tracts: tractsFile.tracts,
    counties: countiesFile.counties,
    bps: bpsFile.counties,
    cbecs: cbecsFile.sf_per_worker,
    qcew: qcewFile.counties,
    hud,
    manifest,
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

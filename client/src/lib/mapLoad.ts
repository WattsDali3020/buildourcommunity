// /map loading helpers and empty / error-state copy (9:25 PM scope). Pure TypeScript.
import type { CountyRec } from "@/lib/countyRci";

/** county_rci_index.json (scripts/data/county_rci/make_index.py): values copied from county_rci.json, never recomputed. */
export interface CountyIndex { run_id: string; source_file: string; source_sha256: string; fields: string[]; counties: [string, string, string, number | null, number | null, number | null][] }
export function indexToRecs(i: CountyIndex): CountyRec[] {
  return i.counties.map(([g, n, s, R, C, I]) => ({ g, n, s, R, C, I } as unknown as CountyRec));
}

export const PAGE_STATES = {
  loading: "Loading the county map\u2026",
  loadFailed: "The county data could not be loaded. Check your connection and try again. No figures are shown until the data loads.",
  noCounty: "No county picked yet. Choose a state and county from the lists, click a county on the map, or look up an address.",
  loadingCounty: "Loading this county\u2019s figures\u2026",
  countyLoadFailed: "This county\u2019s figures could not be loaded. Try again later; no figures are shown in the meantime.",
  unknownCounty: "That county code is not in this data set. Choose a county from the lists.",
  areaLoadFailed: "The neighborhood data file could not be loaded. County figures are still shown.",
  addressNoCounty: "The Census geocoder returned a county that is not in this data set. Pick the county from the lists instead.",
} as const;

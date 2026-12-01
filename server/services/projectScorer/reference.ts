import { Frac } from "./fraction.ts";
import { ACS_INDS, CV_MAX, MIN_POP, isAcsMissing, type AcsInd } from "./params.ts";
import { loadScorerData, type CountyRow, type TractRow } from "./loadData.ts";
import type { IndicatorFlag, NotScorableReason } from "./types.ts";

export type ChosenIndicators = {
  vals: Record<string, Frac>;
  flags: IndicatorFlag[];
  reasons: NotScorableReason[];
};

function cvOf(row: TractRow, key: AcsInd): number | null | undefined {
  return (row as unknown as Record<string, number | null | undefined>)[`cv_${key}`];
}
function valOf(row: TractRow | CountyRow, key: string): number | null | undefined {
  return (row as unknown as Record<string, number | null | undefined>)[key];
}

/**
 * Decision 4 option 1 (Daniel, Dec 1, 2026): when a tract figure is missing or
 * unreliable (CV > CV_MAX 0.40, the v0.4 threshold), fall back to the project's
 * OWN county FIPS only, and label the field "county figure used" with reason
 * missing | high MOE. Never Cherokee or any other county. If the county figure
 * is also missing, NOT_SCORABLE.
 *
 * Zero tract estimates with undefined CV are kept (v0.4 cv_undefined_zero_estimate_used).
 */
export function chooseIndicators(geoid: string, countyFips: string): ChosenIndicators {
  const reasons: NotScorableReason[] = [];
  const flags: IndicatorFlag[] = [];
  const data = loadScorerData();
  const tract = data.tracts[geoid];
  if (!tract) {
    return {
      vals: {},
      flags,
      reasons: [{ code: "TRACT_NOT_IN_TABLE", detail: geoid }],
    };
  }
  if (tract.county_fips !== countyFips) {
    return {
      vals: {},
      flags,
      reasons: [{ code: "DISCREPANCY", detail: `tract ${geoid} county ${tract.county_fips} != intake county ${countyFips}` }],
    };
  }
  if ((tract.pop ?? 0) < MIN_POP) {
    return {
      vals: {},
      flags,
      reasons: [{ code: "TRACT_TOO_SMALL", detail: `${geoid} pop=${tract.pop} (MIN_POP=${MIN_POP})` }],
    };
  }
  const county = data.counties[countyFips];
  if (!county) {
    return {
      vals: {},
      flags,
      reasons: [{ code: "COUNTY_FIGURE_MISSING", detail: `no county indicators for ${countyFips}` }],
    };
  }

  const vals: Record<string, Frac> = {};

  const takeCounty = (field: string, reason: "missing" | "high MOE", tractCv?: number | null) => {
    const rawCounty = valOf(county, field);
    const cv = isAcsMissing(rawCounty as number | null | undefined) ? null : rawCounty;
    // Guard: the county row's geoid / key must be this project's FIPS.
    if (county.geoid && county.geoid !== countyFips) {
      reasons.push({
        code: "CROSS_COUNTY_GUARD",
        detail: `county table row ${county.geoid} does not match project county ${countyFips}; refusing to use it`,
      });
      return;
    }
    if (cv == null) {
      reasons.push({
        code: "COUNTY_FIGURE_MISSING",
        detail: `${field}: tract figure ${reason}, and the project's own county ${countyFips} figure is also missing. Cherokee or any other county was not used.`,
      });
      return;
    }
    vals[field] = new Frac(String(cv));
    const agg = county.aggregation_notes?.[field] || county.aggregation;
    flags.push({
      field,
      used: "county figure used",
      reason,
      county_fips: countyFips,
      tract_cv: tractCv == null ? undefined : String(tractCv),
      detail: agg
        ? `county figure used is a tract aggregate: ${agg}`
        : "county figure used; confirm whether this is a tract aggregate rather than an official county ACS estimate",
    });
  };

  for (const k of ACS_INDS) {
    const raw = valOf(tract, k);
    const v = isAcsMissing(raw as number | null | undefined) ? null : raw;
    const cvRaw = cvOf(tract, k);
    const cv = isAcsMissing(cvRaw as number | null | undefined) ? null : cvRaw;
    if (v != null && cv != null && new Frac(String(cv)).lte(CV_MAX)) {
      vals[k] = new Frac(String(v));
      flags.push({ field: k, used: "tract figure" });
    } else if (v != null && cv == null && v === 0) {
      vals[k] = new Frac(0);
      flags.push({ field: k, used: "tract figure", reason: "cv_undefined_zero_estimate_used" });
    } else if (v == null || cv == null) {
      takeCounty(k, "missing", cv);
    } else {
      // high MOE
      takeCounty(k, "high MOE", cv);
    }
  }

  // LODES-style jobs figures: same-county fallback only (Decision 4 extends this to jobs_per_worker).
  const jobsFields = ["jobs_per_worker", "jobs", "res_workers", "workers_per_unit"] as const;
  for (const k of jobsFields) {
    const raw = valOf(tract, k);
    const v = isAcsMissing(raw as number | null | undefined) ? null : raw;
    if (v != null) {
      vals[k] = new Frac(String(v));
      flags.push({ field: k, used: "tract figure" });
    } else {
      takeCounty(k, "missing");
    }
  }

  return { vals, flags, reasons };
}

export function percentileRank(values: number[], x: number): Frac {
  // mid-rank: (n_less + 0.5 * n_equal) / n  — v0.2.2 pct_rank uses bisect on a sorted list
  // (lo + (hi-lo)/2) / len  with lo=bisect_left, hi=bisect_right
  const xs = values;
  let lo = 0;
  let hi = xs.length;
  // bisect_left
  let l = 0,
    r = xs.length;
  while (l < r) {
    const m = (l + r) >> 1;
    if (xs[m] < x) l = m + 1;
    else r = m;
  }
  lo = l;
  l = 0;
  r = xs.length;
  while (l < r) {
    const m = (l + r) >> 1;
    if (xs[m] <= x) l = m + 1;
    else r = m;
  }
  hi = l;
  const n = xs.length;
  return new Frac(lo).add(new Frac(hi - lo, 2)).div(n);
}

let rankCache: Record<string, number[]> | null = null;
export function indicatorRanks(): Record<string, number[]> {
  if (rankCache) return rankCache;
  const { tracts } = loadScorerData();
  const keys = [...ACS_INDS, "jobs_per_worker"];
  const out: Record<string, number[]> = {};
  for (const k of keys) {
    const xs: number[] = [];
    for (const t of Object.values(tracts)) {
      if ((t.pop ?? 0) < MIN_POP) continue;
      const v = (t as unknown as Record<string, number | null>)[k];
      if (v != null && !isAcsMissing(v)) xs.push(v);
    }
    xs.sort((a, b) => a - b);
    out[k] = xs;
  }
  rankCache = out;
  return out;
}

export function _clearRankCache() {
  rankCache = null;
}

/**
 * Decision 5 option 3: compare each used source's expires_on to an injectable `now` date.
 * Expired sources are returned as labels like "LODES 2023" for the 'data outdated' flag.
 * The run is not presented as current.
 */
export function freshnessFlags(
  used: string[],
  nowIso: string
): { outdated: string[]; label?: string; unknownVintage: string[] } {
  const { manifest } = loadScorerData();
  const outdated: string[] = [];
  const unknownVintage: string[] = [];
  for (const code of used) {
    const src = manifest.sources[code];
    if (!src || !src.expires_on) {
      unknownVintage.push(code);
      continue;
    }
    if (nowIso > src.expires_on) {
      outdated.push(src.label);
    }
  }
  const bits = [
    ...unknownVintage.map(() => "vintage unknown"),
    ...outdated,
  ];
  // Decision 5: known-stale sources are a flag. S6: missing entry/expiry fails closed in score.ts.
  const label = unknownVintage.length
    ? "data outdated: vintage unknown"
    : outdated.length
      ? `data outdated: ${outdated.join(", ")}`
      : undefined;
  return { outdated, label, unknownVintage };
}

export function todayIso(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

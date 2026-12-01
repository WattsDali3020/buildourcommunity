/**
 * SCB-20261201 job size-class benchmark (Forrester Systems Modeler spec; Daniel t914u).
 * Census CBP 2023 county establishments by employment size class. A claim is NEVER
 * rejected: flags only, which never change status, score or verified jobs.
 * Port of r2/size_class/scb_reference.py. Deviation (nationwide branch): the fallback
 * row is the project's OWN state's CBP row (the spec says the GA state row).
 */
import { JOB_SIZE_CLASS, useClassSpec } from "./params.ts";
import { cbpCountyRow, cbpStateRow, stateFipsOf, type CbpRow } from "./loadData.ts";

const CLASSES: [string, number, number | null][] = [
  ["n<5", 1, 4], ["n5_9", 5, 9], ["n10_19", 10, 19], ["n20_49", 20, 49], ["n50_99", 50, 99],
  ["n100_249", 100, 249], ["n250_499", 250, 499], ["n500_999", 500, 999], ["n1000", 1000, null],
];
const SUB1000: [string, number, number | null][] = [["n1000_1", 1000, 1499], ["n1000_2", 1500, 2499], ["n1000_3", 2500, 4999], ["n1000_4", 5000, null]];

export type SizeBenchmark = {
  est: number | null;
  emp: number | null;
  emp_nf: string;
  shown: number;
  residual: number;
  top_class: string | null;
  U: number | null;
  hidden_classes_above: string[];
  hidden_max: number | null;
};

export function sizeBenchmark(row: CbpRow): SizeBenchmark {
  const est = row.est ?? 0;
  let cls = CLASSES;
  if (row.level === "county" && row.classes["n1000"]) cls = [...CLASSES.slice(0, -1), ...SUB1000];
  const pub = cls.map(([c, lo, hi]) => ({ c, lo, hi, n: row.classes[c] ?? null }));
  const shown = pub.reduce((s, p) => s + (p.n ?? 0), 0);
  const residual = est - shown;
  let topIdx: number | null = null;
  pub.forEach((p, i) => {
    if (p.n != null && p.n > 0) topIdx = i;
  });
  const unpubAbove = pub.map((p, i) => ({ p, i })).filter(({ p, i }) => p.n == null && (topIdx == null || i > topIdx)).map(({ p }) => p.c);
  const minEmpPub = pub.reduce((s, p) => s + (p.n ? p.lo * p.n : 0), 0);
  const hidden_max = row.emp != null && residual > 0 ? row.emp - minEmpPub - (residual - 1) : null;
  return {
    est: row.est,
    emp: row.emp,
    emp_nf: row.emp_nf,
    shown,
    residual,
    top_class: topIdx == null ? null : pub[topIdx].c,
    U: topIdx == null ? null : pub[topIdx].hi,
    hidden_classes_above: residual > 0 ? unpubAbove : [],
    hidden_max,
  };
}

export function cbpIndustryFor(useClass: string, subsector?: string): string | null {
  const spec = useClassSpec(useClass);
  if (!spec) return null;
  if (!spec.needs_cbecs_density && subsector && /^3[1-3]\d$/.test(subsector)) return subsector;
  return spec.qcew === "1024" ? "54" : spec.qcew;
}

export type SizeClassResult = {
  use_id: string;
  claimed_jobs: number;
  basis: "county" | "state benchmark" | "none";
  naics_key: string | null;
  county_fips: string;
  est: number | null;
  top_class: string | null;
  U: number | null;
  residual: number | null;
  hidden_max: number | null;
  emp: number | null;
  emp_nf: string | null;
  share: number | null;
  flags: string[];
  label: string;
  cbp_vintage: string;
  source_url: string;
  sha256: string;
};

export type CbpLookup = { county: (fips: string, ind: string) => CbpRow | null; state: (st: string, ind: string) => CbpRow | null };
const defaultLookup: CbpLookup = { county: cbpCountyRow, state: cbpStateRow };

export function evaluateSizeClass(
  countyFips: string,
  use: { id: string; use_class: string; claimed_jobs?: number; naics_subsector?: string },
  lookup: CbpLookup = defaultLookup
): SizeClassResult {
  const J = use.claimed_jobs ?? 0;
  const ind = cbpIndustryFor(use.use_class, use.naics_subsector);
  const base = {
    use_id: use.id,
    claimed_jobs: J,
    county_fips: countyFips,
    naics_key: ind,
    cbp_vintage: JOB_SIZE_CLASS.cbp_vintage,
  };
  let row = ind ? lookup.county(countyFips, ind) : null;
  let basis: SizeClassResult["basis"] = "county";
  if (!row || !row.est) {
    row = ind ? lookup.state(stateFipsOf(countyFips), ind) : null;
    basis = "state benchmark";
    if (!row || !row.est) {
      return {
        ...base, basis: "none", est: null, top_class: null, U: null, residual: null, hidden_max: null, emp: null, emp_nf: null, share: null,
        flags: ["SIZE_CLASS_NO_BENCHMARK"], label: JOB_SIZE_CLASS.label_flagged,
        source_url: `${JOB_SIZE_CLASS.county_source_url} ; ${JOB_SIZE_CLASS.state_source_url}`, sha256: `${JOB_SIZE_CLASS.county_sha256} ; ${JOB_SIZE_CLASS.state_sha256}`,
      };
    }
  }
  const b = sizeBenchmark(row);
  const flags: string[] = [];
  if (b.residual > 0 && b.hidden_classes_above.length) {
    if (b.U == null || J > b.U) {
      const hm = b.hidden_max;
      if (hm != null && (row.emp_nf === "G" || row.emp_nf === "H") && J > hm * (1 + JOB_SIZE_CLASS.noise_margin)) flags.push("SIZE_CLASS_EXCEEDED_EMP_BOUND");
      else flags.push("SIZE_CLASS_SUPPRESSED_REVIEW");
    }
  } else if (b.U != null && J > b.U) {
    flags.push("SIZE_CLASS_EXCEEDED");
  }
  if (basis === "county") {
    if (b.emp == null) flags.push("INDUSTRY_EMP_SUPPRESSED_REVIEW");
    // Exact comparison (integers): J > 0.25 x emp  <=>  4J > emp. Exactly 25% is not flagged.
    else if (J * 4 > b.emp) flags.push("INDUSTRY_EMP_SHARE_SOFT");
    if (row.emp_nf === "J") flags.push("CBP_HIGH_NOISE_REVIEW");
  } else {
    flags.push("STATE_BENCHMARK_USED");
  }
  const county = basis === "county";
  return {
    ...base,
    basis,
    est: b.est,
    top_class: b.top_class,
    U: b.U,
    residual: b.residual,
    hidden_max: b.hidden_max,
    emp: b.emp,
    emp_nf: b.emp_nf,
    share: county && b.emp ? Math.round((J / b.emp) * 10000) / 10000 : null,
    flags,
    label: flags.length ? JOB_SIZE_CLASS.label_flagged : JOB_SIZE_CLASS.label_plain,
    source_url: county ? JOB_SIZE_CLASS.county_source_url : JOB_SIZE_CLASS.state_source_url,
    sha256: county ? JOB_SIZE_CLASS.county_sha256 : JOB_SIZE_CLASS.state_sha256,
  };
}

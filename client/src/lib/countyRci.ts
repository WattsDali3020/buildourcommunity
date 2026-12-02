// County R/C/I demand bars: types, copy and helpers. Pure TypeScript (no React, no DOM) so it can be tested with tsx.
// Educational. Proposed design, not live, not an offer.
// Data: client/public/data/county-rci/*.json, built by scripts/data/county_rci/build_county_rci.py (Daniel's unmodified Forrester engine).

export type GroupKey = "R" | "C" | "I";

export interface CountyRec {
  g: string; // 5-digit county FIPS
  n: string; // name
  s: string; // state postal code
  p: number | null; // ACS 2020-2024 population
  R: number | null; C: number | null; I: number | null; // 0-100, 50 = typical U.S. county; null = not scorable
  LR_C: number | null; LR_I: number | null; // resident workers / local jobs of that kind
  w?: [number, number, number, number]; // W_C, J_C, W_I, J_I (near-matched resident workers and CBP jobs)
  gx?: Partial<Record<"C" | "I", string>>; // why job growth is missing (FactChecker P15): GROWTH_FIPS_MISMATCH | GROWTH_ZERO_JOBS | GROWTH_BELOW_FLOOR_50
  su?: 1; // SPLIT_UNDEFINED (spec AP-23): no 48-49 or 22 jobs, transportation/utility workers left unallocated (resident workers and CBP jobs)
  Cw?: SubBar; Cg?: GrowthBar; Iw?: SubBar; Ig?: GrowthBar; // C and I sub-bars (spec v1.1, AP-8)
  wj?: [number, number]; // near-matched private resident workers excl. public administration (ACS C24070, W_cov_total), all local jobs (CBP 2023)
  job_center?: true;
  dc?: number; // data-center jobs (NAICS 518210) removed from C
  Cd?: Driver; Id?: Driver;
  Cj?: [number, number]; Ij?: [number, number]; // jobs 2019, jobs 2023 (same sector split) // top growth driver per bar
  title?: string; // employed residents / local jobs < 1
  low_n?: string[]; // "C", "I", "C_growth", "I_growth": fewer than 500 jobs (flag only)
  x?: Partial<Record<GroupKey, string>>; // reason code per bar that is null
  b: Record<string, [number | null, number]>; // nine engine bars: key -> [score -1..1, input coverage]
}

export type Driver = [string, number, number, string | null]; // NAICS2, job change 2019-2023, net change of the bar's sectors, CBP 2023 noise flag

export const NAICS2_NAMES: Record<string, string> = {
  "31": "manufacturing", "42": "wholesale trade", "44": "retail trade", "45": "retail trade", "48": "transportation and warehousing", "49": "warehousing and couriers",
  "51": "information", "52": "finance and insurance", "53": "real estate and rental", "54": "professional, scientific and technical services",
  "55": "management of companies", "56": "administrative and support services", "61": "educational services", "62": "health care and social assistance",
  "71": "arts, entertainment and recreation", "72": "accommodation and food services", "81": "other services",
};
const NOISE: Record<string, string> = { G: "low noise", H: "moderate noise", J: "high noise" };

/** "Biggest change: health care and social assistance (NAICS 62), +2,445 jobs, 2019 to 2023 (Census noise flag H: moderate noise)." */
export function driverText(d: Driver | undefined): string | null {
  if (!d) return null;
  const [n, ch, , nf] = d;
  const sign = ch > 0 ? "+" : ch < 0 ? "\u2212" : "";
  const flag = nf ? ` (Census noise flag ${nf}${NOISE[nf] ? `: ${NOISE[nf]}` : ""})` : "";
  return `Biggest change: ${NAICS2_NAMES[n] ?? "NAICS " + n} (NAICS ${n}), ${sign}${Math.abs(ch).toLocaleString("en-US")} jobs, 2019 to 2023${flag}.`;
}

export type SubBar = [number | null, number | null, number | null]; // bar 0-100, z, US-county percentile
export type GrowthBar = [number | null, number | null, number | null, number | null]; // bar 0-100, z, percentile, annual log growth

export interface BarMeta { label: string; group: string; polarity: number; components: { feature: string; weight: number; sign: number }[]; notes: string }
export interface SourceMeta { label: string; vintage: string; expires_on?: string; url: string }
export interface CountyRciMeta {
  run_id: string; run_kind: "ANALOG" | "PROJECT"; run_date: string;
  title: string; label: string; scale: string; spec: string; equations: Record<string, string>; judgments: string[];
  mapping: Record<GroupKey, { group: string; bars: string[] }>;
  bars: Record<string, BarMeta>;
  features: Record<string, { formula: string; peer_mean: number; peer_sd: number; peer_n: number }>;
  sources: { acs: SourceMeta; acs_industry: SourceMeta; cbp: SourceMeta; cbp_2019: SourceMeta; geometry: SourceMeta };
  refresh: string; counts: Record<string, number>;
  reason_codes: Record<string, string>;
  gaps: Record<string, unknown>;
}
export interface CountyRciData { meta: CountyRciMeta; counties: CountyRec[] }
export type DetailMap = Record<string, Record<string, [number | null, number | null]>>;

// ---- required copy (Legal's paste-ready text, /workspace/artifacts/legal/county_bars_page_wording_20261201.md, sections 1.1-1.2) ----
export const CORRECTIONS_URL = "https://github.com/WattsDali3020/buildourcommunity/issues/new?title=Data%20correction";

export const COPY = {
  header: "County early estimates",
  subhead:
    "Choose a county to see early estimates for homes, storefronts and local businesses, and industrial sites. You can then zoom to a census tract or block group. Educational. Proposed design, not live, not an offer.",
  perBar: "Early estimate \u2014 model output, not an appraisal, not a valuation, not advice.",
  whatItIs:
    "Early, automated estimates for educational use. Uses this county's own public data, compared with all US counties. Each bar shows how this county ranks against all US counties; it is not a count or dollar amount of demand.",
  whatItIsNot:
    "Not an appraisal, a valuation, a market analysis, a credit or underwriting decision, or legal, planning, or tax advice. Not a ranking of owners or of private properties. Not a finding that any property or area is blighted or distressed. Not a government designation. Not a score of a specific project. Not a recommendation to buy, sell, rent, or back anything. Not an offer.",
  missing:
    "Not scorable. We never fill this county's figures with another county's data, and we do not show a guessed number. Other counties' data are used only as the comparison group.",
  countyIntro:
    "The bars below are early estimates that use this county's own public data, compared with all US counties. They are about homes, storefronts and local businesses, and industrial sites and jobs.",
  barLabels: {
    R: "Homes (residential)",
    C: "Storefronts and local businesses (commercial)",
    I: "Industrial sites and jobs (industrial)",
  } as Record<GroupKey, string>,
  barNote:
    "If a bar cannot be computed from this county's own data, it shows \u201cNot scorable\u201d for that bar only; it is not filled from another county. Other counties are used only as the comparison group.",
  // Legal L46 Corrections paragraph. The contact is a GitHub Issues link (title prefilled "Data correction"); opening an issue needs a GitHub account. Contact choice is still Daniel's decision.
  corrections:
    "Corrections: If you own property in the area shown and believe the inputs or a source listing were applied to the wrong geography or are out of date, request a review by opening a GitHub issue (requires a GitHub account) at " + CORRECTIONS_URL + ". We do not publish owner names. We may show \u201cNot scorable\u201d while a report is under review.",
} as const;

/** Hub R1-2 (Dec 1, 2026 11:22 PM ET): real-county outputs are labeled COUNTY RUN, not ANALOG (Daniel's Dec 1 rule: PROJECT, ANALOG or
 *  COUNTY RUN plus a run ID). Display-side only: county_rci.json is byte-identical; its meta.run_kind still reads "ANALOG" until the
 *  deferred data/meta PR. Shown as "Run label: COUNTY RUN, county-rci-20261201-r02 — Dec 1, 2026 (America/New_York). Comparison group: ..." */
export const COUNTY_RUN_KIND = "COUNTY RUN";
export function runLabel(meta: Pick<CountyRciMeta, "run_id" | "run_kind" | "run_date">): string {
  const [y, m, d] = meta.run_date.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return `${COUNTY_RUN_KIND}, ${meta.run_id} \u2014 ${date} (America/New_York). Comparison group: all US counties, American Community Survey 2020-2024 and County Business Patterns 2019 and 2023.`;
}

// Builder-added method notes (NOT Legal text; flagged in the PR). Peer-relative scores need these to be accurate.
export const METHOD_NOTES = {
  // Changelog (hub R1-2): declares the label-only change on the page.
  changelog:
    "Label change, December 1, 2026: county figures are now labeled COUNTY RUN instead of ANALOG (run ID county-rci-20261201-r02); neighborhood figures use run ID RCI-TRACT-e8eb718-20261201-r01, also COUNTY RUN. This is a label change only; no figure changed.",
  scale:
    "Scale: 0 to 100, 50 is the typical county. Two standard deviations from typical reach 0 or 100. For storefronts and industrial sites the headline blends two readings equally: resident workers of that kind compared with local jobs of that kind, and local job growth from 2019 to 2023. It is not a forecast.",
  engine:
    "Method: homes use the three housing bars of the nine-bar Forrester Urban Dynamics scoring engine (unmodified). Storefronts and industrial sites blend two readings: resident workers compared with local jobs of that kind (Forrester labor ratio, LR = workers / jobs) and local job growth, 2019 to 2023 (Forrester enterprise-growth multiplier). The nine-bar detail is listed under homes; storefronts and industrial sites list their own inputs.",
} as const;

// Sub-bar labels and badge: Modeler spec v1.1 section 3.1 (proposed plain-English labels). Headline labels stay Legal's.
export const SECTOR_COPY: Record<"C" | "I", string> = {
  C: "Shops, offices & services: retail, information, finance, real estate, professional and admin services, education, health care, arts, food and lodging, other services. Data centers are left out.",
  I: "Factories, warehouses & transport: manufacturing, wholesale trade, transportation and warehousing.",
};
export const HOUSING_COPY = {
  heading: "The three housing readings behind this figure",
  note: "Homes is the average of these three readings from the scoring engine. A reading at 0 or 100 has reached the end of the scale.",
};

export const SUB_COPY = {
  workers: "Local workers needing jobs here",
  growth: "Job growth here (2019 to 2023)",
  jobCenter: "Job center: more jobs than residents, workers commute in",
  jobCenterRule: "Shown when resident workers per local job are below 0.8 times the U.S. ratio, with at least 50 workers and 50 jobs.",
  growthMissing: "Job growth not available: this county\u2019s code differs between the 2019 and 2023 business files, so the headline uses the worker reading alone.",
  note: "A low reading in a job center means no unmet local-worker demand: the county already has more jobs than its residents fill. It does not mean no business demand.",
} as const;

/** "Lower than about 99 of 100 U.S. counties" from a 0-100 percentile. */
export function percentileText(p: number | null | undefined): string | null {
  if (p == null) return null;
  const r = Math.round(p);
  if (r >= 99) return "Higher than about 99 of 100 U.S. counties";
  if (r <= 1) return "Lower than about 99 of 100 U.S. counties";
  return r >= 50 ? `Higher than about ${r} of 100 U.S. counties` : `Lower than about ${100 - r} of 100 U.S. counties`;
}

/** Growth-missing note with this county's own reason (FactChecker P15), or null when growth is present. */
export function growthMissingText(c: CountyRec, k: "C" | "I", meta: CountyRciMeta): string | null {
  const code = c.gx?.[k]; if (!code) return null;
  return meta.reason_codes[code] ?? code;
}

/** Inputs behind C or I (Auditor finding 4): the worker-to-jobs ratio and job growth, not engine bars. */
export function inputRows(c: CountyRec, k: "C" | "I"): { label: string; value: string; source: string }[] {
  const w = c.w; const j = k === "C" ? c.Cj : c.Ij; const lr = k === "C" ? c.LR_C : c.LR_I; const g = (k === "C" ? c.Cg : c.Ig)?.[3];
  const n = (x: number) => x.toLocaleString("en-US");
  const rows: { label: string; value: string; source: string }[] = [];
  if (w) {
    const [W, J] = k === "C" ? [w[0], w[1]] : [w[2], w[3]];
    rows.push({ label: "Resident workers of this kind", value: n(W), source: "ACS 2020-2024, table C24070, county, estimate" });
    rows.push({ label: "Local jobs of this kind, 2023", value: n(J), source: "County Business Patterns 2023, county" });
  }
  rows.push({ label: "Workers per local job (ratio)", value: lr == null ? "n/a" : lr.toFixed(2), source: "computed from the two rows above" });
  if (j) rows.push({ label: "Local jobs of this kind, 2019 to 2023", value: `${n(j[0])} to ${n(j[1])}`, source: "County Business Patterns 2019 and 2023, county" });
  rows.push({ label: "Job growth per year (log)", value: g == null ? "n/a" : `${(g * 100).toFixed(1)}%`, source: "computed: ln(jobs 2023 / jobs 2019) / 4" });
  const d = driverText(k === "C" ? c.Cd : c.Id);
  if (d) rows.push({ label: "Largest sector change", value: d.replace(/^Biggest change: /, ""), source: "County Business Patterns 2019 and 2023, NAICS 2-digit" });
  return rows;
}

/** Detail-table value with units for dollar-denominated Census statistics (Auditor N3). */
export function detailValue(feature: string, v: number | null | undefined): string {
  if (v == null) return "n/a";
  if (feature === "median_gross_rent" || feature === "per_capita_income") return `$${Math.round(v).toLocaleString("en-US")} (ACS 2020\u201324, county, estimate)`;
  return String(v);
}

export const LOW_N_TEXT = "Low count: fewer than 500 local jobs or resident workers of this kind, so read this figure with care.";
export const BAR_ORDER: GroupKey[] = ["R", "C", "I"];

/** Bars are 0-100 with 50 = typical U.S. county. +-12.5 matches the engine's +-0.25 band on its -1..1 scale. */
export function describe(v: number | null | undefined): string {
  if (v == null) return "Not scorable";
  if (v >= 62.5) return "above the typical county";
  if (v <= 37.5) return "below the typical county";
  return "near the typical county";
}

export function fmt(v: number | null | undefined): string {
  return v == null ? "Not scorable" : String(Math.round(v));
}

/** Diverging colour (blue below 50, amber above), grey when not scorable. Not red/green: no good/bad reading. */
export function colorFor(v: number | null | undefined): string {
  if (v == null) return "#d4d4d8";
  const t = Math.max(-1, Math.min(1, (v - 50) / 30));
  const lerp = (a: number, b: number, k: number) => Math.round(a + (b - a) * k);
  const mid = [245, 245, 244], lo = [37, 99, 235], hi = [217, 119, 6];
  const [c, k] = t < 0 ? [lo, -t] : [hi, t];
  return `rgb(${lerp(mid[0], c[0], k)},${lerp(mid[1], c[1], k)},${lerp(mid[2], c[2], k)})`;
}

/** Which sources feed a group. Housing bars use ACS only; business and labor bars also use County Business Patterns. */
export function sourcesFor(group: GroupKey, meta: CountyRciMeta): SourceMeta[] {
  return group === "R" ? [meta.sources.acs] : [meta.sources.cbp, meta.sources.cbp_2019, meta.sources.acs_industry];
}

export function isStale(src: SourceMeta, today = new Date()): boolean {
  return !!src.expires_on && today.getTime() > Date.parse(src.expires_on + "T23:59:59Z");
}

export function sourceLine(group: GroupKey, meta: CountyRciMeta, today = new Date()): string {
  return sourcesFor(group, meta)
    .map((s) => {
      const name = s.label.split(",")[0].replace(/ \(.*/, "");
      return `${name} ${s.vintage}${s.expires_on ? `, reviewed until ${s.expires_on}` : ""}${isStale(s, today) ? " (past review date: stale)" : ""}`;
    })
    .join("; ");
}

export function reasonText(c: CountyRec, k: GroupKey, meta: CountyRciMeta): string | null {
  const code = c.x?.[k];
  return code ? (meta.reason_codes[code] ?? code) : null;
}

export function groupValue(c: CountyRec, k: GroupKey): number | null {
  return c[k] ?? null;
}

/** Sub-bars for a group (C or I). */
export function subBars(c: CountyRec, k: GroupKey): { workers: SubBar | undefined; growth: GrowthBar | undefined } {
  return k === "C" ? { workers: c.Cw, growth: c.Cg } : k === "I" ? { workers: c.Iw, growth: c.Ig } : { workers: undefined, growth: undefined };
}

/** "134,356 resident workers vs 57,055 local jobs" for C and I (the raw ratio behind the bar). */
export function ratioLine(c: CountyRec, k: GroupKey): string | null {
  if (!c.w || k === "R") return null;
  const [wc, jc, wi, ji] = c.w;
  const [W, J, lr] = k === "C" ? [wc, jc, c.LR_C] : [wi, ji, c.LR_I];
  if (lr == null) return null;
  return `${W.toLocaleString("en-US")} resident workers of this kind vs ${J.toLocaleString("en-US")} local jobs of this kind (ratio ${lr.toFixed(2)})`;
}

// ---- display labels: Legal pr2_pr3_page_wording_20261201.md rev. 9:34 PM ET (sha256 8e89d532...87fc), section 1, verbatim ----
// Engine bar keys and names stay in code and data only; visible text uses these neutral group labels.
export const HOUSING_LABELS: Record<string, string> = {
  housing_premium: "Housing group A",
  housing_worker: "Housing group B",
  housing_underemployed: "Housing group C",
};
export const HOUSING_TOOLTIP = "Model housing group based on home costs and area-level resident measures (job types, unemployment and poverty rates). It describes the area as a whole, not any person, household or home.";
export const FEATURE_LABELS: Record<string, string> = {
  premium_ratio: "Housing group A input (ratio)",
  worker_ratio: "Housing group B input (ratio)",
  underemployed_over_older_ratio: "Housing group C input (ratio)",
  vacancy_rate: "Vacancy rate",
  median_gross_rent: "Median gross rent",
};
// Auditor N-R6-a (PR2): BAR_NOTE_DISPLAY removed. The labor bars are not shown anywhere on the page, so the Legal
// "Surplus = ..." override had no place to render; engine bar notes are never shown. county_rci.json is unchanged.
// safeHover stays: it guards the live formula hover in the nine-bar detail table (CountyBarsPanel).
export const HOVER_BANNED = [/low-income homes/i, /poor areas/i, /low-income/i, /\bidle\b/i, /\bstress/i, /underemployed/i];
/** Hover text from data passes only when it has none of the hover-banned words. */
export function safeHover(s: string | null | undefined): string | undefined { return s && !HOVER_BANNED.some((r) => r.test(s)) ? s : undefined; }
/** FactChecker growth-blank fix (UI only; county_rci.json meta text deferred to a later PR per the Auditor's round-3 ruling (a)). */
export const GROWTH_BLANK_JUDGMENT = "C and I are a 50/50 blend of a worker-to-jobs reading and a 2019-2023 job-growth reading (AP-8). Growth is blank for any of three reasons: the county code changed between the 2019 and 2023 files (Connecticut, some Alaska areas; no crosswalk is applied); the business files show zero jobs of that kind in 2019 or 2023; or there are fewer than 50 jobs of that kind in either year (AP-21).";
export function judgmentDisplay(j: string): string { return /^C and I are a 50\/50 blend/.test(j) ? GROWTH_BLANK_JUDGMENT : j; }
export function barLabel(key: string): string { return HOUSING_LABELS[key] ?? key.replace(/_/g, " "); }
export function featureLabel(key: string): string { return FEATURE_LABELS[key] ?? key.replace(/_/g, " "); }

// ---- banned words (Legal section 1.5 + Charter v2) for rendered public copy ----
export const BANNED_PATTERNS: RegExp[] = [
  /\binvest(?:s|ed|ing|ment|ments|or|ors)?\b/i, /\breturns?\b/i, /\bROI\b/, /\bAPR\b/, /\byield\b/i, /\bdividends?\b/i,
  /\bprices?\b/i, /\btokens?\b/i, /\braise\b/i, /\bprofit\b/i, /\bgains?\b/i, /\bappreciation\b/i, /\bguaranteed?\b/i,
  /coming soon/i, /\bwaitlist\b/i, /\bsign[- ]?up\b/i, /\bblight(?:ed)?\b/i, /\bslum\b/i, /\bdistressed\b/i, /\bangier\b/i, /\bappraisal\b|\bappraised\b|\bvaluation\b/i,
  /\$\s?\d/, /\bhelp fund\b/i, /\bescrow\b/i, /\bspv\b/i, /founder economics/i, /\btokeniz/i, /\bwaitlist/i, /\bunderemployed\b/i, /\blow-income\b/i, /\bpoor areas\b/i, /\bdistressed\b/i, /\bblighted\b/i, /\bback(?:ing)? (?:this|a|the) project/i,
];
// Phrases that Legal explicitly allows in negative form only.
const ALLOWED_NEGATIONS: RegExp[] = [
  /not an appraisal(?:, a valuation)?/gi, /not a valuation/gi, /not a finding that any property or area is blighted or distressed/gi,
  /not an offer/gi, /\$[\d,]+ \(ACS 2020\u201324, county, estimate\)/g, /not a recommendation to buy, sell, rent, or back anything/gi,
];
export function bannedHits(text: string): string[] {
  let t = text;
  for (const a of ALLOWED_NEGATIONS) t = t.replace(a, " ");
  const hits: string[] = [];
  for (const re of BANNED_PATTERNS) { const m = t.match(re); if (m) hits.push(m[0]); }
  return hits;
}

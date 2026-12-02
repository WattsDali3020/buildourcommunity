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
  w?: [number, number, number, number]; // W_C, J_C, W_I, J_I (resident workers and CBP jobs)
  Cw?: SubBar; Cg?: GrowthBar; Iw?: SubBar; Ig?: GrowthBar; // C and I sub-bars (spec v1.1, AP-8)
  wj?: [number, number]; // all employed residents (ACS C24010), all local jobs (CBP 2023)
  job_center?: true;
  dc?: number; // data-center jobs (NAICS 518210) removed from C
  Cd?: Driver; Id?: Driver; // top growth driver per bar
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
export const COPY = {
  header: "County early estimates",
  subhead:
    "Choose a county to see early estimates for homes, storefronts and local businesses, and industrial sites. Educational. Proposed design, not live, not an offer.",
  perBar: "Early estimate \u2014 model output, not an appraisal, not a valuation, not advice.",
  whatItIs:
    "Early, automated estimates for educational use. Uses this county\u2019s own public data, compared with all US counties.",
  whatItIsNot:
    "Not an appraisal, a valuation, a market analysis, a credit or underwriting decision, or legal, planning, or tax advice. Not a ranking of owners or of private properties. Not a finding that any property or area is blighted or distressed. Not a government designation. Not a score of a specific project. Not a recommendation to buy, sell, rent, or back anything. Not an offer.",
  missing:
    "Not scorable. We only use that county\u2019s own data. We do not show a guessed number.",
  countyIntro:
    "The bars below are early estimates for this county only. They are about homes, storefronts and local businesses, and industrial sites and jobs.",
  barLabels: {
    R: "Homes (residential)",
    C: "Storefronts and local businesses (commercial)",
    I: "Industrial sites and jobs (industrial)",
  } as Record<GroupKey, string>,
  barNote:
    "If a bar cannot be computed from this county\u2019s own data, it shows \u201cNot scorable\u201d for that bar only; nothing is filled from another county.",
  runLabel: "ANALOG \u2014 no project run. Data build of Dec 1, 2026 (America/New_York); not a scoring run.",
} as const;

// Builder-added method notes (NOT Legal text; flagged in the PR). Peer-relative scores need these to be accurate.
export const METHOD_NOTES = {
  scale:
    "Scale: 0 to 100, 50 is the typical county. Two standard deviations from typical reach 0 or 100. For storefronts and industrial sites the headline blends two readings equally: resident workers of that kind compared with local jobs of that kind, and local job growth from 2019 to 2023. It is not a forecast.",
  engine:
    "Method: homes use the three housing bars of the nine-bar Forrester Urban Dynamics scoring engine (unmodified). Storefronts and industrial sites blend two readings: resident workers compared with local jobs of that kind (Forrester labor ratio, LR = workers / jobs) and local job growth, 2019 to 2023 (Forrester enterprise-growth multiplier). The nine bars are listed under each figure.",
} as const;

// Sub-bar labels and badge: Modeler spec v1.1 section 3.1 (proposed plain-English labels). Headline labels stay Legal's.
export const SECTOR_COPY: Record<"C" | "I", string> = {
  C: "Shops, offices & services: retail, information, finance, real estate, professional and admin services, education, health care, arts, food and lodging, other services. Data centers are left out.",
  I: "Factories, warehouses & trucking: manufacturing, wholesale trade, transportation and warehousing.",
};
export const HOUSING_COPY = {
  heading: "The three housing readings behind this figure",
  note: "Homes is the average of these three readings from the scoring engine. A reading at 0 or 100 has reached the end of the scale.",
};

export const SUB_COPY = {
  workers: "Local workers needing jobs here",
  growth: "Job growth here (2019 to 2023)",
  jobCenter: "Job center: more jobs than residents, workers commute in",
  jobCenterRule: "Shown when resident workers per local job are below 0.8 times the U.S. ratio.",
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

export const LOW_N_TEXT = "Low count: fewer than 500 local jobs of this kind, so read this figure with care.";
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

// ---- banned words (Legal section 1.5 + Charter v2) for rendered public copy ----
export const BANNED_PATTERNS: RegExp[] = [
  /\binvest(?:s|ed|ing|ment|ments|or|ors)?\b/i, /\breturns?\b/i, /\bROI\b/, /\bAPR\b/, /\byield\b/i, /\bdividends?\b/i,
  /\bprices?\b/i, /\btokens?\b/i, /\braise\b/i, /\bprofit\b/i, /\bgains?\b/i, /\bappreciation\b/i, /\bguaranteed?\b/i,
  /coming soon/i, /\bwaitlist\b/i, /\bsign[- ]?up\b/i, /\bblight(?:ed)?\b/i, /\bslum\b/i, /\bdistressed\b/i, /\bangier\b/i, /\bappraisal\b|\bappraised\b|\bvaluation\b/i,
  /\$\s?\d/, /\bhelp fund\b/i, /\bback(?:ing)? (?:this|a|the) project/i,
];
// Phrases that Legal explicitly allows in negative form only.
const ALLOWED_NEGATIONS: RegExp[] = [
  /not an appraisal(?:, a valuation)?/gi, /not a valuation/gi, /not a finding that any property or area is blighted or distressed/gi,
  /not an offer/gi, /not a recommendation to buy, sell, rent, or back anything/gi,
];
export function bannedHits(text: string): string[] {
  let t = text;
  for (const a of ALLOWED_NEGATIONS) t = t.replace(a, " ");
  const hits: string[] = [];
  for (const re of BANNED_PATTERNS) { const m = t.match(re); if (m) hits.push(m[0]); }
  return hits;
}

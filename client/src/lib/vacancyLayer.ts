// PR3: "Empty or worn-out buildings" layer (ACS only). Pure TypeScript (no React, no DOM).
// Educational. Proposed design, not live, not an offer.
// Data: client/public/data/vacancy/{us_counties,13_tract,26_tract,54_tract}.json, built by scripts/data/vacancy/build_vacancy_layer.py
// from the Modeler's run DV-e8eb718-20261201 (distress_check.py, FROZEN PR3), shipped and shown as DV-e8eb718-20261201-r01 (Auditor R1-1); widened to every county in
// GA/MI/WV by a path-and-export-only patch). Percentile = share of peers strictly below (bisect_left/n), not mid-rank.
// This layer does NOT change the demand bars (AP-15) and there is no composite (AP-16): two readings, shown separately.
// Wording: Legal pr2_pr3_page_wording_20261201.md sec. 3 (sha 8e89d532), verbatim where marked LEGAL; percentile tooltip
// verbatim from the Modeler's distress_vacancy_feed.md sec. 5 (FactChecker v6); lines marked BUILDER are flagged for Legal.

export const VACANCY_RUN_ID = "DV-e8eb718-20261201-r01";  // Auditor R1-1: displayed/shipped label; Modeler files keep the bare ID
export const VACANCY_RUN_KIND = "COUNTY RUN";
export const VACANCY_STATES = ["13", "26", "54"] as const;

export type VacReading = { n: number; d: number; s: number; p: number | null } | { x: "units" | "pop" | "small" | "comp" | "missing" };
export type VacPair = { o: VacReading; b: VacReading };
export interface VacMeta { run_id: string; run_kind: string; source: string; tables: { o: string; b: string }; percentile: string }
export interface VacCountyFile extends VacMeta { level: "county"; peer: { group: string; n: number }; counties: Record<string, VacPair> }
export interface VacTractFile extends VacMeta {
  level: "tract"; state: string;
  peers: Record<string, { mode: "county" | "state_fallback"; n: number; in_county_pool: number }>;
  tracts: Record<string, VacPair>;
}
export type ReadingKey = "o" | "b";

export const VACANCY_COPY = {
  /** LEGAL sec. 3 (hub-requested layer name). */
  layerName: "Empty or worn-out buildings",
  /** LEGAL sec. 3 title; the county form is BUILDER (same words, "county"). */
  title: (where: "census tract" | "county") => `Empty or worn-out buildings in this ${where}`,
  /** LEGAL sec. 3 intro, placeholders filled with the tables and vintage. */
  intro: "These figures are counts or shares of housing units listed as vacant in the American Community Survey (B25004 / B25001, 2020-2024). They are not a finding about the condition of any particular building, and they are not a blight or redevelopment designation.",
  /** BUILDER: the second reading is not a vacancy count, so it gets its own one-line intro. */
  introAge: "The second reading counts housing units by the year they were built (American Community Survey B25034, 2020-2024). A building\u2019s age is not a finding about its condition.",
  /** LEGAL pr23_vacancy_strings_check_20261202.md (sha 95a5e604): pre-1960 subheading, verbatim; the age-not-condition line stays. */
  ageHeading: "Older housing (built before 1960)",
  ageNotCondition: "A building\u2019s age is not a finding about its condition.",
  /** BUILDER: separate readings, never combined; independent of the demand bars. */
  separate: "The two readings are shown separately and are never combined into one score. This layer does not change the demand bars.",
  /** Other-vacant sub-label from the Modeler (distress_vacancy_feed.md sec. 3); pre-1960 subheading is Legal's ageHeading. */
  readingLabel: { o: "Homes vacant for other reasons (not for rent, sale or seasonal)", b: "Older housing (built before 1960)" } as Record<ReadingKey, string>,
  /** LEGAL sec. 3 "When displayable", placeholders filled. */
  displayO: (where: string, n: number, s: number, d: number) =>
    `In this ${where}, ${fmt(n)} housing units were listed as vacant in ACS table B25004 (\u201cOther vacant\u201d), 2020-2024. Share: ${s.toFixed(1)}% of ${fmt(d)} housing units (ACS table B25001, 2020-2024). Early estimate \u2014 source count, not an appraisal, not a valuation, not advice.`,
  /** BUILDER, same frame as LEGAL "When displayable", for the year-built reading. */
  displayB: (where: string, n: number, s: number, d: number) =>
    `In this ${where}, ${fmt(n)} housing units were built before 1960 according to ACS table B25034, 2020-2024. Share: ${s.toFixed(1)}% of ${fmt(d)} housing units (ACS table B25034, 2020-2024). Early estimate \u2014 source count, not an appraisal, not a valuation, not advice.`,
  /** LEGAL sec. 3 "When not displayable", verbatim. */
  notDisplayable: "Not scorable. The count is suppressed because it is too small to display without identifying individual properties, or required own-county ACS data are missing or have no usable vintage.",
  /** Modeler distress_vacancy_feed.md sec. 5 (FactChecker v6), verbatim. */
  pctTooltip: "The percentile is the share of other areas in the same comparison group with a strictly lower rate. It is not a score and not a label for any home or owner.",
  /** Comparison groups: Modeler sec. 5 wording. */
  groupUS: "US counties with at least 50 housing units",
  groupCounty: "census tracts in this county with population of at least 300 and at least 50 housing units",
  groupState: (state: string) => `census tracts in ${state} with population of at least 300 and at least 50 housing units; this county has too few to compare internally`,
  pctLine: (p: number, group: string) => `Percentile: ${p.toFixed(1)}, compared with ${group}.`,
  runLabel: `Run label: COUNTY RUN, DV-e8eb718-20261201-r01 \u2014 December 1, 2026 (America/New_York).`,
  source: "U.S. Census Bureau \u2014 American Community Survey 5-year, tables B25004, B25001 and B25034 \u2014 2020-2024 \u2014 used for: Empty or worn-out buildings.",
  /** LEGAL pr23 check (95a5e604) optional line, next to the source notes. */
  moeNote: "ACS figures are survey estimates with margins of error; small areas can swing year to year.",
  /** BUILDER states. */
  blockGroups: "This layer is built for counties and census tracts; switch the geography to census tracts to see neighborhood figures.",
  notBuiltState: "Neighborhood figures for this layer are built for Georgia, Michigan and West Virginia only; the county figures below cover every US county.",
  loadFailed: "The figures for this layer could not be loaded. Try again later.",
  pickCounty: "Pick a county to see this layer.",
  pinPrompt: "Pin a census tract on the map or from the list to see its figures here.",
} as const;

/** Words that must never label this layer (Legal sec. 3 + sec. 4). "blight" may appear only inside Legal's own intro sentence. */
export const VACANCY_BANNED = [/\bblighted\b/i, /\bslum/i, /\bdistress/i, /pocket of blight/i, /\binvest/i, /\breturns?\b/i, /\bROI\b/, /\bprice\b/i, /\byield\b/i, /\bprofit/i, /\$\s?\d/];
export function vacancyBannedHits(text: string): string[] {
  const t = text.split(VACANCY_COPY.intro).join(" ");
  return [...VACANCY_BANNED.filter((r) => r.test(t)).map(String), ...(/\bblight\b/i.test(t) ? ["blight outside Legal intro"] : [])];
}

function fmt(n: number): string { return Math.round(n).toLocaleString("en-US"); }

/** Strictly-below percentile (the generator's formula), exported so tests can check it against the shipped numbers. */
export function strictlyBelowPct(sortedPeers: number[], x: number): number {
  let lo = 0, hi = sortedPeers.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sortedPeers[m] < x) lo = m + 1; else hi = m; }
  return Math.round((1000 * lo) / sortedPeers.length) / 10;
}

export function isShown(r: VacReading): r is { n: number; d: number; s: number; p: number | null } { return !("x" in r); }

/** One reading as plain sentences: either the displayable text plus a percentile line, or Legal's not-displayable text. Never a fill. */
export function readingText(k: ReadingKey, r: VacReading | undefined, where: string, group: string): { body: string; pct: string | null } {
  if (!r || !isShown(r)) return { body: VACANCY_COPY.notDisplayable, pct: null };
  const body = k === "o" ? VACANCY_COPY.displayO(where, r.n, r.s, r.d) : VACANCY_COPY.displayB(where, r.n, r.s, r.d);
  return { body, pct: r.p == null ? null : VACANCY_COPY.pctLine(r.p, group) };
}

export function tractGroup(file: VacTractFile, tract: string, state: string): string {
  const p = file.peers[tract.slice(0, 5)];
  return p?.mode === "state_fallback" ? VACANCY_COPY.groupState(state) : VACANCY_COPY.groupCounty;
}

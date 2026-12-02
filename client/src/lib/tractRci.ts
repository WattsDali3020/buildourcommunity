// Tract / block-group zoom (PR2): types, copy, geometry decoding and helpers. Pure TypeScript (no React, no DOM, no Leaflet).
// Educational. Proposed design, not live, not an offer.
// Data: client/public/data/tract-rci/<state>_<tract|bg>.json, built by scripts/data/tract_rci/build_tract_rci.py
// then scripts/data/tract_rci/apply_r02.py, which copies the Modeler's r02 values (run RCI-TRACT-e8eb718-20261201-r01, COUNTY RUN;
// floor <50 -> null, 50-149 LOW_N, same-county peers, JOB_CENTER vs county ratio, no neighbour fill). Page text: equation_spec.md
// v1.3-r04 as restamped 11:24 PM ET Dec 1, 2026 (sha256 ce619dc2...); numbers pinned to county v1.3-r02 (ea1f4855...).
// Changelog: Dec 1, 2026 11:30 PM ET, label-only data change: run ID RCI-TRACT-e8eb718-20261201 -> RCI-TRACT-e8eb718-20261201-r01 and
// kind ANALOG -> COUNTY RUN (hub R1-2). No value changed: 23,215 scored areas re-diffed against the Modeler re-run, 0 value diffs.
import type { GroupKey } from "@/lib/countyRci";

export type Level = "county" | "tract" | "bg";
export type ShadeLevel = Exclude<Level, "county">;

export interface AreaRec {
  g: string; // 11-digit tract or 12-digit block-group GEOID
  pop?: number | null;
  R?: number | null; C?: number | null; I?: number | null; // 0-100, 50 = typical area in the comparison group (Modeler tract v1.3)
  Cs?: [number | null, number | null]; Is?: [number | null, number | null]; // [workers sub-bar, growth sub-bar]
  w?: [number, number, number, number, number, number]; // W_C, J_C, J_C0, W_I, J_I, J_I0 (LODES)
  p?: [PeerCode, number]; // comparison group code and its size (areas with pop >= 300 in this county)
  wj?: [number | null, number | null]; // resident workers per local job: this area, this county (LODES C000)
  Rs?: [number | null, number | null, number | null]; // housing sub-bars, engine scores -1..+1: higher-cost, mid-range, lower-cost homes
  jc?: 1; ln?: string[]; nj?: string[]; rp?: 1; f?: string[]; // ln: Modeler LOW_N ("C", "I", "C_growth", "I_growth")
  ne?: GroupKey[]; // bars the Modeler nulled as "not enough data" (C/I: fewer than 50 workers or jobs; R: fewer than 2 housing bars)
  nf?: [number, number]; // new-firm job share (firm age 0-5 years), z
  x?: "POP_UNDER_300" | "NO_LODES" | "NO_ACS_ROW";
  q: number[][][]; // compact geometry (polygons -> rings -> delta-encoded ints)
}
export type PeerCode = "c" | "s" | "s0";
export interface AreaFile { format: "tract-rci-compact-1"; scale: number; level: ShadeLevel; state: string; features: AreaRec[] }
export interface StateEntry { postal?: string; lodes_year?: number; growth_from?: number; note?: string | null; lodes_year_fallback?: boolean; lodes_note?: string | null; data_center_limitation?: string; files: Record<ShadeLevel, { file: string; bytes: number; features: number }> }
export interface TractIndex {
  run_id: string; label: string; comparison_group: string; data_center_limitation?: string; spec_version?: string; peer_codes?: Record<PeerCode, string>;
  sources: Record<string, { label: string; vintage?: string; release?: string; url?: string }>;
  reason_codes: Record<string, string>; no_lodes_states: Record<string, string>; states: Record<string, StateEntry>;
}

// ---- zoom-driven geography (UX pattern 2). AUTO_PICK: Leaflet zoom integers ----
export const ZOOM = { tract: 9, bg: 12, parcelStub: 15 } as const;
export function levelForZoom(z: number, lock: Level | null): Level {
  if (lock) return lock;
  return z >= ZOOM.bg ? "bg" : z >= ZOOM.tract ? "tract" : "county";
}

// ---- copy: Legal pr2_pr3_page_wording_20261201.md rev. 9:34 PM ET (sha256 8e89d532...87fc), section 2, VERBATIM. Do not edit without a new Legal file. ----
export const LEGAL_PR2_SHA256 = "8e89d53297aa8a0e5be7f719d7dcbb7fcc20f66321657edf8919cf7253e687fc";
const kind = (lvl: ShadeLevel) => (lvl === "tract" ? "census tract" : "block group");
const Kind = (lvl: ShadeLevel) => (lvl === "tract" ? "Census tract" : "Block group");
export const LEGAL_PR2 = {
  header: "Neighborhood early estimates",
  /** Legal: omit the last sentence when the county-page disclaimer already showed (it always has on /map). */
  subhead: (lvl: ShadeLevel, county: string, state: string, firstView = false) =>
    `Early estimates for this ${kind(lvl)} in ${county}, ${state}.${firstView ? " Educational. Proposed design, not live, not an offer." : ""}`,
  title: (lvl: ShadeLevel, nameOrGeoid: string, county: string, state: string) => `${Kind(lvl)} ${nameOrGeoid}, ${county}, ${state}`,
  rankCounty: "Each bar shows how this neighborhood ranks against other neighborhoods in this county; it is not a count or dollar amount of demand.",
  rankState: (state: string) => `Each bar shows how this neighborhood ranks against other neighborhoods in ${state}; this county has too few to compare internally. It is not a count or dollar amount of demand.`,
  intro: "These figures use this county\u2019s own public data for this geography. They are not a ranking of individual homes, storefronts, or sites, and they are not a score of any one property.",
  bars: { R: "Homes (residential)", C: "Storefronts and local businesses (commercial)", I: "Factories, warehouses & transport (industrial)" } as Record<GroupKey, string>,
  perBar: "Early estimate \u2014 model output, not an appraisal, not a valuation, not advice.",
  notScorable: "Not scorable.",
  nullReason: "Not enough data. This area has fewer than 50 workers or 50 jobs of this kind, so we do not show a number.",
  groupCounty: "other neighborhoods in this county",
  groupState: (state: string) => `other neighborhoods in ${state}`,
  source: (name: string, dataset: string, vintage: string, usedFor: string) => `${name} \u2014 ${dataset} \u2014 ${vintage} \u2014 used for: ${usedFor}.`,
} as const;

/** Builder text, NOT from the Legal file (flagged for Legal): the s0 case (homes compared within the state because a housing input does not vary in this county). */
export const S0_NOTE = (state: string) => `For homes only, the comparison is with neighborhoods in ${state}, because a housing input does not vary within this county.`;

export const TRACT_COPY = {
  zoomPrompt: "Zoom to a census tract or block group in this county.",
  notScorable: LEGAL_PR2.notScorable,
  legendTitle: (lvl: Level) => lvl === "county" ? "Counties, compared with all US counties" : lvl === "tract" ? "Census tracts, compared with other neighborhoods in this county" : "Block groups, compared with other neighborhoods in this county",
  valueLine: (v: number) => `${Math.round(v)} of 100 \u00b7 ${v >= 55 ? "above" : v <= 45 ? "below" : "near"} the typical neighborhood in its comparison group`,
  lock: "Keep this geography while zooming",
  parcelStub: "Property-level layer: not built. No parcel data is loaded or shown on this map.",
  compareHint: "Pin up to two areas in this county to compare them side by side.",
  mixedRefused: "Compare only two areas of the same kind in the same county.",
  notBuiltState: "Neighborhood detail is built for Georgia, Michigan and West Virginia in this pilot. Other states show county bars only.",
} as const;

/** The Legal rank line for the comparison group actually used for this area. */
export function rankLine(peer: PeerCode, stateName: string): string {
  return peer === "s" ? LEGAL_PR2.rankState(stateName) : LEGAL_PR2.rankCounty;
}
export function comparisonText(lvl: ShadeLevel, peer: PeerCode, stateName: string): string {
  return peer === "s0" ? `${LEGAL_PR2.rankCounty} ${S0_NOTE(stateName)}` : rankLine(peer, stateName);
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** "Census Tract 904.02" / "Block Group 1, Census Tract 904.02" from the GEOID. */
export function areaName(g: string): string {
  const t = g.slice(5, 11); const base = String(parseInt(t.slice(0, 4), 10)); const suf = t.slice(4);
  const tract = `Census Tract ${base}${suf === "00" ? "" : "." + suf}`;
  return g.length === 12 ? `Block Group ${g[11]}, ${tract}` : tract;
}

/** Decode compact geometry into GeoJSON (Polygon or MultiPolygon, lon/lat). */
export function decodeGeometry(q: number[][][], scale: number): GeoJSON.Polygon | GeoJSON.MultiPolygon {
  const polys = q.map((poly) => poly.map((ring) => {
    const out: [number, number][] = []; let x = 0, y = 0;
    for (let i = 0; i < ring.length; i += 2) { x += ring[i]; y += ring[i + 1]; out.push([x / scale, y / scale]); }
    return out;
  }));
  return polys.length === 1 ? { type: "Polygon", coordinates: polys[0] } : { type: "MultiPolygon", coordinates: polys };
}

export function toFeatureCollection(file: AreaFile, countyFips: string): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: file.features.filter((f) => f.g.startsWith(countyFips)).map((f) => ({ type: "Feature", id: f.g, properties: { g: f.g }, geometry: decodeGeometry(f.q, file.scale) })),
  };
}

/** Shading value = the area's own bar (comparison group: same county). Never taken from a neighbour: missing -> null (grey). */
export function shadeValue(a: AreaRec | undefined, bar: GroupKey): number | null {
  return a?.[bar] ?? null;
}

/** Why a bar is not shown for this area, in plain words, or null when it is shown. */
export function areaReason(a: AreaRec, bar: GroupKey, idx: TractIndex): string | null {
  if (a.x) return idx.reason_codes[a.x] ?? a.x;
  if (a[bar] == null) {
    if (bar !== "R") return LEGAL_PR2.nullReason;
    return "This figure cannot be computed from this area\u2019s own data.";
  }
  return null;
}

export function sourceLineTract(idx: TractIndex, st: string): string {
  const e = idx.states[st]; const ly = e?.lodes_year;
  const lodes = ly ? `LODES 8.5 ${ly}${e?.growth_from ? ` (growth from ${e.growth_from})` : ""}${e?.note ? `, ${e.note}` : ""}` : "LODES: not enough data";
  return `American Community Survey 2020-2024 (tracts and block groups, estimates; file downloads); ${lodes}; Census cartographic boundaries 2024.`;
}

/** Estimate / margin-of-error label (UX acceptance item 5). */
export const MOE_NOTE = "Estimates: built from American Community Survey 5-year survey estimates, which have margins of error, and LODES job counts, which are modeled and subject to error. Small areas have wider margins.";
/** r02 floor: 50-149 workers or jobs of this kind -> LOW_N (below 50 the bar is not shown). Builder text, flagged for Legal. */
export const LOW_N_TRACT = "Low count: between 50 and 149 local workers or jobs of this kind here (now, or in the growth start year), so read this figure with care.";

/** LODES year shown on every tract / block-group card and popover (Modeler lodes_year / lodes_year_fallback). Builder text, flagged for Legal. */
// Wording: Legal pr21_builder_strings_check_20261201.md (sha cb1cb183) item 2, verbatim with the year and state filled in.
export function lodesYearText(e: StateEntry | undefined, stateName: string): string {
  if (!e?.lodes_year) return "Job data: Census job-location data (LODES) is not available for this state.";
  if (e.lodes_year_fallback) return `Job data year: LODES ${e.lodes_year}, an older year, because ${stateName}\u2019s newer job-location files are not published. Growth from ${e.growth_from}.`;
  return `Job data year: Census job-location data (LODES) ${e.lodes_year}, growth from ${e.growth_from}.`;
}
/** Modeler data_center_limitation "LODES is 2-digit; 518210 cannot be removed": Legal's optional plainer wording (cb1cb183 item 3),
 *  plus FactChecker: the 518210 clause is our inference from the sector coding, so the page says so. */
export const DATA_CENTER_NOTE = "Limit: Census job-location data (LODES) groups jobs only by broad industry sector, so data-center jobs (NAICS 518210) can\u2019t be removed from these counts. This is our inference from how LODES codes industries, not a Census Bureau statement.";
/** County-level sector note that must not appear on tract or block-group cards (Legal cb1cb183 item 3). */
export const COUNTY_ONLY_DATA_CENTER_CLAUSE = "Data centers are left out.";
/** Run label on tract and block-group cards (Legal cb1cb183 + hub 11:22 PM: COUNTY RUN, uppercase run ID). */
export const TRACT_RUN_KIND = "COUNTY RUN";
export const runLabelTract = (runId: string) => `Run label: ${TRACT_RUN_KIND}, ${runId}`;
/** Hub R1-2 changelog for the neighborhood figures (kept here, not in countyRci.ts, so #21's county files match #10's). */
export const TRACT_CHANGELOG = "Neighborhood figures use run ID RCI-TRACT-e8eb718-20261201-r01, also labeled COUNTY RUN. This is a label change only; no figure changed.";

export const AREA_BAR_SHORT: Record<GroupKey, string> = { R: "Homes", C: "Storefronts and local businesses", I: "Factories, warehouses & transport" };
/** No new commuting or "job surplus" claim (Legal section 2): the rule only, as a plain description. */
export const JOB_CENTER_TRACT = "Job center: fewer resident workers per local job, counting jobs of every kind, than 0.8 times this county\u2019s own ratio (LODES), with at least 50 workers and 50 jobs.";

export interface AreaBarView { bar: GroupKey; value: number | null; subs: [number | null, number | null] | null; reason: string | null; lowN: boolean }
export function areaBars(a: AreaRec, idx: TractIndex): AreaBarView[] {
  return (["R", "C", "I"] as GroupKey[]).map((bar) => ({
    bar, value: a[bar] ?? null, subs: bar === "C" ? a.Cs ?? null : bar === "I" ? a.Is ?? null : null, reason: areaReason(a, bar, idx), lowN: bar !== "R" && !!(a.ln?.includes(bar) || a.ln?.includes(`${bar}_growth`)),
  }));
}
export const STATE_NAMES: Record<string, string> = { "13": "Georgia", "26": "Michigan", "54": "West Virginia" };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
/** Map popover (UX pattern 3): mini-bars plus the Legal rank line, per-bar caveat and source year. Plain HTML string for Leaflet. */
export function popupHtml(a: AreaRec, idx: TractIndex, countyLabel: string): string {
  const st = a.g.slice(0, 2);
  const rows = areaBars(a, idx).map((v) => {
    const txt = v.value == null ? LEGAL_PR2.notScorable : `${Math.round(v.value)} of 100`;
    const half = v.value == null ? 0 : Math.min(50, Math.abs(v.value - 50));
    const bar = v.value == null ? "" : `<div style="position:absolute;top:0;bottom:0;left:${v.value < 50 ? 50 - half : 50}%;width:${half}%;background:${v.value < 50 ? "#1d4ed8" : "#b45309"}"></div>`;
    return `<div style="margin:4px 0"><div style="display:flex;justify-content:space-between;gap:8px;font-size:12px"><span>${esc(LEGAL_PR2.bars[v.bar])}</span><span>${esc(txt)}</span></div>` +
      `<div style="position:relative;height:6px;background:#e5e7eb;border-radius:3px;overflow:hidden" role="img" aria-label="${esc(LEGAL_PR2.bars[v.bar])}: ${esc(txt)}"><div style="position:absolute;left:50%;top:0;bottom:0;width:1px;background:#6b7280"></div>${bar}</div></div>`;
  }).join("");
  const cmp = comparisonText(a.g.length === 12 ? "bg" : "tract", a.p?.[0] ?? "c", STATE_NAMES[st] ?? "this state");
  return `<div style="min-width:220px" data-testid="area-popup"><strong>${esc(areaName(a.g))}</strong><div style="font-size:11px;color:#4b5563">${esc(countyLabel)} \u00b7 ${esc(cmp)}</div>${rows}` +
    `<div style="font-size:11px;color:#4b5563;margin-top:4px">${esc(LEGAL_PR2.perBar)}</div>` +
    `<div style="font-size:11px;color:#4b5563">${esc(MOE_NOTE)}</div>` +
    `<div style="font-size:11px;color:#4b5563" data-testid="popup-lodes-year">${esc(lodesYearText(idx.states[st], STATE_NAMES[st] ?? "this state"))}</div>` +
    `<div style="font-size:11px;color:#4b5563" data-testid="popup-data-center">${esc(DATA_CENTER_NOTE)}</div>` +
    `<div style="font-size:11px;color:#4b5563">${esc(sourceLineTract(idx, st))}</div></div>`;
}

/** Compare mode (UX pattern 5): only two areas of the same kind in the same county. Returns the new pin list or null when refused. */
export function addPin(pins: string[], g: string): string[] | null {
  if (pins.includes(g)) return pins.filter((p) => p !== g);
  const ok = pins.every((p) => p.length === g.length && p.slice(0, 5) === g.slice(0, 5));
  if (!ok) return null;
  return [...pins, g].slice(-2);
}

/** Pattern 4 stub: interface for a future property-level layer. No implementation and no data in this PR. */
export interface ParcelLayerSource { id: string; label: string; minZoom: number; available: false }
export const PARCEL_LAYER_STUB: ParcelLayerSource = { id: "none", label: "Property-level layer (not built)", minZoom: ZOOM.parcelStub, available: false };

const FALLBACK_NAMES: Record<string, string> = { POVERTY: "poverty rate", B25064_001: "median gross rent", B19013_001: "median household income" };
/** BG rows where ACS does not publish a figure use the block group's own parent tract (Modeler tract spec) - never a neighbouring area. */
export function fallbackText(f: string[]): string {
  const names = f.map((k) => FALLBACK_NAMES[k] ?? k).join(", ");
  return `For this block group, the ${names} uses its own census tract\u2019s figure (ACS 2020-2024) because the block-group figure is not published. No neighbouring area\u2019s data are used.`;
}

// ---- Daniel design reference (Dec 1, 2026 9:42 PM ET): pins coloured by type over the demand layer ----
// Pins mark the neighborhood (census tract or block group) with the highest early-estimate reading for each bar in the
// selected county, computed from the shipped area file only. They are not projects, sites or properties, and carry no
// progress, priority, price, vote, jobs, tax or GDP figure (AUTO_PICK; flagged for Legal).
export const PIN_TYPES: Record<GroupKey, { type: string; label: string; color: string }> = {
  R: { type: "housing", label: "Homes", color: "#c2410c" },
  C: { type: "mixed-use", label: "Storefronts and local businesses", color: "#6d28d9" },
  I: { type: "industrial", label: "Factories, warehouses & transport", color: "#a16207" },
};
export interface TopPin { bar: GroupKey; g: string; value: number; lat: number; lng: number; lowN?: boolean }
/** Auditor (non-blocking): a pin on a low-count area says so in its label and marker. */
export const PIN_LOW_N = "Low count: read with care.";
function centroid(q: number[][][], scale: number): [number, number] {
  const ring = decodeGeometry([q.reduce((a, b) => (b[0].length > a[0].length ? b : a))], scale) as GeoJSON.Polygon;
  const pts = ring.coordinates[0]; let x = 0, y = 0; for (const [a, b] of pts) { x += a; y += b; }
  return [y / pts.length, x / pts.length];
}
/** Highest non-null reading per bar among areas of this county that have their own value (never a filled value). */
export function topAreaPins(file: AreaFile, countyFips: string): TopPin[] {
  const out: TopPin[] = [];
  for (const bar of ["R", "C", "I"] as GroupKey[]) {
    let best: AreaRec | null = null;
    for (const a of file.features) if (a.g.startsWith(countyFips) && !a.x && a[bar] != null && (!best || (a[bar] as number) > (best[bar] as number))) best = a;
    if (best) { const [lat, lng] = centroid(best.q, file.scale); const lowN = bar !== "R" && !!(best.ln?.includes(bar) || best.ln?.includes(`${bar}_growth`)); out.push({ bar, g: best.g, value: best[bar] as number, lat, lng, ...(lowN ? { lowN } : {}) }); }
  }
  return out;
}
export function pinText(p: TopPin, idx: TractIndex): string {
  return `${areaName(p.g)}: highest ${PIN_TYPES[p.bar].label} reading among neighborhoods in this county, ${Math.round(p.value)} of 100.${p.lowN ? ` ${PIN_LOW_N}` : ""} A neighborhood, not a project or property. ${LEGAL_PR2.perBar} ${sourceLineTract(idx, p.g.slice(0, 2))}`;
}

// ---- right-panel layer toggles (design reference). Layers without real data are disabled. ----
export const LAYER_COPY = {
  heading: "Map layers",
  demand: "Community demand (early estimates)",
  pins: "Highest reading per bar (pins)",
  basemap: "Base map",
  notConnected: "Data not connected yet",
  unconnected: ["Zoning", "Infrastructure", "Environmental", "Ownership"],
} as const;

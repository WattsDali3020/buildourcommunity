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

// ---- deep links (Daniel UX acceptance item 4): #c=<county>&t=<area>&z=<zoom>&ll=<lat>,<lng>&g=<lock>&b=<bar>&m=<basemap> ----
export interface MapUrlState { c?: string; t?: string[]; z?: number; ll?: [number, number]; g?: "county" | "tract" | "bg"; b?: "R" | "C" | "I"; m?: string }
export function parseMapHash(hash: string): MapUrlState {
  const h = hash.replace(/^#/, ""); if (/^\d{5}$/.test(h)) return { c: h };   // old links: #13057
  const p = new URLSearchParams(h); const o: MapUrlState = {};
  const c = p.get("c"); if (c && /^\d{5}$/.test(c)) o.c = c;
  const t = (p.get("t") ?? "").split(",").filter((x) => /^\d{11,12}$/.test(x) && (!o.c || x.startsWith(o.c))).slice(0, 2); if (t.length) o.t = t;
  const z = Number(p.get("z")); if (Number.isInteger(z) && z >= 3 && z <= 16) o.z = z;
  const ll = (p.get("ll") ?? "").split(",").map(Number); if (ll.length === 2 && ll.every((v) => Number.isFinite(v)) && Math.abs(ll[0]) <= 90 && Math.abs(ll[1]) <= 180) o.ll = [ll[0], ll[1]];
  const g = p.get("g"); if (g === "county" || g === "tract" || g === "bg") o.g = g;
  const b = p.get("b"); if (b === "R" || b === "C" || b === "I") o.b = b;
  const m = p.get("m"); if (m && /^[a-z-]{2,20}$/.test(m)) o.m = m;
  return o;
}
export function mapHash(s: MapUrlState): string {
  const p = new URLSearchParams();
  if (s.c) p.set("c", s.c); if (s.t?.length) p.set("t", s.t.join(",")); if (s.z != null) p.set("z", String(s.z));
  if (s.ll) p.set("ll", `${s.ll[0].toFixed(4)},${s.ll[1].toFixed(4)}`); if (s.g) p.set("g", s.g); if (s.b && s.b !== "R") p.set("b", s.b); if (s.m && s.m !== "usgs") p.set("m", s.m);
  return "#" + p.toString().replace(/%2C/g, ",");
}

// ---- place search (Daniel UX "next"): "Fulton County, Georgia" -> 13121 from the shipped county index, no network ----
export const STATE_POSTAL: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC",
  florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME",
  maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
  oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "puerto rico": "PR",
};
const norm = (s: string) => s.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
/** "Fulton County, Georgia" / "Fulton County, GA" / "fulton county ga" -> county GEOID, or null (then the address goes to the Census geocoder). */
export function findCountyByName(text: string, counties: { g: string; n: string; s: string }[]): string | null {
  const t = norm(text); if (!t) return null;
  const parts = t.split(",").map((x) => x.trim());
  let name = parts[0], st = parts[1] ?? "";
  if (!st) { for (const [full, post] of Object.entries(STATE_POSTAL)) { for (const k of [full, post.toLowerCase()]) if (t.endsWith(" " + k)) { name = t.slice(0, -k.length - 1).trim(); st = k; break; } if (st) break; } }
  const postal = STATE_POSTAL[st] ?? (st.length === 2 ? st.toUpperCase() : "");
  if (!postal || /\d/.test(name)) return null;
  const hits = counties.filter((c) => c.s === postal && (norm(c.n) === name || norm(c.n) === name + " county" || norm(c.n) === name + " parish"));
  return hits.length === 1 ? hits[0].g : null;
}

// Address -> county (and tract) FIPS via the U.S. Census Bureau Geocoder (geocoding.geo.census.gov; free, no key).
// PRIVACY (9:25 PM scope): called from the browser only, straight to the Census Bureau. The address is never sent to
// our server, never stored, logged, cached or put in localStorage / URL / analytics. Only the county and tract FIPS
// leave this module. This is a lookup, not lead capture: no signup, KYC or residency check is attached to it.
// Transport: the geocoder sends no CORS header, so the browser uses its JSONP mode (format=jsonp&callback=...).
export const GEOCODER_NOTICE = "Your address is sent to the U.S. Census Bureau\u2019s geocoder to find your county; we don\u2019t save it.";
/** Census Bureau privacy policy, linked next to the notice (Legal 11:35 PM ET Dec 1). The geocoder's own page footer links
 *  https://www.census.gov/privacy/, which redirects here; checked HTTP 200, title "Data Protection and Privacy Policy", 11:45 PM ET Dec 1, 2026. */
export const CENSUS_PRIVACY_URL = "https://www.census.gov/about/policies/privacy.html";
export const CENSUS_PRIVACY_LINK_TEXT = "Census Bureau privacy policy";
export const GEOCODER_BASE = "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress";

export type GeoResult = { ok: true; county: string; tract: string | null } | { ok: false; reason: "EMPTY" | "NO_MATCH" | "FAILED" };
export type Transport = (url: string, callbackName: string) => Promise<unknown>;

export function geocoderUrl(address: string, callbackName: string): string {
  const q = new URLSearchParams({ address, benchmark: "Public_AR_Current", vintage: "Current_Current", layers: "Counties,Census Tracts", format: "jsonp", callback: callbackName });
  return `${GEOCODER_BASE}?${q.toString()}`;
}

/** Keep only the 5-digit county and 11-digit tract GEOIDs of the first match; drop everything else (incl. the matched address). */
export function parseGeocoder(json: unknown): GeoResult {
  const m = (json as any)?.result?.addressMatches;
  if (!Array.isArray(m)) return { ok: false, reason: "FAILED" };
  if (m.length === 0) return { ok: false, reason: "NO_MATCH" };
  const geo = m[0]?.geographies ?? {};
  const county = String(geo["Counties"]?.[0]?.GEOID ?? "");
  const tract = String(geo["Census Tracts"]?.[0]?.GEOID ?? "");
  if (!/^\d{5}$/.test(county)) return { ok: false, reason: "NO_MATCH" };
  return { ok: true, county, tract: /^\d{11}$/.test(tract) ? tract : null };
}

/** Browser JSONP transport: one <script> tag, removed afterwards; times out after 15 s. */
export const jsonpTransport: Transport = (url, cb) => new Promise((resolve, reject) => {
  const w = window as any; const s = document.createElement("script");
  const done = (fn: () => void) => { clearTimeout(timer); delete w[cb]; s.remove(); fn(); };
  const timer = setTimeout(() => done(() => reject(new Error("timeout"))), 15000);
  w[cb] = (data: unknown) => done(() => resolve(data));
  s.onerror = () => done(() => reject(new Error("network")));
  s.src = url; s.referrerPolicy = "no-referrer"; document.head.appendChild(s);
});

let seq = 0;
export async function geocodeAddress(address: string, transport: Transport = jsonpTransport): Promise<GeoResult> {
  const a = address.trim();
  if (a.length < 5) return { ok: false, reason: "EMPTY" };
  const cb = `__bocGeo${Date.now().toString(36)}${seq++}`;
  try { return parseGeocoder(await transport(geocoderUrl(a, cb), cb)); }
  catch { return { ok: false, reason: "FAILED" }; }
}

/** The address box's submit step, outside React so it can be tested: the typed text goes only to findPlace (local index)
 *  or to the Census geocoder transport. Returns only FIPS or a fixed message; never the address. */
export async function submitLookup(value: string, deps: { findPlace?: (text: string) => string | null; transport?: Transport }):
  Promise<{ county: string; tract: string | null } | { message: string }> {
  const named = deps.findPlace?.(value) ?? null;
  if (named) return { county: named, tract: null };
  const r = await geocodeAddress(value, deps.transport);
  return r.ok ? { county: r.county, tract: r.tract } : { message: GEOCODER_MESSAGES[r.reason] };
}

export const GEOCODER_MESSAGES = {
  EMPTY: "Type a full street address, city and state.",
  NO_MATCH: "The Census geocoder found no match for that address. Check the spelling, or pick the county from the list.",
  FAILED: "The Census geocoder could not be reached. Pick the county from the list instead.",
  NOT_BUILT: "That address is in a county we have figures for; neighborhood detail is built for Georgia, Michigan and West Virginia only.",
} as const;

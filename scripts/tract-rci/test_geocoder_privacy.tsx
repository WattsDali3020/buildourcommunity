// Legal 11:35 PM ET Dec 1, 2026: prove the address typed into the /map box never lands in our URL, localStorage/sessionStorage,
// analytics/beacons, or any console/error log. Runtime traps + static grep. Mocked transport; no live calls.
// Run from repo root: npx tsx scripts/tract-rci/test_geocoder_privacy.tsx
import assert from "node:assert/strict";
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as any).React = React;
const ADDR = "742 Evergreen Terrace, Canton, GA 30114";
const TOKENS = ["742", "Evergreen", "Terrace", "30114", encodeURIComponent(ADDR), ADDR.replace(/ /g, "+")];
const sinks: { where: string; data: string }[] = [];
const rec = (where: string) => (...a: unknown[]) => { sinks.push({ where, data: a.map((x) => { try { return typeof x === "string" ? x : JSON.stringify(x) ?? String(x); } catch { return String(x); } }).join(" ") }); };
// traps installed BEFORE the modules load
const store = (where: string) => ({ setItem: rec(where + ".setItem"), getItem: () => null, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 });
(globalThis as any).localStorage = store("localStorage"); (globalThis as any).sessionStorage = store("sessionStorage");
(globalThis as any).history = { replaceState: rec("history.replaceState"), pushState: rec("history.pushState") };
(globalThis as any).fetch = async (...a: unknown[]) => { rec("fetch")(...a); throw new Error("fetch blocked in test"); };
(globalThis as any).XMLHttpRequest = class { open = rec("xhr.open"); send = rec("xhr.send"); setRequestHeader() {} };
try { Object.defineProperty(globalThis, "navigator", { value: { sendBeacon: rec("navigator.sendBeacon") }, configurable: true }); } catch { (globalThis as any).navigator.sendBeacon = rec("navigator.sendBeacon"); }
(globalThis as any).gtag = rec("gtag"); (globalThis as any).dataLayer = { push: rec("dataLayer.push") };
const realLog = console.log;
for (const m of ["log", "info", "warn", "error", "debug", "trace"] as const) (console as any)[m] = rec("console." + m);
const out = (s: string) => realLog(s);

const G = await import("../../client/src/lib/censusGeocoder");
const { mapHash, parseMapHash, findCountyByName } = await import("../../client/src/lib/mapLoad");
const { AddressLookup } = await import("../../client/src/components/county-map/AddressLookup");

let n = 0; const fails: string[] = [];
async function t(name: string, fn: () => unknown) { try { await fn(); n++; out("ok - " + name); } catch (e) { fails.push(name); out("FAIL - " + name + "\n" + String((e as Error).stack ?? e)); } }
const leaks = () => sinks.filter((s) => TOKENS.some((k) => s.data.includes(k)));

const urls: string[] = [];
const okTransport: any = async (url: string) => { urls.push(url); return { result: { addressMatches: [{ matchedAddress: "742 EVERGREEN TER, CANTON, GA, 30114", geographies: { Counties: [{ GEOID: "13057" }], "Census Tracts": [{ GEOID: "13057090101" }] } }] } }; };
const results: unknown[] = [];

await t("runtime: success, no match, transport error (message carries the address), timeout, empty, name match: no sink sees the address", async () => {
  results.push(await G.submitLookup(ADDR, { transport: okTransport, findPlace: () => null }));
  results.push(await G.submitLookup(ADDR, { transport: async () => ({ result: { addressMatches: [] } }), findPlace: () => null }));
  results.push(await G.submitLookup(ADDR, { transport: async () => { throw new Error("boom for " + ADDR); }, findPlace: () => null }));
  results.push(await G.submitLookup(ADDR, { transport: async () => { throw new Error("timeout"); } }));
  results.push(await G.submitLookup(ADDR, { transport: async () => ({ unexpected: ADDR }) }));
  results.push(await G.submitLookup("  ", { transport: async () => { throw new Error("must not be called"); } }));
  results.push(await G.submitLookup("Fulton County, Georgia", { transport: async () => { throw new Error("must not be called"); }, findPlace: (x) => findCountyByName(x, [{ g: "13121", n: "Fulton County", s: "GA" } as any]) ?? "13121" }));
  assert.deepEqual(results[0], { county: "13057", tract: "13057090101" });
  assert.deepEqual(results[1], { message: G.GEOCODER_MESSAGES.NO_MATCH });
  assert.deepEqual(results[2], { message: G.GEOCODER_MESSAGES.FAILED });
  assert.deepEqual(results[5], { message: G.GEOCODER_MESSAGES.EMPTY });
  assert.deepEqual(leaks(), [], "a sink saw the address: " + JSON.stringify(leaks()));
  assert.equal(sinks.length, 0, "no storage, beacon, fetch, history or console call at all: " + JSON.stringify(sinks));
});
await t("results returned to the page hold only FIPS or a fixed message (the matched address from Census is dropped)", () => {
  const s = JSON.stringify(results); for (const k of TOKENS) assert.ok(!s.includes(k), k); assert.ok(!/EVERGREEN/i.test(s));
});
await t("only network target is the Census geocoder; the address appears only in that request", () => {
  assert.equal(urls.length, 1); const u = new URL(urls[0]); assert.equal(u.origin, "https://geocoding.geo.census.gov"); assert.equal(u.searchParams.get("address"), ADDR);
});
await t("our URL: the hash written after a lookup carries only county + tract FIPS; an injected address key is dropped on read", () => {
  const r = results[0] as { county: string; tract: string };
  const h = mapHash({ c: r.county, t: [r.tract], g: "tract" }); assert.equal(h, "#c=13057&t=13057090101&g=tract");
  for (const k of TOKENS) assert.ok(!h.includes(k));
  const parsed = parseMapHash("#c=13057&addr=" + encodeURIComponent(ADDR) + "&t=13057090101"); assert.ok(!JSON.stringify(parsed).includes("Evergreen")); assert.deepEqual(Object.keys(parsed).sort(), ["c", "t"]);
});
await t("static grep: the address path has no storage, console, analytics, beacon, fetch/XHR or error-reporting calls", () => {
  const files = ["client/src/lib/censusGeocoder.ts", "client/src/components/county-map/AddressLookup.tsx", "client/src/lib/mapLoad.ts", "client/src/pages/county-map.tsx"];
  const bad = /localStorage|sessionStorage|indexedDB|document\.cookie|console\.|sendBeacon|gtag|dataLayer|analytics|posthog|mixpanel|segment|Sentry|\bfetch\(|XMLHttpRequest|reportError|onerror\s*=\s*\(?\s*\w*\s*\)?\s*=>\s*\{?[^}]*console/;
  // The page's one fetch() is the static data-file loader getOnce; every call to it is BASE/TBASE/VBASE + a file name (never user text).
  const DATA_LOADER = 'fetch(url).then((r) => { if (!r.ok) throw new Error(url + " " + r.status); return r.json(); })';
  for (const f of files) { const src = fs.readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "").split(DATA_LOADER).join("DATA_LOADER"); const m = src.match(bad); assert.ok(!m, `${f}: ${m?.[0]}`); }
  const pg = fs.readFileSync("client/src/pages/county-map.tsx", "utf8");
  assert.equal(pg.split(DATA_LOADER).length, 2, "exactly one data loader");
  const calls = pg.match(/getOnce<\w+(?:\.\w+)?>\([^)]*\)/g) ?? []; assert.ok(calls.length >= 5);
  // PR3 adds VBASE (layer files); stFips is the first two digits of the picked county's FIPS, never typed text.
  for (const c of calls) assert.ok(/\((BASE|TBASE|VBASE) \+ ("[\w.]+"|f|stFips \+ "_tract\.json")\)$/.test(c), c);
  assert.ok(/const stFips = sel\?\.slice\(0, 2\) \?\? "";/.test(pg), "stFips comes from the county FIPS");
  const al = fs.readFileSync("client/src/components/county-map/AddressLookup.tsx", "utf8");
  const uses = al.match(/input\.value[^;)]*/g) ?? []; assert.deepEqual(uses.map((s) => s.trim()), ["input.value, { findPlace, transport }", "input.value = \"\""], "input value only goes to submitLookup or is cleared");
  const page = fs.readFileSync("client/src/pages/county-map.tsx", "utf8");
  const hs = page.match(/history\.\w+\([^\n]*/g) ?? []; assert.equal(hs.length, 1); assert.ok(/mapHash\(\{ c: sel, t: pins, z: view\?\.z, ll: view\?\.ll, g: lock \?\? undefined, b: bar, m: basemap\.id \}\)/.test(hs[0]), hs[0]);
  const geo = fs.readFileSync("client/src/lib/censusGeocoder.ts", "utf8");
  assert.deepEqual((geo.match(/new Error\([^)]*\)/g) ?? []).sort(), ['new Error("network")', 'new Error("timeout")'], "transport errors carry no address");
  assert.ok(/referrerPolicy = "no-referrer"/.test(geo));
});
await t("notice + Census Bureau privacy policy link sit together under the box", () => {
  const html = renderToStaticMarkup(React.createElement(AddressLookup, { onCounty: () => {} }));
  assert.equal(G.CENSUS_PRIVACY_URL, "https://www.census.gov/about/policies/privacy.html");
  const note = html.match(/<p id="addr-note"[^>]*>([\s\S]*?)<\/p>/)![1];
  assert.ok(note.includes("Your address is sent to the U.S. Census Bureau\u2019s geocoder to find your county; we don\u2019t save it."));
  assert.ok(/<a href="https:\/\/www\.census\.gov\/about\/policies\/privacy\.html" target="_blank" rel="noopener noreferrer"[^>]*>Census Bureau privacy policy<\/a>/.test(note), note);
  assert.equal(sinks.length, 0, "rendering logged nothing: " + JSON.stringify(sinks));
});

out(`\n${n} tests passed, ${fails.length} failed`);
process.exitCode = fails.length ? 1 : 0;

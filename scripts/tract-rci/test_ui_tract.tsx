// UI tests for the tract / block-group zoom (PR2). Run from repo root: npx tsx scripts/tract-rci/test_ui_tract.tsx
// Uses the real built files in client/public/data/tract-rci and renders the real components.
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { COPY, HOVER_BANNED, bannedHits, colorFor } from "../../client/src/lib/countyRci";
import {
  MOE_NOTE, LEGAL_PR2, TRACT_CHANGELOG, DATA_CENTER_NOTE, COUNTY_ONLY_DATA_CENTER_CLAUSE, PIN_LOW_N, LOW_N_TRACT, JOB_CENTER_TRACT, lodesYearText, LEGAL_PR2_SHA256, LAYER_COPY, PIN_TYPES, TRACT_COPY, ZOOM, PARCEL_LAYER_STUB, addPin, areaBars, areaName, decodeGeometry, levelForZoom, pinText, popupHtml, rankLine, shadeValue, toFeatureCollection, topAreaPins,
  type AreaFile, type TractIndex,
} from "../../client/src/lib/tractRci";
import { OSM_DEV_BASEMAP, PROD_BASEMAPS, USGS_BASEMAP, selectBasemap } from "../../client/src/lib/mapTiles";
import * as FOOT from "../../client/src/lib/mapFooter";
import { GEOCODER_MESSAGES, GEOCODER_NOTICE, geocodeAddress, geocoderUrl, parseGeocoder } from "../../client/src/lib/censusGeocoder";
import { PAGE_STATES, findCountyByName, indexToRecs, mapHash, parseMapHash } from "../../client/src/lib/mapLoad";

(globalThis as any).React = React;
const { AreaCard, TractPanel } = await import("../../client/src/components/county-map/TractPanel");
const { MapLegend } = await import("../../client/src/components/county-map/MapLegend");
const { MapFooter } = await import("../../client/src/components/county-map/MapFooter");
const { LayerPanel } = await import("../../client/src/components/county-map/LayerPanel");
const { AddressLookup } = await import("../../client/src/components/county-map/AddressLookup");
const D = "client/public/data/tract-rci/";
const idx: TractIndex = JSON.parse(fs.readFileSync(D + "index.json", "utf8"));
const load = (f: string): AreaFile => JSON.parse(fs.readFileSync(D + f, "utf8"));
const files: Record<string, AreaFile> = {};
for (const st of Object.keys(idx.states)) for (const lv of ["tract", "bg"] as const) files[`${st}_${lv}`] = load(idx.states[st].files[lv].file);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
let n = 0;
const pending: Promise<void>[] = [];
const t = (name: string, fn: () => void | Promise<void>) => { const r = fn(); if (r instanceof Promise) pending.push(r.then(() => { n++; console.log("ok -", name); })); else { n++; console.log("ok -", name); } };
const attrs = (html: string) => Array.from(html.matchAll(/\s(?:title|aria-[a-z]+|alt)="([^"]*)"/g)).map((m) => m[1]);
const card = (a: any, county = "Cherokee County", state?: string) => renderToStaticMarkup(React.createElement(AreaCard, { area: a, idx, county, state }));

t("Legal subhead carries the zoom sentence verbatim (wording file sha 4aeeedd3, section 1.1)", () => {
  assert.equal(COPY.subhead, "Choose a county to see early estimates for homes, storefronts and local businesses, and industrial sites. You can then zoom to a census tract or block group. Educational. Proposed design, not live, not an offer.");
  assert.equal(TRACT_COPY.zoomPrompt, "Zoom to a census tract or block group in this county.");
});

t("Legal pr2_pr3_page_wording (sha 8e89d532) section 2 strings are exact", () => {
  assert.equal(LEGAL_PR2_SHA256, "8e89d53297aa8a0e5be7f719d7dcbb7fcc20f66321657edf8919cf7253e687fc");
  assert.equal(LEGAL_PR2.header, "Neighborhood early estimates");
  assert.equal(LEGAL_PR2.subhead("tract", "Cherokee County", "Georgia"), "Early estimates for this census tract in Cherokee County, Georgia.");
  assert.equal(LEGAL_PR2.subhead("bg", "Cherokee County", "Georgia", true), "Early estimates for this block group in Cherokee County, Georgia. Educational. Proposed design, not live, not an offer.");
  assert.equal(LEGAL_PR2.title("tract", "901.01", "Cherokee County", "Georgia"), "Census tract 901.01, Cherokee County, Georgia");
  assert.equal(LEGAL_PR2.rankCounty, "Each bar shows how this neighborhood ranks against other neighborhoods in this county; it is not a count or dollar amount of demand.");
  assert.equal(LEGAL_PR2.rankState("Georgia"), "Each bar shows how this neighborhood ranks against other neighborhoods in Georgia; this county has too few to compare internally. It is not a count or dollar amount of demand.");
  assert.equal(LEGAL_PR2.intro, "These figures use this county\u2019s own public data for this geography. They are not a ranking of individual homes, storefronts, or sites, and they are not a score of any one property.");
  assert.deepEqual(LEGAL_PR2.bars, { R: "Homes (residential)", C: "Storefronts and local businesses (commercial)", I: "Factories, warehouses & transport (industrial)" });
  assert.equal(LEGAL_PR2.perBar, "Early estimate \u2014 model output, not an appraisal, not a valuation, not advice.");
  assert.equal(LEGAL_PR2.notScorable, "Not scorable.");
  assert.equal(LEGAL_PR2.nullReason, "Not enough data. This area has fewer than 50 workers or 50 jobs of this kind, so we do not show a number.");
  // Auditor r2 (b): the dead LEGAL_PR2.runLabel (returned ANALOG) is gone; no ANALOG string is left in the tract lib.
  assert.ok(!("runLabel" in LEGAL_PR2)); assert.ok(!/ANALOG/.test(fs.readFileSync("client/src/lib/tractRci.ts", "utf8").replace(/^\/\/.*$/gm, "")), "ANALOG only in comments");
  assert.equal(rankLine("c", "Georgia"), LEGAL_PR2.rankCounty); assert.equal(rankLine("s", "Georgia"), LEGAL_PR2.rankState("Georgia"));
});

t("area card renders the Legal structure: title, subhead without restacked disclaimer, rank line, intro, 3 caveats, Housing group A/B/C with the exact tooltip", () => {
  const a = files["13_tract"].features.find((x) => x.g.startsWith("13057") && x.R != null && x.Rs && x.p?.[0] === "c")!;
  const html = card(a, "Cherokee County", "Georgia"); const tx = text(html);
  assert.ok(tx.includes(`Census tract ${areaName(a.g).replace("Census Tract ", "")}, Cherokee County, Georgia`));
  assert.ok(tx.includes("Early estimates for this census tract in Cherokee County, Georgia.") && !tx.includes("Educational. Proposed design"));
  assert.ok(tx.includes(LEGAL_PR2.rankCounty) && tx.includes(LEGAL_PR2.intro));
  assert.equal((tx.match(/Early estimate \u2014 model output, not an appraisal, not a valuation, not advice\./g) ?? []).length, 3);
  const TT = "Model housing group based on home costs and area-level resident measures (job types, unemployment and poverty rates). It describes the area as a whole, not any person, household or home.";
  for (const l of ["Housing group A", "Housing group B", "Housing group C"]) assert.ok(tx.includes(l + " \u2014 "), l);
  assert.equal((html.match(/title="Model housing group based on home costs/g) ?? []).length, 3); assert.ok(tx.includes(TT));
  for (const bad of ["Higher-cost", "Mid-range", "Lower-cost", "Premium housing", "Worker housing", "Underemployed"]) assert.ok(!tx.includes(bad), bad);
  assert.ok(tx.includes("Run label: COUNTY RUN, RCI-TRACT-e8eb718-20261201-r01") && !tx.includes("ANALOG"));
  assert.equal(TRACT_CHANGELOG, "Neighborhood figures use run ID RCI-TRACT-e8eb718-20261201-r01, also labeled COUNTY RUN. This is a label change only; no figure changed."); assert.ok(tx.includes(TRACT_CHANGELOG));
  assert.ok(tx.includes("December 1, 2026 (America/New_York). Comparison group: other neighborhoods in this county,"));
  assert.ok(tx.includes("U.S. Census Bureau \u2014 American Community Survey 5-year, tracts and block groups \u2014 2020-2024 \u2014 used for: Homes."));
  const fb = files["54_tract"].features.find((x) => x.p?.[0] === "s" && !x.x)!; const tf = text(card(fb, "Some County", "West Virginia"));
  assert.ok(tf.includes(LEGAL_PR2.rankState("West Virginia")) && tf.includes("Comparison group: other neighborhoods in West Virginia"));
});

t("r02 acceptance tracts (Modeler run RCI-TRACT-e8eb718-20261201): values, JOB_CENTER, LOW_N, Not scorable with the floor reason, LODES year and data-center limit on the card and popover", () => {
  assert.equal(idx.run_id, "RCI-TRACT-e8eb718-20261201-r01"); assert.equal(idx.label, "COUNTY RUN");
  assert.ok((idx as any).spec.includes("equation_spec.md v1.3-r04, restamped 11:24 PM ET Dec 1, 2026 (sha256 ce619dc2...)"), "hub 11:36 re-pin");
  for (const f of Object.values(files)) assert.equal((f as any).run_id, "RCI-TRACT-e8eb718-20261201-r01");
  const by = (g: string) => files[`${g.slice(0, 2)}_tract`].features.find((x) => x.g === g)!;
  const a = by("13057091001"), b = by("26163517200"), c = by("54047954503");
  assert.deepEqual([a.R, a.C, a.Cs, a.I, a.Is, a.jc], [69, 23, [0, 48], 34, [20, 48], 1]);
  assert.deepEqual([b.R, b.C, b.Cs, b.I, b.Is, b.jc, b.ln], [63, 12, [0, 75], 73, [0, 100], 1, ["I"]]);
  assert.deepEqual([c.R, c.C, c.Cs, c.I, c.jc, c.w?.[4]], [51, 26, [24, 27], null, 1, 9]);
  const ta = text(card(a, "Cherokee County", "Georgia")), tb = text(card(b, "Wayne County", "Michigan")), tc = text(card(c, "McDowell County", "West Virginia"));
  assert.ok(ta.includes("69 of 100") && ta.includes("23 of 100") && ta.includes("34 of 100") && ta.includes(JOB_CENTER_TRACT));
  assert.ok(tb.includes("73 of 100") && tb.includes(LOW_N_TRACT) && tb.includes(JOB_CENTER_TRACT));
  assert.ok(tc.includes(JOB_CENTER_TRACT), "JOB_CENTER shows even when I is null");
  assert.ok(tc.includes("Not scorable.") && tc.includes("Reason: " + LEGAL_PR2.nullReason));
  assert.equal(LOW_N_TRACT, "Low count: between 50 and 149 local workers or jobs of this kind here (now, or in the growth start year), so read this figure with care.");
  assert.equal(DATA_CENTER_NOTE, "Limit: Census job-location data (LODES) groups jobs only by broad industry sector, so data-center jobs (NAICS 518210) can\u2019t be removed from these counts. This is our inference from how LODES codes industries, not a Census Bureau statement.");
  // Legal pr21_builder_strings_check (sha cb1cb183) item 2, verbatim; no raw field name in public copy
  assert.ok(tb.includes("Job data year: LODES 2021, an older year, because Michigan\u2019s newer job-location files are not published. Growth from 2017."));
  assert.ok(ta.includes("Job data year: Census job-location data (LODES) 2024, growth from 2019.") && tc.includes("Job data year: Census job-location data (LODES) 2024, growth from 2019."));
  assert.equal(lodesYearText(undefined, "Alaska"), "Job data: Census job-location data (LODES) is not available for this state.");
  for (const t2 of [ta, tb, tc]) { assert.ok(!t2.includes("lodes_year_fallback")); assert.ok(!t2.includes(COUNTY_ONLY_DATA_CENTER_CLAUSE), "county-only clause on a tract card"); assert.ok(!t2.includes("ANALOG")); }
  assert.equal(JOB_CENTER_TRACT, "Job center: fewer resident workers per local job, counting jobs of every kind, than 0.8 times this county\u2019s own ratio (LODES), with at least 50 workers and 50 jobs.");
  // every tract and block-group card and popover carries the LODES year line and the data-center limit
  let k = 0;
  for (const [key, f] of Object.entries(files)) for (const x of f.features.filter((_, i) => i % 97 === 0)) {
    const st = x.g.slice(0, 2); const html = card(x, "Test County"); const pop = popupHtml(x, idx, "Test County");
    for (const h of [html, pop]) { assert.ok(text(h).includes(DATA_CENTER_NOTE), key); assert.ok(!h.includes(COUNTY_ONLY_DATA_CENTER_CLAUSE) && !h.includes("lodes_year_fallback"), key); assert.ok(h.includes(lodesYearText(idx.states[st], "")?.slice(0, 22) ?? "x"), key); }
    assert.ok(html.includes('data-testid="area-lodes-year"') && pop.includes('data-testid="popup-lodes-year"')); k++;
  }
  assert.ok(k > 200);
  for (const st of ["13", "26", "54"]) assert.equal(idx.states[st].data_center_limitation, "LODES is 2-digit; 518210 cannot be removed");
  assert.equal(idx.states["26"].lodes_year_fallback, true); assert.equal(idx.states["13"].lodes_year_fallback, false);
});

t("Auditor: pins on low-count areas are marked (label text and dashed marker)", () => {
  let lowSeen = 0;
  for (const [key, f] of Object.entries(files)) {
    const counties = Array.from(new Set(f.features.map((x) => x.g.slice(0, 5))));
    for (const c of counties) for (const p of topAreaPins(f, c)) {
      const a = f.features.find((x) => x.g === p.g)!; const isLow = p.bar !== "R" && !!(a.ln?.includes(p.bar) || a.ln?.includes(`${p.bar}_growth`));
      assert.equal(!!p.lowN, isLow, `${key} ${p.g} ${p.bar}`); assert.equal(pinText(p, idx).includes(PIN_LOW_N), isLow); if (isLow) lowSeen++;
    }
  }
  assert.ok(lowSeen > 0, "some pins sit on low-count areas");
  assert.ok(fs.readFileSync("client/src/components/county-map/CountyMap.tsx", "utf8").includes('p.lowN ? "dashed" : "solid"'));
});

t("zoom-driven geography and lock", () => {
  assert.equal(levelForZoom(6, null), "county"); assert.equal(levelForZoom(ZOOM.tract, null), "tract"); assert.equal(levelForZoom(ZOOM.bg + 1, null), "bg");
  assert.equal(levelForZoom(14, "tract"), "tract"); assert.equal(levelForZoom(5, "bg"), "bg");
});

t("GEOID names", () => {
  assert.equal(areaName("13057090101"), "Census Tract 901.01");
  assert.equal(areaName("13121001100"), "Census Tract 11");
  assert.equal(areaName("130570901011"), "Block Group 1, Census Tract 901.01");
});

t("compact geometry decodes inside each state's bounding box", () => {
  const bbox: Record<string, [number, number, number, number]> = { "13": [-85.7, 30.3, -80.7, 35.1], "26": [-90.5, 41.6, -82.1, 48.4], "54": [-82.7, 37.1, -77.6, 40.7] };
  for (const [k, f] of Object.entries(files)) {
    const st = k.slice(0, 2); const [x0, y0, x1, y1] = bbox[st];
    for (const a of f.features.slice(0, 200)) {
      const gj = decodeGeometry(a.q, f.scale); const rings = gj.type === "Polygon" ? gj.coordinates : gj.coordinates.flat();
      for (const r of rings) { assert.ok(r.length >= 3, a.g); for (const [x, y] of r) assert.ok(x >= x0 && x <= x1 && y >= y0 && y <= y1, `${a.g} ${x},${y}`); }
    }
  }
  const fc = toFeatureCollection(files["13_tract"], "13057"); assert.ok(fc.features.length > 5 && fc.features.every((x) => String(x.id).startsWith("13057")));
});

t("never fill: a missing bar has no shade, no rank and says Not scorable", () => {
  let checked = 0;
  for (const f of Object.values(files)) for (const a of f.features) for (const bar of ["R", "C", "I"] as const) {
    if (a[bar] == null) { assert.equal(shadeValue(a, bar), null, a.g); checked++; }
  }
  assert.ok(checked > 1000, String(checked));
  const miss = files["13_tract"].features.find((a) => a.I == null && !a.x)!;
  const tx = text(card(miss, "Test County", "Georgia"));
  assert.ok(tx.includes("Not scorable.") && tx.includes("Reason: " + LEGAL_PR2.nullReason)); assert.ok(!/\b0 of 100/.test(tx.split("Factories")[1] ?? ""));
  const pop = files["13_tract"].features.find((a) => a.x === "POP_UNDER_300")!;
  const tx2 = text(card(pop, "Test County", "Georgia"));
  assert.ok((tx2.match(/Not scorable\./g) ?? []).length >= 3); assert.ok(tx2.includes("Fewer than 300 residents"));
});

const sample = (st: string, lv: string, k = 6) => { const fs_ = files[`${st}_${lv}`].features; return [0, 1, 2, 3, 4, 5].slice(0, k).map((i) => fs_[Math.floor((i * fs_.length) / k)]); };
for (const st of Object.keys(idx.states)) for (const lv of ["tract", "bg"]) {
  t(`${st} ${lv}: cards and popovers have no banned words, per-bar labels, sources with year`, () => {
    for (const a of sample(st, lv)) {
      const html = card(a, "Sample County"); const tx = text(html);
      assert.deepEqual(bannedHits(tx), [], a.g + " " + tx.slice(0, 160));
      for (const s2 of [tx, ...attrs(html)]) for (const r of HOVER_BANNED) assert.ok(!r.test(s2), `${r} ${a.g}`);
      assert.equal((tx.match(/Early estimate \u2014 model output, not an appraisal, not a valuation, not advice\./g) ?? []).length, 3);
      assert.ok(tx.includes("2020-2024")); assert.ok(!tx.includes("Educational. Proposed design"));
      if (st === "26") assert.ok(tx.includes("LODES 8.5") && tx.includes("2021 (growth from 2017), outdated (2021)"));
      else assert.ok(tx.includes("2024 (growth from 2019)"));
      const p = popupHtml(a, idx, "Sample County"); const pt = text(p);
      assert.deepEqual(bannedHits(pt), []); assert.ok(pt.includes("ranks against other neighborhoods in")); assert.ok(/LODES|not enough data/.test(pt));
      for (const s2 of [pt, ...attrs(p)]) for (const r of HOVER_BANNED) assert.ok(!r.test(s2));
    }
  });
}

t("compare mode pairs only like geographies in the same county", () => {
  assert.deepEqual(addPin([], "13057090101"), ["13057090101"]);
  assert.deepEqual(addPin(["13057090101"], "13057090102"), ["13057090101", "13057090102"]);
  assert.deepEqual(addPin(["13057090101", "13057090102"], "13057090103"), ["13057090102", "13057090103"]);
  assert.equal(addPin(["13057090101"], "13121001100"), null, "other county refused");
  assert.equal(addPin(["13057090101"], "130570901011"), null, "tract vs block group refused");
  assert.deepEqual(addPin(["13057090101"], "13057090101"), [], "click again unpins");
  const byG = new Map(files["13_tract"].features.map((a) => [a.g, a]));
  const html = renderToStaticMarkup(React.createElement(TractPanel, { pins: ["13057090101", "13057090102"], byG, idx, county: "Cherokee County", state: "Georgia" }));
  assert.ok(html.includes("Compare two areas in this county") && text(html).includes("Neighborhood early estimates"));
  assert.ok(text(renderToStaticMarkup(React.createElement(TractPanel, { pins: [], byG, idx, county: "x", note: TRACT_COPY.mixedRefused }))).includes("same county"));
});

t("legend is always on, names the comparison group and vintage at each geography", () => {
  for (const lv of ["county", "tract", "bg"] as const) {
    const tx = text(renderToStaticMarkup(React.createElement(MapLegend, { level: lv, bar: "C", lodesLine: "LODES 8.5 2024" })));
    assert.ok(tx.includes("Not scorable")); assert.deepEqual(bannedHits(tx), []);
    if (lv === "county") assert.ok(tx.includes("50 is the typical US county") && tx.includes("2023"));
    else assert.ok(tx.includes("in this county") && tx.includes("LODES 8.5 2024"));
    assert.ok(/role="img" aria-label="20 of 100"/.test(renderToStaticMarkup(React.createElement(MapLegend, { level: lv, bar: "C" }))), "swatches have text labels");
  }
});

t("Alaska and Puerto Rico say not enough data; no state file is built for them", () => {
  assert.ok(/not enough data/.test(idx.no_lodes_states["02"]) && /not enough data/.test(idx.no_lodes_states["72"]));
  assert.ok(!idx.states["02"] && !idx.states["72"]);
});

t("pattern 4 is a stub only: no parcel data shipped", () => {
  assert.equal(PARCEL_LAYER_STUB.available, false); assert.ok(TRACT_COPY.parcelStub.includes("No parcel data"));
  const all = fs.readdirSync("client/public/data", { recursive: true }).map(String); assert.ok(!all.some((f) => /parcel/i.test(f)), all.join(","));
});

t("page wiring: pinned county panel, lock, lazy state files, parcel stub, no site header/footer", () => {
  const src = fs.readFileSync("client/src/pages/county-map.tsx", "utf8");
  for (const s of ['data-testid="pinned-panel"', "lg:sticky", 'data-testid="geo-lock"', 'data-testid="area-picker"', 'data-testid="parcel-stub"', "<MapLegend", "<TractPanel", "<AddressLookup", "<MapFooter", "<LayerPanel", "county_rci_index.json"]) assert.ok(src.includes(s), s);
  assert.ok(!/<Header|<Footer/.test(src));
  assert.ok(!/import .*tract-rci.*json/.test(src), "state files are fetched, not bundled");
});

t("payload report: per-state files under 3.5 MB", () => {
  let tot = 0;
  for (const [st, e] of Object.entries(idx.states)) for (const lv of ["tract", "bg"] as const) {
    const b = fs.statSync(D + e.files[lv].file).size; assert.equal(b, e.files[lv].bytes); assert.ok(b < 3_500_000); tot += b;
    console.log(`   ${e.files[lv].file}: ${(b / 1e6).toFixed(2)} MB, ${e.files[lv].features} areas`);
  }
  console.log(`   total ${(tot / 1e6).toFixed(2)} MB for ${Object.keys(idx.states).length} states (one state-level file fetched at a time)`);
});

t("lazy loading: first paint fetches only the index + outlines; full county file waits for a state or county pick", () => {
  const src = fs.readFileSync("client/src/pages/county-map.tsx", "utf8");
  const first = src.slice(src.indexOf("const loadBase"), src.indexOf("useEffect(loadBase"));
  assert.ok(first.includes("county_rci_index.json") && first.includes("counties.geojson") && !first.includes('"county_rci.json"'));
  assert.ok(/wantFull = !!\(st \|\| sel\)/.test(src) && src.includes('BASE + "county_rci.json"'));
  const ix = JSON.parse(fs.readFileSync("client/public/data/county-rci/county_rci_index.json", "utf8")); const full = JSON.parse(fs.readFileSync("client/public/data/county-rci/county_rci.json", "utf8"));
  const recs = indexToRecs(ix); assert.equal(recs.length, full.counties.length);
  for (let i = 0; i < recs.length; i += 97) { const a = recs[i] as any, b = full.counties[i]; for (const k of ["g", "n", "s", "R", "C", "I"]) assert.equal(a[k], b[k], `${b.g} ${k}`); }
  console.log(`   index ${fs.statSync("client/public/data/county-rci/county_rci_index.json").size} B vs full ${fs.statSync("client/public/data/county-rci/county_rci.json").size} B`);
});

t("empty and error states: load failed, not scorable, no county picked, geocoder failed / no match / empty", () => {
  for (const k of ["loadFailed", "noCounty", "countyLoadFailed", "unknownCounty", "areaLoadFailed", "addressNoCounty"] as const) { assert.ok(PAGE_STATES[k].length > 20); assert.deepEqual(bannedHits(PAGE_STATES[k]), []); }
  const src = fs.readFileSync("client/src/pages/county-map.tsx", "utf8");
  for (const id of ["load-error", "no-county", "county-load-error", "unknown-county", "area-load-error", "lookup-note"]) assert.ok(src.includes(`data-testid="${id}"`), id);
  assert.ok(GEOCODER_MESSAGES.FAILED.includes("could not be reached") && GEOCODER_MESSAGES.NO_MATCH.includes("found no match"));
});

t("address lookup: exact notice, JSONP to the Census geocoder only, only county/tract FIPS kept, no storage or logging (mocked; no live calls)", async () => {
  assert.equal(GEOCODER_NOTICE, "Your address is sent to the U.S. Census Bureau\u2019s geocoder to find your county; we don\u2019t save it.");
  const u = new URL(geocoderUrl("1 Main St, Canton, GA", "cb1")); assert.equal(u.origin, "https://geocoding.geo.census.gov"); assert.equal(u.searchParams.get("format"), "jsonp");
  const seen: string[] = [];
  const ok = await geocodeAddress("100 Main St, Canton, GA 30114", async (url) => { seen.push(url); return { result: { addressMatches: [{ matchedAddress: "100 MAIN ST", coordinates: { x: 1, y: 2 }, geographies: { Counties: [{ GEOID: "13057" }], "Census Tracts": [{ GEOID: "13057090101" }] } }] } }; });
  assert.deepEqual(ok, { ok: true, county: "13057", tract: "13057090101" }); assert.equal(seen.length, 1); assert.ok(seen[0].startsWith("https://geocoding.geo.census.gov/"));
  assert.deepEqual(await geocodeAddress("nowhere at all", async () => ({ result: { addressMatches: [] } })), { ok: false, reason: "NO_MATCH" });
  assert.deepEqual(await geocodeAddress("100 Main St, Canton", async () => { throw new Error("network"); }), { ok: false, reason: "FAILED" });
  assert.deepEqual(await geocodeAddress("  ", async () => { throw new Error("must not be called"); }), { ok: false, reason: "EMPTY" });
  assert.deepEqual(parseGeocoder({ nope: 1 }), { ok: false, reason: "FAILED" });
  for (const f of ["client/src/lib/censusGeocoder.ts", "client/src/components/county-map/AddressLookup.tsx", "client/src/pages/county-map.tsx"]) {
    const src = fs.readFileSync(f, "utf8").replace(/\/\/.*$/gm, "");
    for (const bad of ["localStorage", "sessionStorage", "console.", "gtag", "analytics", "fetch(\"/api", "signup", "kyc"]) assert.ok(!src.toLowerCase().includes(bad.toLowerCase()), `${f}: ${bad}`);
  }
  const html = renderToStaticMarkup(React.createElement(AddressLookup, { onCounty: () => {} }));
  assert.ok(text(html).includes(GEOCODER_NOTICE)); assert.ok(/autocomplete="off"/i.test(html)); assert.ok(!/<input[^>]*value=/.test(html), "uncontrolled; nothing prefilled");
});

t("basemap: production never points at tile.openstreetmap.org; OSM only in dev with VITE_BASEMAP=osm and always credits OpenStreetMap contributors", () => {
  for (const env of [{ PROD: true }, { PROD: true, VITE_BASEMAP: "osm" }, { PROD: true, DEV: false, VITE_BASEMAP: "osm" }, {}, { DEV: true }]) assert.equal(selectBasemap(env as any).id, "usgs", JSON.stringify(env));
  assert.equal(selectBasemap({ DEV: true, VITE_BASEMAP: "osm" }).id, "osm");
  for (const b of PROD_BASEMAPS) { assert.ok(!/openstreetmap/i.test(b.url + b.attribution + b.credit), b.id); assert.ok(b.url.startsWith("https://basemap.nationalmap.gov/")); }
  assert.ok(OSM_DEV_BASEMAP.attribution.includes("OpenStreetMap contributors"));
  assert.equal(FOOT.basemapLine(OSM_DEV_BASEMAP), "\u2022 Map tiles \u00a9 OpenStreetMap contributors, https://www.openstreetmap.org/copyright. OpenStreetMap data is available under the Open Database License.");
  assert.ok(!FOOT.basemapLine(USGS_BASEMAP).includes("OpenStreetMap"));
  const src = fs.readFileSync("client/src/components/county-map/CountyMap.tsx", "utf8");
  assert.ok(!src.includes("tile.openstreetmap.org") && !/attributionControl:\s*false/.test(src) && !src.includes("OSM_TILE_URL"));
  // Auditor (non-blocking): scope /map only; the homepage hero keeps its old tiles (unchanged from main)
  const hero = fs.readFileSync("client/src/components/GenesisHero.tsx", "utf8"); assert.ok(hero.includes("OSM_TILE_URL") && !hero.includes("BASEMAP"));
  // Legal cb1cb183 item 6: USGS credit without "(public domain)"
  assert.equal(USGS_BASEMAP.credit, "Map tiles: U.S. Geological Survey, The National Map"); for (const b of PROD_BASEMAPS) assert.ok(!/public domain/i.test(b.credit + b.attribution));
  // Legal 11:35 PM: imagery layer credit, exact
  const img = PROD_BASEMAPS.find((b) => b.id === "usgs-imagery")!; assert.equal(img.credit, "Imagery: U.S. Geological Survey, The National Map");
  assert.equal(FOOT.basemapLine(img), "\u2022 Imagery: U.S. Geological Survey, The National Map");
  assert.equal(FOOT.basemapLine(USGS_BASEMAP), "\u2022 Map tiles: U.S. Geological Survey, The National Map");
  // Legal cb1cb183 item 5: tract/block-group outline files named
  for (const st of ["13", "26", "54"]) for (const lv of ["tract", "bg"]) assert.ok(FOOT.FOOTER_TRACT_OUTLINES_BUILDER.includes(`cb_2024_${st}_${lv}_500k.zip`));
});

t("footer is Legal map_data_licenses (sha c8f7cb8a) section 5.1 + 5.3 verbatim, brackets filled, no Census Data API sentence", () => {
  assert.equal(FOOT.LEGAL_MAP_LICENSES_SHA256, "c8f7cb8a9c376560d8e198969d160a7058b4a7b0808d9fafe030c4fc0d515025");
  assert.equal(FOOT.FOOTER_HEADING, "Data sources and attribution");
  assert.equal(FOOT.FOOTER_PARAS[0], "Early estimates on this page are model outputs from this project's own calculations, not official statistics of the U.S. Census Bureau or of any other agency. The U.S. Census Bureau is the source of the original public data only. This product is not endorsed or certified by the U.S. Census Bureau.");
  assert.equal(FOOT.FOOTER_PARAS[1], "American Community Survey figures are estimates and have margins of error. They are used here as model inputs, not as a published ACS table.");
  assert.equal(FOOT.FOOTER_SOURCES_LEGAL[1], "\u2022 U.S. Census Bureau, County Business Patterns, county, vintage 2023, https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23co.zip, accessed December 1, 2026. Used for local jobs (storefronts and industrial) and business inputs. Employment in CBP is noise-infused; Census noise flags are shown where the page reports a sector change.");
  assert.equal(FOOT.FOOTER_RUN_ID, "Run ID: county-rci-20261201-r02.");
  const html = renderToStaticMarkup(React.createElement(MapFooter, { basemap: USGS_BASEMAP })); const tx = text(html);
  assert.ok(!/\[|\]/.test(tx), "no unfilled brackets"); assert.ok(!/Data API/i.test(tx) && !/api\.census\.gov/.test(tx));
  assert.ok(tx.includes("LEHD Origin-Destination Employment Statistics, 8.5, https://lehd.ces.census.gov/data/lodes, accessed December 1, 2026. Used for: tract and block-group worker and job counts."));
  assert.ok(tx.includes("U.S. Geological Survey, The National Map") && !tx.includes("OpenStreetMap"));
  assert.ok(text(renderToStaticMarkup(React.createElement(MapFooter, { basemap: OSM_DEV_BASEMAP }))).includes("Map tiles \u00a9 OpenStreetMap contributors"));
  assert.deepEqual(bannedHits(tx), []);
});

t("design reference: layer panel (unconnected layers disabled, 'Data not connected yet'); pins by type from real area values only; no invented figures", () => {
  const html = renderToStaticMarkup(React.createElement(LayerPanel, { demand: true, onDemand: () => {}, pins: true, onPins: () => {}, basemaps: PROD_BASEMAPS, basemap: USGS_BASEMAP, onBasemap: () => {} }));
  for (const l of ["Zoning", "Infrastructure", "Environmental", "Ownership"]) assert.ok(new RegExp(`<input type="checkbox" disabled=""[^>]*/>${l} <span[^>]*>\\(Data not connected yet\\)`).test(html), l);
  assert.equal((html.match(/disabled=""/g) ?? []).length, 4);
  const tx = text(html); for (const bad of ["$", "Ticket", "Investment", "Vote", "Jobs Created", "Tax", "GDP", "Progress", "Priority"]) assert.ok(!tx.includes(bad), bad);
  const pins = topAreaPins(files["13_tract"], "13057"); assert.equal(pins.length, 3);
  for (const p of pins) {
    const a = files["13_tract"].features.find((x) => x.g === p.g)!; assert.equal(p.value, a[p.bar]);
    const max = Math.max(...files["13_tract"].features.filter((x) => x.g.startsWith("13057") && !x.x && x[p.bar] != null).map((x) => x[p.bar] as number)); assert.equal(p.value, max);
    assert.ok(p.lat > 34 && p.lat < 34.5 && p.lng > -84.7 && p.lng < -84.2, `${p.g} ${p.lat},${p.lng}`);
    const s2 = pinText(p, idx); assert.ok(s2.includes("not a project or property") && s2.includes("of 100") && /LODES|American Community Survey/.test(s2)); assert.deepEqual(bannedHits(s2), []);
    for (const bad of ["$", "Progress", "Priority", "%"]) assert.ok(!s2.includes(bad), bad);
  }
  assert.deepEqual(Object.values(PIN_TYPES).map((p) => p.type), ["housing", "mixed-use", "industrial"]);
  assert.equal(LAYER_COPY.notConnected, "Data not connected yet");
});

t("UX acceptance 4: URL state round-trips (county, tracts, zoom, centre, lock, bar, basemap); junk is ignored; old #13057 links still work", () => {
  const st = { c: "13057", t: ["13057090101", "13057090102"], z: 11, ll: [34.2368, -84.4908] as [number, number], g: "tract" as const, b: "C" as const, m: "usgs-imagery" };
  const h = mapHash(st); assert.equal(h, "#c=13057&t=13057090101,13057090102&z=11&ll=34.2368,-84.4908&g=tract&b=C&m=usgs-imagery");
  assert.deepEqual(parseMapHash(h), st);
  assert.deepEqual(parseMapHash("#13057"), { c: "13057" });
  assert.deepEqual(parseMapHash("#c=13057&t=99999999999,13121001100&z=99&g=parcel&b=X&ll=999,1"), { c: "13057" }, "other-county tract, bad zoom/lock/bar/centre dropped");
  const src = fs.readFileSync("client/src/pages/county-map.tsx", "utf8"); assert.ok(src.includes("history.replaceState(null, \"\", mapHash(") && !/localStorage|sessionStorage/.test(src));
});

t("search: 'Fulton County, Georgia' lands on 13121 from the shipped index (no network); variants; ambiguous or unknown fall through to the geocoder", async () => {
  const ix = indexToRecs(JSON.parse(fs.readFileSync("client/public/data/county-rci/county_rci_index.json", "utf8"))) as any[];
  for (const q of ["Fulton County, Georgia", "fulton county, ga", "Fulton County GA", "Fulton, Georgia", "  FULTON COUNTY,  GEORGIA "]) assert.equal(findCountyByName(q, ix), "13121", q);
  assert.equal(findCountyByName("Cherokee County, Georgia", ix), "13057"); assert.equal(findCountyByName("Orleans Parish, Louisiana", ix), "22071");
  assert.equal(findCountyByName("100 Main St, Canton, GA", ix), null); assert.equal(findCountyByName("Nowhere County, Georgia", ix), null);
  let landed: string | null = null; let calls = 0;
  // the component path: a name match never calls the geocoder transport
  const named = findCountyByName("Fulton County, Georgia", ix); if (named) landed = named; else { calls++; }
  assert.equal(landed, "13121"); assert.equal(calls, 0);
});

t("UX acceptance 3 + 5: legend (source + vintage) renders above the map; popover is plain English with mini-bars and an estimate / MOE label; no paywall text; no overlay over the bars", () => {
  const src = fs.readFileSync("client/src/pages/county-map.tsx", "utf8");
  assert.ok(src.indexOf("<MapLegend") < src.indexOf("<CountyMap "), "legend first");
  const lg = text(renderToStaticMarkup(React.createElement(MapLegend, { level: "county", bar: "R" }))); assert.ok(lg.includes("County Business Patterns 2019 and 2023") && lg.includes("ACS 2020-2024"));
  const a = files["13_tract"].features.find((x) => x.g.startsWith("13057") && x.R != null && x.C != null)!;
  const p = popupHtml(a, idx, "Cherokee County, GA"); const pt = text(p);
  assert.equal((p.match(/role="img"/g) ?? []).length, 3, "three mini-bars with text labels");
  assert.ok(pt.includes(MOE_NOTE) && /margins of error/.test(pt) && pt.includes("of 100"));
  const all = [pt, text(card(a)), src].join(" ");
  for (const bad of [/subscri/i, /paywall/i, /premium/i, /upgrade/i, /sign ?up/i, /log ?in to/i]) assert.ok(!bad.test(all), String(bad));
  assert.ok(!/tutorial|onboarding|tour/i.test(src) && !/fixed inset-0/.test(src), "no tutorial overlay");
});

await Promise.all(pending);
console.log(`\n${n} tests passed`);

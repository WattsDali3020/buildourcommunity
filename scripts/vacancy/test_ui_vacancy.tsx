// PR3 UI tests for the "Empty or worn-out buildings" layer. Run from repo root: npx tsx scripts/vacancy/test_ui_vacancy.tsx
// Renders the real panel with the real shipped files. Reads the Legal wording file and the Modeler's feed read-only to check
// verbatim strings; if those are missing the test FAILS unless BOC_ALLOW_REBUILD_SKIP=1.
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VACANCY_COPY as V, VACANCY_RUN_ID, readingText, strictlyBelowPct, tractGroup, vacancyBannedHits, isShown, type VacCountyFile, type VacTractFile, type VacPair } from "../../client/src/lib/vacancyLayer";

(globalThis as any).React = React;
const { VacancyPanel } = await import("../../client/src/components/county-map/VacancyPanel");
const { LayerPanel } = await import("../../client/src/components/county-map/LayerPanel");
const { PROD_BASEMAPS } = await import("../../client/src/lib/mapTiles");
const D = "client/public/data/vacancy/";
const US: VacCountyFile = JSON.parse(fs.readFileSync(D + "us_counties.json", "utf8"));
const TR: Record<string, VacTractFile> = Object.fromEntries(["13", "26", "54"].map((s) => [s, JSON.parse(fs.readFileSync(D + s + "_tract.json", "utf8"))]));
const LEGAL = "/workspace/artifacts/legal/pr2_pr3_page_wording_20261201.md";
const FEED = "/workspace/artifacts/research/county_demand_bars_20261201/distress_vacancy_feed.md";
const MOD = (c: string) => `/workspace/artifacts/research/county_demand_bars_20261201/distress_json/distress_${c}.json`;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
let n = 0; const fails: string[] = [];
const t = (name: string, fn: () => void) => { try { fn(); n++; console.log("ok -", name); } catch (e) { fails.push(name); console.log("FAIL -", name, "\n", e); } };
const need = (...ps: string[]) => { const miss = ps.filter((p) => !fs.existsSync(p)); if (!miss.length) return true;
  if (process.env.BOC_ALLOW_REBUILD_SKIP === "1") { console.log(`SKIPPED (BOC_ALLOW_REBUILD_SKIP=1): inputs missing on this machine: ${miss}`); return false; }
  throw new Error(`inputs missing (set BOC_ALLOW_REBUILD_SKIP=1 to skip with this reason): ${miss}`); };
const panel = (p: Partial<React.ComponentProps<typeof VacancyPanel>>) => renderToStaticMarkup(React.createElement(VacancyPanel, {
  county: "13057", countyName: "Cherokee County", state: "Georgia", countyPair: US.counties["13057"], tractFile: TR["13"], tractFileExpected: true, pins: [], level: "county", loadError: false, ...p }));

t("Legal sec. 3 strings are verbatim (file sha 8e89d532)", () => {
  if (!need(LEGAL)) return;
  const L = fs.readFileSync(LEGAL, "utf8");
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(LEGAL)).digest("hex"), "8e89d53297aa8a0e5be7f719d7dcbb7fcc20f66321657edf8919cf7253e687fc");
  assert.ok(L.includes("**Title:** Empty or worn-out buildings in this [census tract / block group]")); assert.equal(V.title("census tract"), "Empty or worn-out buildings in this census tract");
  assert.ok(L.includes(`**When not displayable:** ${V.notDisplayable}`));
  const intro = L.match(/\*\*Intro:\*\* (These figures are counts[^\n]+)/)![1].replace("([table, e.g. B25002 / B25004], [vintage])", "(B25004 / B25001, 2020-2024)");
  assert.equal(V.intro, intro);
  const disp = L.match(/\*\*When displayable:\*\* ([^\n]+)/)![1];
  const frame = disp.split(/\[[^\]]+\]/).map((s) => s.trim()).filter(Boolean);   // fixed words between the placeholders
  const o = V.displayO("census tract", 120, 8.6, 1395);
  let at = 0; for (const f of frame) { const i = o.indexOf(f, at); assert.ok(i >= at, `frame "${f}" missing or out of order in: ${o}`); at = i + f.length; }
  assert.equal(o, "In this census tract, 120 housing units were listed as vacant in ACS table B25004 (\u201cOther vacant\u201d), 2020-2024. Share: 8.6% of 1,395 housing units (ACS table B25001, 2020-2024). Early estimate \u2014 source count, not an appraisal, not a valuation, not advice.");
  assert.ok(L.includes("Public layer title requested by the hub: **Empty or worn-out buildings**")); assert.equal(V.layerName, "Empty or worn-out buildings");
});

t("Legal 12:41 AM ET Dec 2 (pr23_vacancy_strings_check_20261202.md, sha 95a5e604): pre-1960 subheading and ACS margins-of-error line, verbatim; age-not-condition line stays", () => {
  assert.equal(V.ageHeading, "Older housing (built before 1960)");
  assert.equal(V.readingLabel.b, "Older housing (built before 1960)");
  assert.equal(V.ageNotCondition, "A building\u2019s age is not a finding about its condition.");
  assert.ok(V.introAge.endsWith(V.ageNotCondition));
  assert.equal(V.moeNote, "ACS figures are survey estimates with margins of error; small areas can swing year to year.");
  const tx = text(panel({}));
  assert.ok(tx.includes("Older housing (built before 1960)"));
  assert.ok(tx.includes("A building\u2019s age is not a finding about its condition."));
  assert.ok(tx.includes("ACS figures are survey estimates with margins of error; small areas can swing year to year."));
  const html = panel({});
  assert.ok(/data-testid="vacancy-moe-note"/.test(html) && /data-testid="vacancy-age-condition"/.test(html));
});

t("percentile tooltip verbatim from the Modeler's feed (FactChecker v6); run label COUNTY RUN + DV run ID", () => {
  assert.equal(V.pctTooltip, "The percentile is the share of other areas in the same comparison group with a strictly lower rate. It is not a score and not a label for any home or owner.");
  if (need(FEED)) assert.ok(fs.readFileSync(FEED, "utf8").includes("`" + V.pctTooltip + "`"));
  assert.equal(V.runLabel, "Run label: COUNTY RUN, DV-e8eb718-20261201-r01 \u2014 December 1, 2026 (America/New_York).");  // Auditor R1-1
  assert.equal(VACANCY_RUN_ID, "DV-e8eb718-20261201-r01");
  assert.equal(US.run_id, VACANCY_RUN_ID); assert.equal(US.run_kind, "COUNTY RUN"); for (const f of Object.values(TR)) assert.equal(f.run_id, VACANCY_RUN_ID);
});

t("strictly-below formula: TS helper == generator; documented ties (p0.0, p87.5) are not mid-rank", () => {
  if (!need(MOD("13057"), MOD("54047"), MOD("26163"))) return;
  let checked = 0;
  for (const c of ["13057", "26163", "54047"]) {
    const m = JSON.parse(fs.readFileSync(MOD(c), "utf8"));
    const peers = Object.values<any>(m.tracts).filter((x) => x.in_peer_set);
    const so = peers.map((x) => x.other_vacant_rate).sort((a, b) => a - b); const sb = peers.map((x) => x.pre1960).filter((x) => x != null).sort((a, b) => a - b);
    for (const [g, x] of Object.entries<any>(m.tracts)) {
      if (!x.in_peer_set) continue;
      assert.equal(strictlyBelowPct(so, x.other_vacant_rate), x.other_vacant_pctile, g); assert.equal(strictlyBelowPct(sb, x.pre1960), x.pre1960_pctile, g); checked++;
      const s = TR[c.slice(0, 2)].tracts[g];   // shipped percentile, when shown, is the Modeler's own
      if (isShown(s.o)) assert.equal(s.o.p, x.other_vacant_pctile, g); if (isShown(s.b)) assert.equal(s.b.p, x.pre1960_pctile, g);
    }
  }
  assert.equal(checked, 56 + 579 + 8);
  const ch = JSON.parse(fs.readFileSync(MOD("13057"), "utf8")); assert.equal(ch.tracts["13057091107"].other_vacant_pctile, 0.0);
  const so = Object.values<any>(ch.tracts).filter((x) => x.in_peer_set).map((x) => x.other_vacant_rate).sort((a: number, b: number) => a - b);
  const ties = so.filter((v: number) => v === 0).length; assert.ok(ties > 1, "many tied at 0"); assert.notEqual(Math.round(1000 * (ties / 2) / so.length) / 10, 0, "mid-rank would differ");
  const mc = JSON.parse(fs.readFileSync(MOD("54047"), "utf8")); assert.equal(mc.tracts["54047953600"].other_vacant_pctile, 87.5);
});

t("county card: both readings, separate, US-county group, tooltip next to each percentile; Legal text when suppressed", () => {
  const tx = text(panel({}));
  const w = US.counties["26163"]; assert.ok(isShown(w.o) && isShown(w.b));
  const tw = text(panel({ county: "26163", countyName: "Wayne County", state: "Michigan", countyPair: w, tractFile: TR["26"] }));
  assert.ok(tw.includes("Empty or worn-out buildings in this county: Wayne County"));
  assert.ok(tw.includes(V.displayO("county", w.o.n, w.o.s, w.o.d)) && tw.includes(V.displayB("county", w.b.n, w.b.s, w.b.d)));
  assert.ok(tw.includes(`Percentile: ${w.o.p!.toFixed(1)}, compared with US counties with at least 50 housing units.`));
  assert.equal((tw.match(/strictly lower rate/g) ?? []).length, 2); assert.ok(tw.includes(V.separate) && tw.includes(V.intro) && tw.includes(V.introAge));
  assert.ok(tx.includes(V.runLabel) && tx.includes(V.source));
  const sup: VacPair = { o: { x: "small" }, b: { x: "comp" } };
  const ts = text(panel({ countyPair: sup })); assert.equal((ts.match(/Not scorable\. The count is suppressed/g) ?? []).length, 2); assert.ok(!/Percentile:/.test(ts));
});

t("tract cards: pinned tracts only, own values, state-fallback group named; no numbers on suppressed readings; never a fill", () => {
  const g = Object.keys(TR["26"].tracts).find((x) => x.startsWith("26163") && isShown(TR["26"].tracts[x].o) && isShown(TR["26"].tracts[x].b))!;
  const h = Object.keys(TR["26"].tracts).find((x) => x.startsWith("26163") && TR["26"].tracts[x].o.hasOwnProperty("x"))!;
  const tx = text(panel({ county: "26163", countyName: "Wayne County", state: "Michigan", countyPair: US.counties["26163"], tractFile: TR["26"], level: "tract", pins: [g, h] }));
  const r = TR["26"].tracts[g]; if (!isShown(r.o)) throw new Error();
  assert.ok(tx.includes(V.displayO("census tract", r.o.n, r.o.s, r.o.d)) && tx.includes(V.groupCounty));
  const hidden = text(panel({ county: "26163", countyName: "Wayne County", state: "Michigan", countyPair: US.counties["26163"], tractFile: TR["26"], level: "tract", pins: [h] }));
  assert.ok(hidden.includes(V.notDisplayable)); assert.equal(hidden.split("Empty or worn-out buildings in this census tract").length, 2);
  // state fallback: a GA county with fewer than 5 in-county peers
  const fb = Object.entries(TR["13"].peers).find(([, p]) => p.mode === "state_fallback")![0];
  const fg = Object.keys(TR["13"].tracts).find((x) => x.startsWith(fb))!;
  assert.equal(tractGroup(TR["13"], fg, "Georgia"), V.groupState("Georgia"));
  // a tract outside the shipped file (no row) gets Legal's not-displayable text, not a neighbour's numbers
  assert.equal(readingText("o", undefined, "census tract", V.groupCounty).body, V.notDisplayable);
  // block groups: note only, no cards
  const bg = text(panel({ level: "bg", pins: ["130570901011"] })); assert.ok(bg.includes(V.blockGroups) && !bg.includes("in this census tract:"));
  // state not built: county card still shown, neighbourhood note
  const al = text(panel({ county: "01001", countyName: "Autauga County", state: "Alabama", countyPair: US.counties["01001"], tractFile: null, tractFileExpected: false }));
  assert.ok(al.includes(V.notBuiltState) && al.includes("in this county: Autauga County"));
  assert.ok(text(panel({ loadError: true })).includes(V.loadFailed)); assert.ok(text(panel({ county: null })).includes(V.pickCounty));
});

t("banned words: no blight/slum/distress label and no money or offer words in any rendered card (all shipped tracts + every US county)", () => {
  const bad: string[] = [];
  for (const [g, pair] of Object.entries(US.counties)) for (const k of ["o", "b"] as const) { const r = readingText(k, pair[k], "county", V.groupUS); const hits = vacancyBannedHits(r.body + " " + (r.pct ?? "")); if (hits.length) bad.push(g + hits); }
  for (const f of Object.values(TR)) for (const [g, pair] of Object.entries(f.tracts)) for (const k of ["o", "b"] as const) { const r = readingText(k, pair[k], "census tract", V.groupCounty); if (vacancyBannedHits(r.body).length) bad.push(g); }
  assert.deepEqual(bad, []);
  const all = text(panel({ county: "26163", countyName: "Wayne County", state: "Michigan", countyPair: US.counties["26163"], tractFile: TR["26"], level: "tract", pins: Object.keys(TR["26"].tracts).slice(0, 40) }));
  assert.deepEqual(vacancyBannedHits(all), []); assert.ok(!/blight/i.test(all.split(V.intro).join(" ")), "blight only inside Legal's intro");
  for (const s of Object.values(V)) if (typeof s === "string") assert.deepEqual(vacancyBannedHits(s), [], s);
});

t("toggle: off by default, independent of the demand layer; files fetched only after the layer is switched on", () => {
  const html = renderToStaticMarkup(React.createElement(LayerPanel, { demand: true, onDemand: () => {}, pins: true, onPins: () => {}, basemaps: PROD_BASEMAPS, basemap: PROD_BASEMAPS[0], onBasemap: () => {}, vacancy: false, onVacancy: () => {} }));
  assert.ok(/data-testid="layer-vacancy"/.test(html) && text(html).includes("Empty or worn-out buildings")); assert.ok(!/data-testid="layer-vacancy"[^>]*checked/.test(html));
  const src = fs.readFileSync("client/src/pages/county-map.tsx", "utf8");
  assert.ok(src.includes("const [vacOn, setVacOn] = useState(false);"));
  for (const l of src.split("\n").filter((x) => x.includes("VBASE +"))) assert.ok(/if \(vacOn && !vacUS\)|getOnce<VacTractFile>/.test(l), l);
  assert.ok(src.includes("if (!vacOn || !vacStateBuilt"), "tract file only when on and built");
  const cm = src.match(/<CountyMap [^>]*>/)![0]; assert.ok(!/vac/i.test(cm), "the map shading (demand) gets nothing from the layer");
});

t("the layer does not change the demand bars: no import of vacancy code in the bar libs or map", () => {
  for (const f of ["client/src/lib/countyRci.ts", "client/src/lib/tractRci.ts", "client/src/components/county-map/CountyMap.tsx", "client/src/components/county-map/TractPanel.tsx", "client/src/components/county-map/CountyBarsPanel.tsx"])
    assert.ok(!/vacancyLayer|VacancyPanel|\/data\/vacancy/.test(fs.readFileSync(f, "utf8")), f);
});

console.log(`\n${n} tests passed, ${fails.length} failed`);
process.exitCode = fails.length ? 1 : 0;

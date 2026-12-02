// UI copy tests for the county bars. Run from repo root: npx tsx scripts/county-rci/test_ui.tsx
// Renders the real components with the real built data and checks banned words, required labels and fail-closed states.
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { COPY, METHOD_NOTES, SUB_COPY, SECTOR_COPY, HOUSING_COPY, percentileText, bannedHits, colorFor, describe, fmt, isStale, sourceLine, type CountyRciData, type CountyRec } from "../../client/src/lib/countyRci";

(globalThis as any).React = React; // tsx compiles with the classic JSX runtime
const { CountyBarsPanel, PageStatement } = await import("../../client/src/components/county-map/CountyBarsPanel");
const data: CountyRciData = JSON.parse(fs.readFileSync("client/public/data/county-rci/county_rci.json", "utf8"));
const detail = JSON.parse(fs.readFileSync("client/public/data/county-rci/county_rci_detail.json", "utf8"));
const by = new Map<string, CountyRec>(data.counties.map((c) => [c.g, c]));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

t("required Legal copy is present verbatim", () => {
  assert.equal(COPY.header, "County early estimates");
  assert.ok(COPY.subhead.endsWith("Educational. Proposed design, not live, not an offer."));
  assert.equal(COPY.perBar, "Early estimate \u2014 model output, not an appraisal, not a valuation, not advice.");
  assert.equal(COPY.missing, "Not scorable. We only use that county\u2019s own data. We do not show a guessed number.");
});

const allHtml: string[] = [];
for (const fips of ["13057", "13121", "26163", "54047", "72001", "15005", "48269", "02020"]) {
  const c = by.get(fips)!; assert.ok(c, fips);
  const html = renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: detail[fips] ?? null, today: new Date("2026-12-01") }));
  allHtml.push(html);
  t(`${fips} ${c.n}: no banned words, three bars, per-bar label and sources`, () => {
    const tx = text(html);
    assert.deepEqual(bannedHits(tx), [], tx.slice(0, 200));
    for (const k of ["R", "C", "I"]) assert.ok(html.includes(`data-testid="bar-${k}"`));
    assert.equal((tx.match(/Early estimate \u2014 model output, not an appraisal, not a valuation, not advice\./g) ?? []).length, 3);
    assert.ok(!tx.includes("Educational. Proposed design, not live, not an offer."), "disclaimer is page-level, once");
    assert.ok(/Sources: .*2020-2024/.test(tx));
  });
}

t("Puerto Rico: C and I are Not scorable with a reason, never a number", () => {
  const c = by.get("72001")!; assert.equal(c.C, null); assert.equal(c.I, null);
  const tx = text(allHtml[4]);
  assert.ok(tx.includes("Puerto Rico is not in County Business Patterns")); assert.ok((tx.match(/Not scorable/g) ?? []).length >= 4);
});
t("Kalawao and King TX: reason NO_CBP_ROW text", () => { for (const i of [5, 6]) assert.ok(text(allHtml[i]).includes("no County Business Patterns 2023 row")); });
t("McDowell shows the low-count flag and still has a number", () => { const c = by.get("54047")!; assert.ok(c.I != null); assert.ok(text(allHtml[3]).includes("fewer than 500 local jobs")); });
t("Cherokee shows ratio counts for C and I from its own county row", () => { const tx = text(allHtml[0]); assert.ok(tx.includes("89,686 resident workers") && tx.includes("50,845 local jobs")); });
t("Fulton: workers sub-bars saturate at 0 and are shown; job-center badge; headline 28/42 (v1.2)", () => {
  const c = by.get("13121")!; assert.equal(Math.round(c.Cw![0]!), 0); assert.equal(Math.round(c.Iw![0]!), 10); assert.equal(Math.round(c.C!), 28); assert.equal(Math.round(c.I!), 42);
  const tx = text(allHtml[1]); assert.ok(tx.includes(SUB_COPY.jobCenter)); assert.ok(tx.includes("Lower than about 99 of 100 U.S. counties")); assert.ok(tx.includes("does not mean no business demand"));
});
t("Cherokee shows both sub-bars and no job-center badge", () => {
  const tx = text(allHtml[0]); assert.ok(tx.includes(SUB_COPY.workers) && tx.includes(SUB_COPY.growth)); assert.ok(!tx.includes(SUB_COPY.jobCenter));
  assert.deepEqual(by.get("13057")!.Cw!.slice(0, 1).map(Math.round), [69]); assert.deepEqual(by.get("13057")!.Cg!.slice(0, 1).map(Math.round), [76]);
});
t("Connecticut planning region: growth missing is stated, headline is the workers bar alone", () => {
  const c = by.get("09110")!; assert.equal(c.Cg![0], null); assert.ok(c.C != null);
  assert.equal(Math.round(c.C!), Math.round(c.Cw![0]!));
  const html = renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: null, today: new Date("2026-12-01") }));
  assert.ok(html.includes('data-testid="growth-missing-C"')); assert.deepEqual(bannedHits(text(html)), []);
});
t("v1.2: growth driver with noise flag (McDowell C: health care, +457, H); Fulton data-center jobs not counted", () => {
  const tx = text(allHtml[3]); assert.ok(tx.includes("Biggest change: health care and social assistance (NAICS 62), +457 jobs, 2019 to 2023 (Census noise flag H: moderate noise)."), tx);
  assert.ok(text(allHtml[1]).includes("13,022 data-center jobs (NAICS 518210) are not counted."));
});
t("v1.2: homes shows its three housing readings; sector lists shown for C and I", () => {
  for (const h of allHtml.slice(0, 4)) { assert.ok(h.includes('data-testid="sub-R"')); assert.ok(h.includes('data-testid="sectors-C"') && h.includes('data-testid="sectors-I"')); }
  assert.ok(text(allHtml[0]).includes("Factories, warehouses & trucking"));
});
t("hub pick: 'only that county' sentence replaced exactly; Builder peer note dropped", () => {
  assert.ok(COPY.whatItIs.includes("Uses this county\u2019s own public data, compared with all US counties.")); assert.ok(!/only for that county/.test(COPY.whatItIs));
  assert.ok(!("peer" in METHOD_NOTES));
});
t("sub-bar copy is clean; percentile text", () => {
  for (const s of [SECTOR_COPY.C, SECTOR_COPY.I, HOUSING_COPY.heading, HOUSING_COPY.note]) assert.deepEqual(bannedHits(s), [], s);
  for (const s of Object.values(SUB_COPY)) assert.deepEqual(bannedHits(s), [], s);
  assert.equal(percentileText(0.4), "Lower than about 99 of 100 U.S. counties"); assert.equal(percentileText(71.3), "Higher than about 71 of 100 U.S. counties"); assert.equal(percentileText(12.7), "Lower than about 87 of 100 U.S. counties"); assert.equal(percentileText(null), null);
});

t("page statement: no banned words, sources with vintage, run label, judgment list", () => {
  const html = renderToStaticMarkup(React.createElement(PageStatement, { meta: data.meta }));
  const tx = text(html);
  assert.deepEqual(bannedHits(tx), [], tx);
  assert.ok(tx.includes("2020-2024") && tx.includes("2023") && tx.includes("Run label: ANALOG"));
  assert.ok(tx.includes("Judgment calls in the method"));
  assert.ok(!/angier/i.test(tx));
});
t("method notes and header copy are clean", () => {
  for (const s of [COPY.header, COPY.subhead, COPY.whatItIs, COPY.whatItIsNot, COPY.countyIntro, COPY.barNote, COPY.runLabel, ...Object.values(COPY.barLabels), ...Object.values(METHOD_NOTES)]) assert.deepEqual(bannedHits(s), [], s);
});
t("banned-word checker catches the words Legal lists", () => {
  for (const w of ["invest", "returns", "ROI", "APR", "yield", "dividend", "price", "token", "raise", "profit", "gain", "appreciation", "guaranteed", "coming soon", "waitlist", "blighted", "pocket of blight", "slum", "distressed", "Angier", "$12.50", "sign up", "appraisal"]) assert.ok(bannedHits(`x ${w} y`).length > 0, w);
  assert.deepEqual(bannedHits("Not an appraisal, not a valuation, not advice. Not an offer."), []);
});
t("stale label appears after the review date", () => {
  assert.ok(!isStale(data.meta.sources.acs, new Date("2027-12-31T12:00:00Z"))); assert.ok(isStale(data.meta.sources.acs, new Date("2028-01-02")));
  assert.ok(sourceLine("C", data.meta, new Date("2028-02-01")).includes("stale"));
});
t("fmt/describe/colorFor basics", () => {
  assert.equal(fmt(null), "Not scorable"); assert.equal(fmt(61.6), "62"); assert.equal(describe(50), "near the typical county"); assert.equal(describe(70), "above the typical county"); assert.equal(describe(20), "below the typical county");
  assert.equal(colorFor(null), "#d4d4d8");
});
console.log(`${n} tests passed`);

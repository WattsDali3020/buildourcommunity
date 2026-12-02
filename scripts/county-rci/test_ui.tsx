// UI copy tests for the county bars. Run from repo root: npx tsx scripts/county-rci/test_ui.tsx
// Renders the real components with the real built data and checks banned words, required labels and fail-closed states.
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { COPY, GROWTH_BLANK_JUDGMENT, HOVER_BANNED, growthMissingText, safeHover, HOUSING_LABELS, HOUSING_TOOLTIP, METHOD_NOTES, runLabel, inputRows, detailValue, SUB_COPY, SECTOR_COPY, HOUSING_COPY, percentileText, bannedHits, colorFor, describe, fmt, isStale, sourceLine, type CountyRciData, type CountyRec } from "../../client/src/lib/countyRci";

(globalThis as any).React = React; // tsx compiles with the classic JSX runtime
const { CountyBarsPanel, PageStatement } = await import("../../client/src/components/county-map/CountyBarsPanel");
const { MapShell, SHELL_COPY } = await import("../../client/src/components/county-map/MapShell");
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
  assert.equal(COPY.missing, "Not scorable. We never fill this county's figures with another county's data, and we do not show a guessed number. Other counties' data are used only as the comparison group.");
  assert.equal(COPY.whatItIs, "Early, automated estimates for educational use. Uses this county's own public data, compared with all US counties. Each bar shows how this county ranks against all US counties; it is not a count or dollar amount of demand.");
});

const allHtml: string[] = [];
for (const fips of ["13057", "13121", "26163", "54047", "72001", "15005", "48269", "02020"]) {
  const c = by.get(fips)!; assert.ok(c, fips);
  const html = renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: detail[fips] ?? null, today: new Date("2026-12-01") }));
  allHtml.push(html);
  t(`${fips} ${c.n}: no banned words, three bars, early-estimate label once for the three bars, and sources`, () => {
    const tx = text(html);
    assert.deepEqual(bannedHits(tx), [], tx.slice(0, 200));
    for (const k of ["R", "C", "I"]) assert.ok(html.includes(`data-testid="bar-${k}"`));
    assert.equal((tx.match(/Early estimate \u2014 model output, not an appraisal, not a valuation, not advice\./g) ?? []).length, 1);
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
t("Fulton: workers sub-bars saturate at 0 and are shown; job-center badge; headline 28/43 (v1.3-r02)", () => {
  const c = by.get("13121")!; assert.equal(Math.round(c.Cw![0]!), 0); assert.equal(Math.round(c.Iw![0]!), 5); assert.equal(Math.round(c.C!), 28); assert.equal(Math.round(c.I!), 43);
  const tx = text(allHtml[1]); assert.ok(tx.includes(SUB_COPY.jobCenter)); assert.ok(tx.includes("Lower than about 99 of 100 U.S. counties")); assert.ok(tx.includes("does not mean no business demand"));
});
t("Cherokee shows both sub-bars and no job-center badge", () => {
  const tx = text(allHtml[0]); assert.ok(tx.includes(SUB_COPY.workers) && tx.includes(SUB_COPY.growth)); assert.ok(!tx.includes(SUB_COPY.jobCenter));
  assert.deepEqual(by.get("13057")!.Cw!.slice(0, 1).map(Math.round), [70]); assert.deepEqual(by.get("13057")!.Cg!.slice(0, 1).map(Math.round), [78]);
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
  assert.ok(text(allHtml[0]).includes("Factories, warehouses & transport"));
});
t("hub pick: 'only that county' sentence replaced exactly; Builder peer note dropped", () => {
  assert.ok(COPY.whatItIs.includes("Uses this county's own public data, compared with all US counties.")); assert.ok(!/only for that county/.test(COPY.whatItIs));
  assert.ok(!("peer" in METHOD_NOTES));
});
t("Auditor 1 + hub R1-2: run label carries COUNTY RUN, the run ID, date and comparison group; changelog declares the label-only change", () => {
  assert.equal(data.meta.run_id, "county-rci-20261201-r02"); assert.ok(/^county-rci-\d{8}-r\d{2}$/.test(data.meta.run_id));
  const rl = runLabel(data.meta);
  assert.equal(rl, "COUNTY RUN, county-rci-20261201-r02 \u2014 Dec 1, 2026 (America/New_York). Comparison group: all US counties, American Community Survey 2020-2024 and County Business Patterns 2019 and 2023.");
  assert.ok(!rl.includes("ANALOG"));
  const cp = renderToStaticMarkup(React.createElement(PageStatement, { meta: data.meta })) + renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: by.get("13057")!, meta: data.meta, detail: detail["13057"], today: new Date("2026-12-01") }));
  assert.ok(text(cp).includes("Run label: COUNTY RUN, county-rci-20261201-r02 \u2014 Dec 1, 2026") && !text(cp).replace(METHOD_NOTES.changelog, "").includes("ANALOG"), "ANALOG only inside the changelog sentence");
  assert.ok(text(cp).includes(METHOD_NOTES.changelog) && METHOD_NOTES.changelog.includes("label change only; no figure changed"));
  assert.equal(data.meta.run_kind, "ANALOG", "county_rci.json unchanged (display-side relabel)");
  const html = renderToStaticMarkup(React.createElement(PageStatement, { meta: data.meta })); assert.ok(text(html).includes("Run label: COUNTY RUN, county-rci-20261201-r02"));
});
t("Auditor 2: /map uses the minimal shell (no site Header/Footer); full page copy has no banned words", () => {
  const src = fs.readFileSync("client/src/pages/county-map.tsx", "utf8");
  assert.ok(!/components\/Header|components\/Footer|<Header|<Footer/.test(src)); assert.ok(src.includes("<MapShell>"));
  const literals = (src.match(/>[^<>{}]+</g) ?? []).map((x) => x.slice(1, -1)).filter((x) => !/[;=()\[\]]/.test(x)).concat(src.match(/"[^"\n]{4,}"/g) ?? []);
  for (const l of literals) assert.deepEqual(bannedHits(l), [], l);
  const c = by.get("13121")!;
  const page = renderToStaticMarkup(React.createElement(MapShell, null,
    React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: detail["13121"], today: new Date("2026-12-01") }),
    React.createElement(PageStatement, { meta: data.meta })));
  const tx = text(page); assert.deepEqual(bannedHits(tx), [], tx.slice(0, 300));
  for (const w of [/invest/i, /token/i, /\bspv\b/i, /escrow/i, /founder economics/i, /waitlist/i, /cherokee county alpha/i]) assert.ok(!w.test(tx), String(w));   // R2-4: case-insensitive
  for (const bad of ["Founder economics: Escrow pays 1% of gross at funding.", "ESCROW", "Spv", "Tokenized"]) assert.ok(bannedHits(bad).length > 0, bad);   // mutation M3 now caught
  assert.ok(tx.includes(SHELL_COPY.footer));
});
t("Auditor 4: nine-bar detail only under homes; storefronts and industrial list their real inputs incl. driver and noise flag", () => {
  const html = allHtml[0];
  assert.equal((html.match(/Nine-bar detail behind this figure/g) ?? []).length, 1); assert.ok(html.includes('data-testid="nine-bar-R"'));
  assert.ok(html.includes('data-testid="inputs-C"') && html.includes('data-testid="inputs-I"'));
  const rows = inputRows(by.get("13057")!, "C").map((r) => r.label + ": " + r.value).join(" | ");
  assert.ok(rows.includes("Resident workers of this kind: 89,686") && rows.includes("Local jobs of this kind, 2023: 50,845") && rows.includes("Workers per local job (ratio): 1.76"), rows);
  assert.ok(rows.includes("Largest sector change: health care and social assistance (NAICS 62), +2,445 jobs, 2019 to 2023 (Census noise flag H: moderate noise)."), rows);
  assert.deepEqual(data.meta.mapping.C.bars, []); assert.deepEqual(data.meta.mapping.I.bars, []);
});
t("Auditor 5: corrections paragraph is on the page (contact itself is checked by the hard TODO merge gate at the end)", () => {
  const tx = text(renderToStaticMarkup(React.createElement(PageStatement, { meta: data.meta })));
  assert.ok(tx.includes("Corrections: If you own property in the area shown"));
  assert.ok(tx.includes("https://github.com/WattsDali3020/buildourcommunity/issues/new?title=Data%20correction"));
  assert.ok(tx.includes("opening a GitHub issue (requires a GitHub account)"));
  assert.ok(!tx.includes("Report a data correction"), "page must not claim a label that does not exist");
});
t("Auditor 6 + nits: scale says 50 is typical; rent shows $ and source label; detail-load failure is stated", () => {
  assert.ok(METHOD_NOTES.scale.includes("50 is the typical county") && !/0 is the typical county\)/.test(JSON.stringify(METHOD_NOTES)));
  assert.equal(detailValue("median_gross_rent", 1799), "$1,799 (ACS 2020\u201324, county, estimate)"); assert.deepEqual(bannedHits(detailValue("median_gross_rent", 1799)), []);
  assert.ok(text(allHtml[0]).includes("(ACS 2020\u201324, county, estimate)"));
  const html = renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: by.get("13057")!, meta: data.meta, detail: null, detailError: true }));
  assert.ok(html.includes('data-testid="detail-error"'));
});
t("Legal: never fill from another county: every null bar says Not scorable with a reason (all 3,222)", () => {
  for (const c of data.counties) for (const k of ["R", "C", "I"] as const) if (c[k] == null) assert.ok(c.x?.[k], c.g + k);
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
  assert.ok(tx.includes("2020-2024") && tx.includes("2023") && tx.includes("Run label: COUNTY RUN, county-rci-20261201-r02"));
  assert.ok(tx.includes("Judgment calls in the method"));
  assert.ok(!/angier/i.test(tx));
});
t("method notes and header copy are clean", () => {
  for (const s of [COPY.header, COPY.subhead, COPY.whatItIs, COPY.whatItIsNot, COPY.countyIntro, COPY.barNote, COPY.corrections, ...Object.values(COPY.barLabels), ...Object.values(METHOD_NOTES)]) assert.deepEqual(bannedHits(s), [], s);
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
const LEGAL_TOOLTIP = "Model housing group based on home costs and area-level resident measures (job types, unemployment and poverty rates). It describes the area as a whole, not any person, household or home.";
t("Legal labels (pr2_pr3_page_wording sha 8e89d532, section 1): Housing group A/B/C and the exact tooltip; engine names never visible", () => {
  assert.deepEqual(HOUSING_LABELS, { housing_premium: "Housing group A", housing_worker: "Housing group B", housing_underemployed: "Housing group C" });
  assert.equal(HOUSING_TOOLTIP, LEGAL_TOOLTIP);
  for (const html of allHtml) {
    const tx = text(html);
    for (const eng of ["Premium housing", "Worker housing", "Underemployed housing", "Underemployed labor", "underemployed over older", "Higher-cost homes", "Mid-range homes", "Lower-cost homes", "cost band"]) assert.ok(!tx.toLowerCase().includes(eng.toLowerCase()), eng);
    assert.deepEqual(bannedHits(tx), []);
  }
  const tx0 = text(allHtml[0]);
  for (const l of ["Housing group A", "Housing group B", "Housing group C", LEGAL_TOOLTIP]) assert.ok(tx0.includes(l), l);
  assert.equal((allHtml[0].match(new RegExp(`title="${LEGAL_TOOLTIP.replace(/[().]/g, "\\$&")}"`, "g")) ?? []).length >= 6, true, "tooltip on each housing sub-bar and nine-bar row");
  const page = renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: by.get("13057")!, meta: data.meta, detail: detail["13057"], today: new Date("2026-12-01") }));
  const tp = text(page); assert.ok(tp.includes("Housing group C input (ratio)") && !/underemployed/i.test(tp)); assert.deepEqual(bannedHits(tp), []);
  for (const bad of ["Underemployed housing", "LOW-INCOME area", "a Distressed tract", "Blighted", "Poor areas"]) assert.ok(bannedHits(bad).length > 0, bad);   // case-insensitive
  assert.equal(data.meta.bars.housing_underemployed.label, "Underemployed housing", "engine names unchanged in data");
});

t("Legal option B hover: no rendered text, title or aria-* contains low-income, idle, stress, underemployed, poor areas; override exact", () => {
  // N-R6-a: BAR_NOTE_DISPLAY removed (labor bars are not displayed); no engine bar note is rendered anywhere.
  const attrs = (html: string) => Array.from(html.matchAll(/\s(?:title|aria-[a-z]+)="([^"]*)"/g)).map((m) => m[1]);
  const pages = [...allHtml, renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: by.get("13057")!, meta: data.meta, detail: detail["13057"], today: new Date("2026-12-01") }))];
  let n2 = 0;
  for (const html of pages) for (const s of [text(html), ...attrs(html)]) { n2++; for (const r of HOVER_BANNED) assert.ok(!r.test(s), `${r} in: ${s.slice(0, 120)}`); }
  assert.ok(n2 > 100);
  for (const html of pages) for (const b of Object.values(data.meta.bars) as { notes?: string }[]) if (b.notes) assert.ok(!html.includes(b.notes), `engine note rendered: ${b.notes}`);
  for (const w of ["low-income homes", "poor areas", "low-income", "idle", "stress", "underemployed"]) assert.ok(HOVER_BANNED.some((r) => r.test(`x ${w} y`)), w);
  assert.equal(safeHover("Surplus = idle/low-income labor (stress)."), undefined);
  assert.match(data.meta.bars.labor_underemployed.notes, /low-income/, "engine note unchanged in data (meta relabel deferred)");
});

t("Auditor R3-2: Not-scorable headline shows no sub-bars and no growth note (31117, 28055)", () => {
  for (const g of ["31117", "28055"]) {
    const c = by.get(g)!;
    const tx = text(renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: detail[g] ?? null, today: new Date("2026-12-01") })));
    assert.ok(!tx.includes("worker reading alone"), g);
    for (const k of ["C", "I"] as const) if (c[k] == null) assert.ok(!renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: null })).includes(`data-testid="sub-${k}"`), `${g} ${k}`);
  }
  let checked = 0;
  for (const c of data.counties) for (const k of ["C", "I"] as const) if (c[k] == null && c.gx?.[k]) {
    const h = renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: null }));
    assert.ok(!h.includes(`data-testid="growth-missing-${k}"`) && !h.includes(`data-testid="sub-${k}"`), c.g); if (++checked >= 400) break;
  }
  assert.ok(checked > 50, String(checked));
});

t("FactChecker growth-blank: the page lists all 3 reasons (code change, zero jobs, under 50); data meta unchanged (deferred)", () => {
  const tx = text(renderToStaticMarkup(React.createElement(PageStatement, { meta: data.meta })));
  assert.ok(tx.includes(GROWTH_BLANK_JUDGMENT));
  for (const s of ["county code changed between the 2019 and 2023 files", "zero jobs of that kind", "fewer than 50 jobs of that kind"]) assert.ok(tx.includes(s), s);
  assert.ok(data.meta.judgments.some((j: string) => j.includes("Growth is blank where a county code differs")), "meta text unchanged");
});

t("Cosmetic: no job-center badge when C is Not scorable (Loving 48301, Kenedy 48261)", () => {
  for (const g of ["48301", "48261"]) {
    const c = by.get(g)!; const html = renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: null, today: new Date("2026-12-01") }));
    if (c.C == null) assert.ok(!html.includes('data-testid="job-center"'), g);
  }
});
t("AP-23: no transport/utility fill; SPLIT_UNDEFINED counties say so under industrial (115 counties)", () => {
  const su = data.counties.filter((c) => c.su); assert.equal(su.length, 115);
  const c = by.get("13249")!; assert.ok(c.su);
  const tx = text(renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: null, today: new Date("2026-12-01") })));
  assert.ok(tx.includes("transportation and utility workers are not counted on either bar"), tx.slice(0, 200)); assert.deepEqual(bannedHits(tx), []);
});
t("FactChecker P15: growth-missing note gives each county's own reason (28055, 31117 = no jobs, not a code change)", () => {
  for (const g of ["28055", "31117"]) {
    const c = by.get(g)!; assert.equal(c.gx?.C, "GROWTH_ZERO_JOBS");
    assert.ok(growthMissingText(c, "C", data.meta)!.includes("no jobs of this kind here in 2019 or in 2023"));
    const tx = text(renderToStaticMarkup(React.createElement(CountyBarsPanel, { county: c, meta: data.meta, detail: null, today: new Date("2026-12-01") })));
    assert.ok(!tx.includes("code differs between the 2019 and 2023"), g);
  }
  const fips = data.counties.find((c) => c.gx?.C === "GROWTH_FIPS_MISMATCH")!; assert.ok(growthMissingText(fips, "C", data.meta)!.includes("code differs"));
  assert.equal(growthMissingText(by.get("13057")!, "C", data.meta), null);
});
t("v1.3-r02 goldens on the page: 13057 83/74/59, 26163 53/38/45, 54047 34/73/69, 13121 74/28/43; Loving not scorable, no badge", () => {
  const exp: Record<string, [number, number | null, number | null]> = { "13057": [83, 74, 59], "26163": [53, 38, 45], "54047": [34, 73, 69], "13121": [74, 28, 43], "48301": [33, null, null] };
  for (const [g, [r, c, i]] of Object.entries(exp)) { const x = by.get(g)!; assert.deepEqual([Math.round(x.R!), x.C == null ? null : Math.round(x.C), x.I == null ? null : Math.round(x.I)], [r, c, i], g); }
  assert.ok(by.get("13121")!.job_center); assert.ok(!by.get("48301")!.job_center);
});

// Auditor R3-1: HARD merge gate. Exits 1 while any "TODO" is in the rendered page or COPY. The Corrections contact is now a
// GitHub Issues link, so this suite exits 0. A stray TODO still fails.
{
  const pageTx = allHtml.map(text).join(" ") + " " + text(renderToStaticMarkup(React.createElement(PageStatement, { meta: data.meta })));
  const hits = (pageTx + " " + JSON.stringify(COPY)).match(/TODO[^.\]]*/g) ?? [];
  console.log(`${n} tests passed`);
  if (hits.length) { console.error(`MERGE GATE FAILED: ${hits.length} TODO occurrence(s) on the page or in COPY: ${Array.from(new Set(hits)).join(" | ")}`); process.exit(1); }
  console.log("ok - merge gate: page contains no TODO");
  process.exit(0);
}

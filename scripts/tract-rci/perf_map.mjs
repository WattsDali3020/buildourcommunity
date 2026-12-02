// Reproducible /map first-paint, lazy-load, 375px mobile, contrast and keyboard check (9:25 PM scope).
// Usage: npx vite build --outDir /tmp/boc-pr2-vite && node scripts/tract-rci/perf_map.mjs /tmp/boc-pr2-vite [outDir]
// Serves the build with `vite preview`, opens /map in headless Chrome (cache disabled, third-party requests blocked so
// numbers do not depend on wallet SDK or tile servers), and prints JSON. Fails (exit 1) if first paint >= 2000 ms or
// county_rci.json is fetched before a state or county is picked.
import { preview } from "vite";
import puppeteer from "puppeteer";
import fs from "node:fs";
const dist = process.argv[2] || "/tmp/boc-pr2-vite"; const out = process.argv[3] || ".";
const server = await preview({ root: process.cwd(), build: { outDir: dist }, preview: { port: 4317, strictPort: true }, logLevel: "error" });
const base = "http://localhost:4317";
const browser = await puppeteer.launch({ executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined, args: ["--no-sandbox"] });
const res = { runs: [] };
async function open(vp) {
  const page = await browser.newPage(); await page.setViewport(vp); await page.setCacheEnabled(false);
  await page.setRequestInterception(true); const fetched = [];
  page.on("request", (r) => { const u = r.url(); if (!u.startsWith(base)) return r.abort(); fetched.push(u.replace(base, "")); r.continue(); });
  const t0 = Date.now(); await page.goto(base + "/map", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="state-picker"]:not([disabled])', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll(".leaflet-overlay-pane path, .leaflet-overlay-pane canvas").length > 0, { timeout: 20000 });
  const tReady = Date.now() - t0;
  const paint = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType("paint").map((e) => [e.name, Math.round(e.startTime)])));
  return { page, fetched, tReady, paint };
}
try {
  for (let i = 0; i < 3; i++) {
    const { page, fetched, tReady, paint } = await open({ width: 1280, height: 900 });
    const before = fetched.filter((u) => u.includes("/data/"));
    await page.select('[data-testid="state-picker"]', "GA");
    await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => e.name.endsWith("/county_rci.json")), { timeout: 20000 });
    res.runs.push({ fcp_ms: paint["first-contentful-paint"], map_ready_ms: tReady, data_before_pick: before, full_file_after_state_pick: true });
    await page.close();
  }
  // 375 px mobile
  const m = await open({ width: 375, height: 812, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  res.mobile = await m.page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  await m.page.screenshot({ path: `${out}/map_375px.png`, fullPage: false });
  // contrast of visible text in the page chrome and panels (not map tiles)
  const contrastFn = () => {
    const lum = (c) => { const v = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const bg = (el) => { while (el) { const b = getComputedStyle(el).backgroundColor; const a = b.match(/[\d.]+/g); if (a && (a.length < 4 || Number(a[3]) > 0.5)) return b; el = el.parentElement; } return "rgb(255,255,255)"; };
    const rows = [];
    for (const el of document.querySelectorAll("main p, main span, main label, main li, main h1, main h2, main h3, main legend, main button, main option, footer p")) {
      if (el.closest(".leaflet-container") || !el.textContent.trim() || el.offsetParent === null) continue;
      const a = lum(getComputedStyle(el).color), b = lum(bg(el)); const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      rows.push([Math.round(r * 100) / 100, el.tagName, el.textContent.trim().slice(0, 50)]);
    }
    rows.sort((x, y) => x[0] - y[0]); return { checked: rows.length, min: rows[0], below_4_5: rows.filter((r) => r[0] < 4.5) };
  };
  res.contrast = await m.page.evaluate(contrastFn);
  // keyboard: Tab reaches the state picker, county picker, bar buttons and the address box
  const seen = new Set();
  for (let i = 0; i < 40; i++) { await m.page.keyboard.press("Tab"); const id = await m.page.evaluate(() => document.activeElement?.getAttribute("data-testid") || document.activeElement?.id || document.activeElement?.tagName); seen.add(id); }
  res.keyboard_reached = ["state-picker", "map-bar-R", "addr"].filter((k) => seen.has(k));
  // contrast again with a county and its census tracts open (Cherokee 13057, locked to tracts, first area pinned)
  await m.page.select('[data-testid="state-picker"]', "GA"); await m.page.select('[data-testid="county-picker"]', "13057");
  await m.page.waitForSelector('[data-testid="run-label"]', { timeout: 20000 });
  await m.page.select('[data-testid="geo-lock"]', "tract");
  await m.page.waitForSelector('[data-testid="area-picker"]', { timeout: 30000 });
  const first = await m.page.$eval('[data-testid="area-picker"] option:nth-child(2)', (o) => o.value); await m.page.select('[data-testid="area-picker"]', first);
  await m.page.waitForSelector('[data-testid="area-run-label"]', { timeout: 10000 });
  res.contrast_county_open = await m.page.evaluate(contrastFn);
  res.mobile_county_open = await m.page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  await m.page.screenshot({ path: `${out}/map_375px_county_tract.png`, fullPage: false });
  await m.page.close();
  const fcps = res.runs.map((r) => r.fcp_ms).sort((a, b) => a - b); const readys = res.runs.map((r) => r.map_ready_ms).sort((a, b) => a - b);
  res.summary = { fcp_median_ms: fcps[1], map_ready_median_ms: readys[1], budget_ms: 2000, chrome: await browser.version(), note: "local vite preview, cache disabled, third-party requests blocked, no network throttling" };
  const lazyOk = res.runs.every((r) => !r.data_before_pick.some((u) => u.endsWith("/county_rci.json")) && !r.data_before_pick.some((u) => u.includes("/tract-rci/")));
  res.pass = { first_paint_under_2s: fcps[1] < 2000, lazy_full_file: lazyOk, mobile_no_horizontal_scroll: res.mobile.scrollWidth <= 375, contrast_all_4_5: res.contrast.below_4_5.length === 0 && res.contrast_county_open.below_4_5.length === 0, mobile_county_open_no_scroll: res.mobile_county_open.scrollWidth <= 375, keyboard: res.keyboard_reached.length === 3 };
  console.log(JSON.stringify(res, null, 1));
  fs.writeFileSync(`${out}/perf_map.json`, JSON.stringify(res, null, 1));
  process.exitCode = res.pass.first_paint_under_2s && lazyOk ? 0 : 1;
} finally { await browser.close(); server.httpServer.close(); }

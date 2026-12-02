// PR3 browser check for the "Empty or worn-out buildings" layer (real build, headless Chrome, third-party requests blocked).
// Usage: npx vite build --outDir /tmp/x && node scripts/vacancy/browser_check_vacancy.mjs /tmp/x [outDir]
// Checks: layer files are not fetched until the toggle is on; the toggle is keyboard-reachable; the county card and a pinned
// tract card render; 375 px has no horizontal scroll; text contrast >= 4.5 in the panel; the demand map is unchanged by the toggle.
import { preview } from "vite";
import puppeteer from "puppeteer";
import fs from "node:fs";
const dist = process.argv[2]; const out = process.argv[3] || ".";
const server = await preview({ root: process.cwd(), build: { outDir: dist }, preview: { port: 4318, strictPort: true }, logLevel: "error" });
const base = "http://localhost:4318";
const browser = await puppeteer.launch({ executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined, args: ["--no-sandbox"] });
const res = {}; const fails = [];
const check = (k, ok, v) => { res[k] = v ?? ok; if (!ok) fails.push(k); };
try {
  const page = await browser.newPage(); await page.setViewport({ width: 375, height: 812, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.setRequestInterception(true); const fetched = [];
  page.on("request", (r) => { const u = r.url(); if (!u.startsWith(base)) return r.abort(); fetched.push(u.replace(base, "")); r.continue(); });
  await page.goto(base + "/map#c=26163&g=tract", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="run-label"]', { timeout: 30000 });
  await page.waitForSelector('[data-testid="area-picker"]', { timeout: 30000 });
  // demand shading: pixels of the map element (tiles are blocked, so only our own canvas/SVG layers draw) before and after the toggle
  const paths = async () => { await page.$eval(".leaflet-container", (e) => e.scrollIntoView()); return (await (await page.$(".leaflet-container")).screenshot({ encoding: "base64" })); };
  await new Promise((r) => setTimeout(r, 1500));
  const before = await paths();
  check("no_layer_fetch_before_toggle", !fetched.some((u) => u.includes("/data/vacancy/")), fetched.filter((u) => u.includes("/data/")));
  // keyboard: Tab until the toggle has focus, then Space
  let found = false;
  for (let i = 0; i < 80 && !found; i++) { await page.keyboard.press("Tab"); found = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "layer-vacancy"); }
  check("toggle_keyboard_reachable", found);
  await page.keyboard.press("Space");
  await page.waitForSelector('[data-testid="vacancy-county"]', { timeout: 20000 });
  await new Promise((r) => setTimeout(r, 1500));
  const afterToggle = await paths(); res.map_png_bytes = before.length;
  check("demand_map_unchanged_by_toggle", before.length > 0 && afterToggle === before);
  const g = "26163517200"; await page.select('[data-testid="area-picker"]', g);
  await page.waitForSelector('[data-testid="vacancy-tract"]', { timeout: 20000 });
  const txt = await page.$eval('[data-testid="vacancy-panel"]', (e) => e.innerText);
  check("county_card", /Empty or worn-out buildings in this county: Wayne County/.test(txt));
  check("tract_card", /Empty or worn-out buildings in this census tract/.test(txt));
  check("tooltip_text", txt.includes("strictly lower rate"));
  check("run_label", txt.includes("Run label: COUNTY RUN, DV-e8eb718-20261201-r01"));
  check("no_banned", !/blighted|slum|distress|invest|\$\d/i.test(txt));
  res.layer_files_fetched = fetched.filter((u) => u.includes("/data/vacancy/"));
  check("only_expected_layer_files", res.layer_files_fetched.every((u) => /\/data\/vacancy\/(us_counties|26_tract)\.json$/.test(u)) && res.layer_files_fetched.length === 2, res.layer_files_fetched);
  res.mobile = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  check("mobile_no_hscroll", res.mobile.scrollWidth <= res.mobile.innerWidth, res.mobile);
  res.contrast = await page.evaluate(() => {
    const lum = (c) => { const v = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const bg = (el) => { while (el) { const b = getComputedStyle(el).backgroundColor; const a = b.match(/[\d.]+/g); if (a && (a.length < 4 || Number(a[3]) > 0.5)) return b; el = el.parentElement; } return "rgb(255,255,255)"; };
    const rows = [];
    for (const el of document.querySelectorAll('[data-testid="vacancy-panel"] p, [data-testid="vacancy-panel"] h2, [data-testid="vacancy-panel"] h3, [data-testid="vacancy-panel"] span, [data-testid="layer-panel"] label')) {
      if (!el.textContent.trim() || el.offsetParent === null) continue;
      const a = lum(getComputedStyle(el).color), b = lum(bg(el)); rows.push([Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100, el.tagName, el.textContent.trim().slice(0, 40)]);
    }
    rows.sort((x, y) => x[0] - y[0]); return { checked: rows.length, min: rows[0], below_4_5: rows.filter((r) => r[0] < 4.5) };
  });
  check("contrast", res.contrast.below_4_5.length === 0 && res.contrast.checked > 10, res.contrast);
  await page.$eval('[data-testid="vacancy-panel"]', (e) => e.scrollIntoView());
  await page.screenshot({ path: `${out}/vacancy_375px.png` });
} catch (e) { fails.push("exception: " + e.message); }
await browser.close(); await server.httpServer.close();
res.fails = fails; fs.writeFileSync(`${out}/vacancy_browser.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1)); console.log(fails.length ? `FAILED: ${fails}` : "ALL BROWSER CHECKS PASSED");
process.exit(fails.length ? 1 : 0);

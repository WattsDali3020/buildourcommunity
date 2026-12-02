// Auditor R2-1: render /map inside the real App tree (providers, router, banner) and assert that the site-wide
// Beta/waitlist banner is absent. Run from repo root: node scripts/county-rci/test_app_banner.mjs
// Uses Vite's SSR loader (CSS, aliases) with minimal browser stubs; all network calls are blocked and counted.
import assert from "node:assert/strict";
import { createServer } from "vite";
const g = globalThis; let netCalls = 0; g.fetch = async (u) => { netCalls++; throw new Error("network disabled in test: " + u); };
g.window = g; g.self = g;
const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, getContext: () => null, classList: { add() {}, remove() {} } });
g.document = { documentElement: { style: {}, classList: { add() {}, remove() {} } }, createElement: el, createElementNS: el, head: el(), body: el(), addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createTreeWalker: () => ({ nextNode: () => null }), createTextNode: () => ({}), getElementsByTagName: () => [] };
Object.defineProperty(g, "navigator", { value: { userAgent: "node", platform: "node", maxTouchPoints: 0 }, configurable: true });
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
g.addEventListener = () => {}; g.dispatchEvent = () => true; g.screen = { deviceXDPI: 96, logicalXDPI: 96, width: 1280, height: 800 }; g.devicePixelRatio = 1; g.SVGElement = class {}; g.HTMLElement = class {}; g.Element = class {}; g.getComputedStyle = () => ({ getPropertyValue: () => "" }); g.requestAnimationFrame = (f) => setTimeout(f, 0); g.cancelAnimationFrame = (i) => clearTimeout(i); g.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } }; g.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} }; g.removeEventListener = () => {};
g.location = { hash: "", pathname: "/map", search: "", href: "http://localhost/map" };
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
let code = 1;
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error", resolve: { preserveSymlinks: true }, optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { Router } = await import("wouter");
  const App = (await vite.ssrLoadModule("/src/App.tsx")).default;
  const { bannerHiddenFor } = await vite.ssrLoadModule("/src/App.tsx");
  const render = (p) => renderToStaticMarkup(React.createElement(Router, { ssrPath: p }, React.createElement(App)));
  for (const p of ["/map", "/map/"]) {
    const html = render(p);
    assert.ok(html.includes("County early estimates"), p + ": county map page rendered");
    assert.ok(!/waitlist/i.test(html), p + ": no 'Waitlist' text");
    assert.ok(!html.includes("button-join-waitlist-banner") && !/Cherokee County alpha/.test(html), p + ": no Beta banner");
    assert.ok(!/investor/i.test(html), p + ": no 'Investor'");
    console.log("ok -", p, "renders in the App tree with no banner and no waitlist");
  }
  const other = render("/terms");
  assert.ok(other.includes("button-join-waitlist-banner"), "control: the banner still renders on other routes");
  console.log("ok - control: /terms still shows the site banner");
  assert.equal(bannerHiddenFor("/map"), true); assert.equal(bannerHiddenFor("/mapping"), false); assert.equal(bannerHiddenFor("/"), true);
  console.log("ok - bannerHiddenFor matches / and /map only (not /mapping)");
  console.log(`\n4 tests passed (network calls blocked: ${netCalls})`);
  code = 0;
} catch (e) { console.error(e); } finally { await vite.close(); process.exit(code); }

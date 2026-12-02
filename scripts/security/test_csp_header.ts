// Asserts the real CSP header after the one-origin change. Run: npx tsx scripts/security/test_csp_header.ts
// BASELINE is main's helmet config copied verbatim (server/index.ts @ 79033a13, Dec 1, 2026) so any other widening fails.
import assert from "node:assert/strict";
import express from "express";
import helmet from "helmet";
import type { AddressInfo } from "node:net";
import { helmetOptions, CENSUS_GEOCODER_ORIGIN } from "../../server/securityHeaders";

const BASELINE: any = {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://cdn.apple-mapkit.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.apple-mapkit.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:", "http:"],
      fontSrc: ["'self'", "data:"],
      connectSrc: [
        "'self'",
        "https://*.mapbox.com",
        "https://*.replit.com",
        "wss://*.replit.com",
        "https://api.stripe.com",
        "https://*.base.org",
        "https://mainnet.base.org",
        "https://*.infura.io",
        "https://*.alchemy.com",
        "https://*.walletconnect.com",
        "wss://*.walletconnect.com",
        "https://*.walletconnect.org",
        "wss://*.walletconnect.org",
        "https://raw.githubusercontent.com",
        "https://cdn.apple-mapkit.com",
        "https://*.apple-mapkit.com",
        "https://*.apple.com",
        "https://*.tile.openstreetmap.org",
      ],
      frameSrc: ["'self'", "https://js.stripe.com"],
      workerSrc: ["'self'", "blob:"],
      childSrc: ["'self'", "blob:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  // Base Account / Coinbase Smart Wallet popups fail when COOP is same-origin.
  crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
};

async function headers(opts: any): Promise<Headers> {
  const app = express(); app.use(helmet(opts)); app.get("/", (_q, r) => { r.send("ok"); });
  const srv = app.listen(0, "127.0.0.1"); await new Promise((r) => srv.once("listening", r));
  try { const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`); return res.headers; } finally { srv.close(); }
}
const parse = (csp: string) => Object.fromEntries(csp.split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const [k, ...v] = d.split(/\s+/); return [k, v]; }));

const main = async () => {
  let n = 0; const ok = (m: string) => { n++; console.log("ok -", m); };
  const now = await headers(helmetOptions), before = await headers(BASELINE);
  const a = parse(now.get("content-security-policy")!), b = parse(before.get("content-security-policy")!);
  assert.equal(CENSUS_GEOCODER_ORIGIN, "https://geocoding.geo.census.gov");
  assert.deepEqual(a["script-src"], [...b["script-src"], "https://geocoding.geo.census.gov"]); ok("script-src = main's list + https://geocoding.geo.census.gov, nothing else");
  assert.equal(a["script-src"].filter((x: string) => x.includes("census.gov")).length, 1); ok("only one census origin in script-src");
  assert.ok(!a["connect-src"].some((x: string) => x.includes("census.gov"))); ok("connect-src does not include the Census origin");
  const other = (o: any) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== "script-src"));
  assert.deepEqual(other(a), other(b)); ok("every other CSP directive is byte-identical to main");
  for (const h of ["cross-origin-opener-policy", "cross-origin-embedder-policy", "x-frame-options", "strict-transport-security", "x-content-type-options", "referrer-policy"]) assert.equal(now.get(h), before.get(h), h);
  ok("other helmet headers unchanged");
  console.log(`\n${n} tests passed`);
};
main().catch((e) => { console.error(e); process.exit(1); });

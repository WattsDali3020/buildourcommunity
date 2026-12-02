import type { HelmetOptions } from "helmet";

// Helmet / CSP options for the Express app (moved out of server/index.ts unchanged so a test can assert the header,
// scripts/security/test_csp_header.ts). Dec 1, 2026: adds https://geocoding.geo.census.gov to script-src only.
export const CENSUS_GEOCODER_ORIGIN = "https://geocoding.geo.census.gov";
export const helmetOptions: HelmetOptions = {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // Census Geocoder JSONP for the /map address box (client-only lookup; the address goes from the browser straight to the
      // U.S. Census Bureau and is never sent to or stored by our server). Only this origin is added; nothing else is widened.
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://cdn.apple-mapkit.com", "https://geocoding.geo.census.gov"],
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
